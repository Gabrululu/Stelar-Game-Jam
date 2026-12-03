import { useState } from "react";
import { toast } from "sonner";
import { useArcade, type Game } from "@/lib/arcade-store";
import {
  EXPLORER_TX,
  getBalance,
  startVerifiedPlay,
  submitScore,
  type ScoreSession,
} from "@/services/stellarAdapter";

/** Lógica común de los reproductores: abrir sesión del verifier y enviar el puntaje. */
export function useScoreSubmit(game: Game) {
  const { wallet, setWallet, refreshGame } = useArcade();
  const [busy, setBusy] = useState(false);

  const startSession = async (): Promise<ScoreSession | null> => {
    if (!wallet) {
      toast.error("Conecta tu wallet para competir");
      return null;
    }
    setBusy(true);
    try {
      return await startVerifiedPlay(game.id, wallet.address);
    } catch (e) {
      toast.error((e as Error)?.message || "No se pudo abrir la partida");
      return null;
    } finally {
      setBusy(false);
    }
  };

  /** Devuelve true si el puntaje quedó on-chain. */
  const submit = async (score: number, token?: string, replay?: unknown): Promise<boolean> => {
    if (!wallet) {
      toast.error("Conecta tu wallet para registrar tu puntaje");
      return false;
    }
    setBusy(true);
    try {
      const res = await submitScore(game.id, wallet.address, score, token, replay);
      const [, bal] = await Promise.all([refreshGame(game.id), getBalance(wallet.address)]);
      setWallet({ ...wallet, ...bal });
      toast.success(`Puntaje ${score.toLocaleString("en-US")} registrado on-chain`, {
        description: res.rank
          ? `Puesto #${res.rank} del top`
          : "No entró al top 10 (o no superó tu récord)",
        action: { label: "Ver tx", onClick: () => window.open(EXPLORER_TX(res.hash), "_blank") },
      });
      return true;
    } catch (e) {
      toast.error((e as Error)?.message || "No se pudo registrar el puntaje");
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { wallet, busy, startSession, submit };
}
