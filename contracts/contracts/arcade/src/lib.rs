#![no_std]
//! Stellar Arcade Hub: registro de juegos, leaderboards on-chain y propinas en XLM.
//!
//! - Cada juego tiene un creador (recibe propinas y tarifas), una tarifa opcional por
//!   partida y un `verifier` opcional: si existe, debe co-firmar cada puntaje (anti-trampa
//!   con un servidor del juego). Sin verifier, el puntaje es lo que el jugador declare.
//! - El leaderboard guarda el top `MAX_BOARD` con una entrada por jugador, más el mejor
//!   puntaje personal de cada jugador.
//! - Los pagos usan el contrato del token (SAC de XLM) dentro de la misma invocación, así
//!   la transacción sigue teniendo una sola operación.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, ContractExecutable,
    panic_with_error, token,
    Address, BytesN, Env, String, Vec,
};

/// Posiciones que guarda cada leaderboard.
pub const MAX_BOARD: u32 = 10;
/// Largo máximo del id de un juego (bytes). Coincide con los slugs de la web.
pub const MAX_ID_LEN: u32 = 64;

// TTL (ledgers de ~5 s): se renueva a 30 días cuando quedan menos de 14.
const DAY: u32 = 17_280;
const TTL_THRESHOLD: u32 = 14 * DAY;
const TTL_EXTEND_TO: u32 = 30 * DAY;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    GameExists = 1,
    GameNotFound = 2,
    InvalidId = 3,
    InvalidFee = 4,
    InvalidAmount = 5,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Game {
    pub creator: Address,
    /// Tarifa por partida en stroops del token (0 = gratis).
    pub fee: i128,
    /// Si existe, debe autorizar cada `submit_score`.
    pub verifier: Option<Address>,
    pub plays: u64,
    /// Total recibido en propinas (stroops).
    pub tips: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Entry {
    pub player: Address,
    pub score: u64,
    /// Ledger en que se logró el puntaje.
    pub ledger: u32,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Token,
    Game(String),
    Board(String),
    Best(String, Address),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GameRegistered {
    #[topic]
    pub id: String,
    #[topic]
    pub creator: Address,
    pub fee: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScoreSubmitted {
    #[topic]
    pub id: String,
    #[topic]
    pub player: Address,
    pub score: u64,
    /// Posición en el top tras el envío (1 = primero), o `None` si no entró.
    pub rank: Option<u32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tipped {
    #[topic]
    pub id: String,
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contract]
pub struct Arcade;

#[contractimpl]
impl Arcade {
    /// `token`: dirección del SAC de XLM (`stellar contract id asset --asset native`).
    pub fn __constructor(env: Env, admin: Address, token: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Token, &token);
    }

    // ----- Juegos -----------------------------------------------------------

    pub fn register_game(env: Env, creator: Address, id: String, fee: i128, verifier: Option<Address>) {
        creator.require_auth();
        check_id(&env, &id);
        check_fee(&env, fee);
        let key = DataKey::Game(id.clone());
        if env.storage().persistent().has(&key) {
            panic_with_error!(&env, Error::GameExists);
        }
        let game = Game { creator: creator.clone(), fee, verifier, plays: 0, tips: 0 };
        save_game(&env, &id, &game);
        bump_instance(&env);
        GameRegistered { id, creator, fee }.publish(&env);
    }

    /// Solo el creador puede cambiar la tarifa o el verifier.
    pub fn update_game(env: Env, id: String, fee: i128, verifier: Option<Address>) {
        let mut game = load_game(&env, &id);
        game.creator.require_auth();
        check_fee(&env, fee);
        game.fee = fee;
        game.verifier = verifier;
        save_game(&env, &id, &game);
    }

    pub fn game(env: Env, id: String) -> Game {
        load_game(&env, &id)
    }

    // ----- Leaderboard ------------------------------------------------------

    /// Registra una partida. Cobra la tarifa (si hay) al jugador a favor del creador y
    /// actualiza el leaderboard solo si el puntaje mejora el récord personal.
    /// Devuelve la posición del jugador en el top (1 = primero) o `None`.
    pub fn submit_score(env: Env, player: Address, id: String, score: u64) -> Option<u32> {
        player.require_auth();
        let mut game = load_game(&env, &id);
        if let Some(verifier) = &game.verifier {
            verifier.require_auth();
        }
        if game.fee > 0 {
            token_client(&env).transfer(&player, &game.creator, &game.fee);
        }
        game.plays += 1;
        save_game(&env, &id, &game);

        let best_key = DataKey::Best(id.clone(), player.clone());
        let previous: Option<u64> = env.storage().persistent().get(&best_key);
        let board_key = DataKey::Board(id.clone());
        let mut board: Vec<Entry> = env.storage().persistent().get(&board_key).unwrap_or(Vec::new(&env));

        if previous.map_or(true, |best| score > best) {
            env.storage().persistent().set(&best_key, &score);
            board = insert_entry(&env, board, Entry { player: player.clone(), score, ledger: env.ledger().sequence() });
            env.storage().persistent().set(&board_key, &board);
        }
        bump(&env, &best_key);
        if env.storage().persistent().has(&board_key) {
            bump(&env, &board_key);
        }

        let rank = position_of(&board, &player);
        ScoreSubmitted { id, player, score, rank }.publish(&env);
        rank
    }

    /// Top `MAX_BOARD`, de mayor a menor puntaje.
    pub fn leaderboard(env: Env, id: String) -> Vec<Entry> {
        env.storage().persistent().get(&DataKey::Board(id)).unwrap_or(Vec::new(&env))
    }

    pub fn best_score(env: Env, id: String, player: Address) -> Option<u64> {
        env.storage().persistent().get(&DataKey::Best(id, player))
    }

    // ----- Propinas -----------------------------------------------------------

    /// Envía `amount` (stroops) del token al creador del juego. Devuelve el total de propinas.
    pub fn tip(env: Env, from: Address, id: String, amount: i128) -> i128 {
        from.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        let mut game = load_game(&env, &id);
        token_client(&env).transfer(&from, &game.creator, &amount);
        game.tips += amount;
        save_game(&env, &id, &game);
        Tipped { id, from, amount }.publish(&env);
        game.tips
    }

    // ----- Administración -----------------------------------------------------

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Admin).unwrap()
    }

    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Token).unwrap()
    }

    pub fn set_admin(env: Env, new_admin: Address) {
        Self::admin(env.clone()).require_auth();
        env.storage().instance().set(&DataKey::Admin, &new_admin);
        bump_instance(&env);
    }

    pub fn upgrade(env: Env, wasm_hash: BytesN<32>) {
        Self::admin(env.clone()).require_auth();
        env.deployer().update_current_contract(ContractExecutable::Wasm(wasm_hash));
    }
}

// ----- Helpers -----------------------------------------------------------------

fn check_id(env: &Env, id: &String) {
    if id.len() == 0 || id.len() > MAX_ID_LEN {
        panic_with_error!(env, Error::InvalidId);
    }
}

fn check_fee(env: &Env, fee: i128) {
    if fee < 0 {
        panic_with_error!(env, Error::InvalidFee);
    }
}

fn token_client(env: &Env) -> token::TokenClient<'_> {
    let token: Address = env.storage().instance().get(&DataKey::Token).unwrap();
    token::TokenClient::new(env, &token)
}

fn load_game(env: &Env, id: &String) -> Game {
    let key = DataKey::Game(id.clone());
    let game = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| panic_with_error!(env, Error::GameNotFound));
    bump(env, &key);
    game
}

fn save_game(env: &Env, id: &String, game: &Game) {
    let key = DataKey::Game(id.clone());
    env.storage().persistent().set(&key, game);
    bump(env, &key);
}

fn bump(env: &Env, key: &DataKey) {
    env.storage().persistent().extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

/// Quita la entrada previa del jugador, inserta la nueva en orden descendente (en empate,
/// el que llegó antes queda arriba) y recorta a `MAX_BOARD`.
fn insert_entry(env: &Env, board: Vec<Entry>, entry: Entry) -> Vec<Entry> {
    let mut out = Vec::new(env);
    let mut inserted = false;
    for e in board.iter() {
        if e.player == entry.player {
            continue;
        }
        if !inserted && entry.score > e.score {
            out.push_back(entry.clone());
            inserted = true;
        }
        out.push_back(e);
    }
    if !inserted {
        out.push_back(entry);
    }
    while out.len() > MAX_BOARD {
        out.pop_back();
    }
    out
}

fn position_of(board: &Vec<Entry>, player: &Address) -> Option<u32> {
    board.iter().position(|e| &e.player == player).map(|i| i as u32 + 1)
}

mod test;
