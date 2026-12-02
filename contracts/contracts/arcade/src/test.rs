#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, Env, IntoVal, String,
};

struct Setup<'a> {
    env: Env,
    arcade: ArcadeClient<'a>,
    token: TokenClient<'a>,
    creator: Address,
}

const XLM: i128 = 10_000_000; // 1 XLM en stroops

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let id = env.register(Arcade, (&admin, &sac.address()));
    let arcade = ArcadeClient::new(&env, &id);
    let token = TokenClient::new(&env, &sac.address());
    let creator = Address::generate(&env);
    Setup { env, arcade, token, creator }
}

fn funded_player(s: &Setup, amount: i128) -> Address {
    let p = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &s.token.address).mint(&p, &amount);
    p
}

fn sid(env: &Env, s: &str) -> String {
    String::from_str(env, s)
}

#[test]
fn register_and_read_game() {
    let s = setup();
    let id = sid(&s.env, "lumen-runner");
    s.arcade.register_game(&s.creator, &id, &0, &None);
    let g = s.arcade.game(&id);
    assert_eq!(g.creator, s.creator);
    assert_eq!((g.fee, g.plays, g.tips), (0, 0, 0));
}

#[test]
fn duplicate_or_invalid_game_fails() {
    let s = setup();
    let id = sid(&s.env, "dup");
    s.arcade.register_game(&s.creator, &id, &0, &None);
    assert_eq!(s.arcade.try_register_game(&s.creator, &id, &0, &None), Err(Ok(Error::GameExists.into())));
    assert_eq!(s.arcade.try_register_game(&s.creator, &sid(&s.env, ""), &0, &None), Err(Ok(Error::InvalidId.into())));
    assert_eq!(s.arcade.try_register_game(&s.creator, &sid(&s.env, "neg"), &-1, &None), Err(Ok(Error::InvalidFee.into())));
    assert_eq!(s.arcade.try_game(&sid(&s.env, "nope")), Err(Ok(Error::GameNotFound.into())));
}

#[test]
fn leaderboard_keeps_sorted_top_with_one_entry_per_player() {
    let s = setup();
    let id = sid(&s.env, "g");
    s.arcade.register_game(&s.creator, &id, &0, &None);

    let a = Address::generate(&s.env);
    let b = Address::generate(&s.env);
    let c = Address::generate(&s.env);
    assert_eq!(s.arcade.submit_score(&a, &id, &100), Some(1));
    assert_eq!(s.arcade.submit_score(&b, &id, &300), Some(1));
    assert_eq!(s.arcade.submit_score(&c, &id, &200), Some(2));
    // Peor que su récord: no cambia el top, pero cuenta la partida.
    assert_eq!(s.arcade.submit_score(&b, &id, &50), Some(1));
    // Mejora su récord: sube y no se duplica.
    assert_eq!(s.arcade.submit_score(&a, &id, &500), Some(1));

    let board = s.arcade.leaderboard(&id);
    assert_eq!(board.len(), 3);
    let order: [(Address, u64); 3] = [(a.clone(), 500), (b.clone(), 300), (c.clone(), 200)];
    for (i, (p, sc)) in order.iter().enumerate() {
        let e = board.get(i as u32).unwrap();
        assert_eq!((&e.player, e.score), (p, *sc));
    }
    assert_eq!(s.arcade.best_score(&id, &b), Some(300));
    assert_eq!(s.arcade.game(&id).plays, 5);
}

#[test]
fn ties_keep_first_arrival_on_top() {
    let s = setup();
    let id = sid(&s.env, "g");
    s.arcade.register_game(&s.creator, &id, &0, &None);
    let first = Address::generate(&s.env);
    let second = Address::generate(&s.env);
    s.arcade.submit_score(&first, &id, &100);
    assert_eq!(s.arcade.submit_score(&second, &id, &100), Some(2));
}

#[test]
fn leaderboard_is_capped() {
    let s = setup();
    let id = sid(&s.env, "g");
    s.arcade.register_game(&s.creator, &id, &0, &None);
    for i in 0..(MAX_BOARD + 2) {
        s.arcade.submit_score(&Address::generate(&s.env), &id, &(u64::from(i) + 10));
    }
    let low = Address::generate(&s.env);
    assert_eq!(s.arcade.submit_score(&low, &id, &1), None);
    let board = s.arcade.leaderboard(&id);
    assert_eq!(board.len(), MAX_BOARD);
    assert_eq!(board.get(0).unwrap().score, u64::from(MAX_BOARD) + 11);
    assert_eq!(s.arcade.best_score(&id, &low), Some(1));
}

#[test]
fn fee_is_paid_to_creator_on_each_play() {
    let s = setup();
    let id = sid(&s.env, "paid");
    s.arcade.register_game(&s.creator, &id, &(XLM / 2), &None);
    let p = funded_player(&s, 10 * XLM);
    s.arcade.submit_score(&p, &id, &10);
    s.arcade.submit_score(&p, &id, &5);
    assert_eq!(s.token.balance(&s.creator), XLM);
    assert_eq!(s.token.balance(&p), 9 * XLM);
}

#[test]
fn fee_without_balance_fails_and_records_nothing() {
    let s = setup();
    let id = sid(&s.env, "paid");
    s.arcade.register_game(&s.creator, &id, &XLM, &None);
    let broke = Address::generate(&s.env);
    assert!(s.arcade.try_submit_score(&broke, &id, &10).is_err());
    assert_eq!(s.arcade.leaderboard(&id).len(), 0);
    assert_eq!(s.arcade.game(&id).plays, 0);
}

#[test]
fn tips_go_to_creator_and_accumulate() {
    let s = setup();
    let id = sid(&s.env, "g");
    s.arcade.register_game(&s.creator, &id, &0, &None);
    let fan = funded_player(&s, 20 * XLM);
    assert_eq!(s.arcade.tip(&fan, &id, &(5 * XLM)), 5 * XLM);
    assert_eq!(s.arcade.tip(&fan, &id, &(2 * XLM)), 7 * XLM);
    assert_eq!(s.token.balance(&s.creator), 7 * XLM);
    assert_eq!(s.arcade.try_tip(&fan, &id, &0), Err(Ok(Error::InvalidAmount.into())));
}

#[test]
fn submit_score_requires_player_auth() {
    let s = setup();
    let id = sid(&s.env, "g");
    s.arcade.register_game(&s.creator, &id, &0, &None);
    let player = Address::generate(&s.env);
    s.arcade.submit_score(&player, &id, &42);
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, player);
}

#[test]
fn verifier_must_cosign_scores() {
    let s = setup();
    let id = sid(&s.env, "verified");
    let verifier = Address::generate(&s.env);
    s.arcade.register_game(&s.creator, &id, &0, &Some(verifier.clone()));
    let player = Address::generate(&s.env);
    let args = (player.clone(), id.clone(), 99u64).into_val(&s.env);
    let invoke = MockAuthInvoke {
        contract: &s.arcade.address,
        fn_name: "submit_score",
        args,
        sub_invokes: &[],
    };

    // Solo el jugador firma: falla.
    let only_player = [MockAuth { address: &player, invoke: &invoke }];
    assert!(s.arcade.mock_auths(&only_player).try_submit_score(&player, &id, &99).is_err());

    // Jugador + verifier: pasa.
    let both = [MockAuth { address: &player, invoke: &invoke }, MockAuth { address: &verifier, invoke: &invoke }];
    assert_eq!(s.arcade.mock_auths(&both).submit_score(&player, &id, &99), Some(1));
}

#[test]
fn only_creator_updates_game() {
    let s = setup();
    let id = sid(&s.env, "g");
    s.arcade.register_game(&s.creator, &id, &0, &None);
    s.arcade.update_game(&id, &XLM, &None);
    assert_eq!(s.env.auths()[0].0, s.creator);
    assert_eq!(s.arcade.game(&id).fee, XLM);
}

#[test]
fn verifier_signature_is_bound_to_the_exact_score() {
    let s = setup();
    let id = sid(&s.env, "verified");
    let verifier = Address::generate(&s.env);
    s.arcade.register_game(&s.creator, &id, &0, &Some(verifier.clone()));
    let player = Address::generate(&s.env);

    // El verifier firmó 99; el jugador intenta enviar 100_000 con esa firma.
    let signed_args = (player.clone(), id.clone(), 99u64).into_val(&s.env);
    let signed = MockAuthInvoke { contract: &s.arcade.address, fn_name: "submit_score", args: signed_args, sub_invokes: &[] };
    let cheat_args = (player.clone(), id.clone(), 100_000u64).into_val(&s.env);
    let cheat = MockAuthInvoke { contract: &s.arcade.address, fn_name: "submit_score", args: cheat_args, sub_invokes: &[] };
    let auths = [MockAuth { address: &player, invoke: &cheat }, MockAuth { address: &verifier, invoke: &signed }];
    assert!(s.arcade.mock_auths(&auths).try_submit_score(&player, &id, &100_000).is_err());
    assert_eq!(s.arcade.best_score(&id, &player), None);
}

#[test]
fn removing_the_verifier_reopens_free_submissions() {
    let s = setup();
    let id = sid(&s.env, "g");
    s.arcade.register_game(&s.creator, &id, &0, &Some(Address::generate(&s.env)));
    s.arcade.update_game(&id, &0, &None);
    let player = Address::generate(&s.env);
    assert_eq!(s.arcade.submit_score(&player, &id, &7), Some(1));
    assert_eq!(s.env.auths().len(), 1);
}
