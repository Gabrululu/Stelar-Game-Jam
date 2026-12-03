import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Gamepad2, Loader2, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatFee, onchain, type Game } from "@/lib/arcade-store";
import { maxAllowedScore, ruleFor } from "@/lib/score-rules";
import type { ScoreSession } from "@/services/stellarAdapter";
import { useScoreSubmit } from "./useScoreSubmit";

/**
 * Partida de prueba para juegos sin build: el puntaje se genera aquí, dentro de la regla del
 * juego. Todo lo demás es real: sesión del verifier, co-firma, firma de la wallet y contrato.
 */
export function TestPlayer({ game, chainStatus }: { game: Game; chainStatus: string | null }) {
  const state = onchain(game);
  const { wallet, busy, startSession, submit } = useScoreSubmit(game);
  const [session, setSession] = useState<ScoreSession | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!session) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [session]);

  const verified = Boolean(state?.verifier);
  const elapsed = session ? Math.max(0, (now - session.startedAt) / 1000) : 0;
  const maxNow = session ? maxAllowedScore(session.rule, elapsed) : 0;

  const play = async () => {
    if (!wallet || !state) {
      if (!wallet) await startSession(); // muestra el aviso de conectar wallet
      return;
    }
    if (verified && !session) {
      const s = await startSession();
      if (s) {
        setNow(Date.now());
        setSession(s);
      }
      return;
    }
    const score = session
      ? Math.floor(maxNow * (0.4 + Math.random() * 0.55))
      : Math.floor(ruleFor(game.id).maxScore * (0.05 + Math.random() * 0.25));
    await submit(score, session?.token);
    // Cada sesión co-firma un solo puntaje: haya salido bien o no, hay que abrir otra.
    setSession(null);
  };

  return (
    <div className="relative grid h-full place-items-center dot-bg">
      <img
        src={game.cover}
        alt=""
        className="absolute inset-0 h-full w-full object-cover opacity-30 blur-sm"
      />
      <div className="relative flex flex-col items-center gap-4 px-4 text-center">
        <motion.div
          animate={{ rotate: [0, 8, -8, 0] }}
          transition={{ repeat: Infinity, duration: 3 }}
        >
          <Gamepad2 className="h-16 w-16 text-gold" />
        </motion.div>
        <h2 className="text-4xl font-semibold text-primary-foreground">{game.title}</h2>
        <p className="font-mono text-sm text-primary-foreground/70">
          {state
            ? `Partida de prueba (puntaje generado hasta que el juego tenga build) · ${formatFee(state.feeXlm)} por partida`
            : chainStatus}
        </p>
        {session ? (
          <>
            <p className="font-mono text-sm text-primary-foreground">
              Partida verificada en curso · {Math.floor(elapsed)} s · máx{" "}
              {maxNow.toLocaleString("en-US")} pts
            </p>
            <div className="flex gap-2">
              <Button
                onClick={play}
                disabled={busy || elapsed < session.rule.minSeconds}
                size="lg"
                variant="stellar"
              >
                {busy ? <Loader2 className="animate-spin" /> : <Trophy />}{" "}
                {elapsed < session.rule.minSeconds
                  ? `Juega al menos ${session.rule.minSeconds} s`
                  : "Terminar y enviar puntaje"}
              </Button>
              <Button size="lg" variant="outline" onClick={() => setSession(null)} disabled={busy}>
                Cancelar
              </Button>
            </div>
          </>
        ) : (
          <Button onClick={play} disabled={busy || !state} size="lg" variant="stellar">
            {busy ? <Loader2 className="animate-spin" /> : <Trophy />}{" "}
            {verified ? "Empezar partida verificada" : "Jugar partida de prueba"}
          </Button>
        )}
      </div>
    </div>
  );
}
