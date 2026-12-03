import { useEffect, useRef, useState } from "react";
import { Loader2, ShieldCheck, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { onchain, type Game } from "@/lib/arcade-store";
import { SITE_URL } from "@/lib/site";
import type { ScoreSession } from "@/services/stellarAdapter";
import { useScoreSubmit } from "./useScoreSubmit";

/**
 * Build externo en un iframe. Protocolo `postMessage` (ver `public/arcade-sdk.js` y
 * docs/GAME_PROTOCOL.md):
 *   juego → hub: { type: "arcade:ready" } y { type: "arcade:score", score }
 *   hub → juego: { type: "arcade:session", gameId, player, verified }
 * El hub solo acepta mensajes del propio iframe; el verifier aplica las reglas de
 * plausibilidad del juego antes de co-firmar.
 */
export function IframePlayer({ game }: { game: Game }) {
  const state = onchain(game);
  const { wallet, busy, startSession, submit } = useScoreSubmit(game);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [session, setSession] = useState<ScoreSession | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [ready, setReady] = useState(false);

  // El iframe se monta solo en el cliente, después de registrar el listener de mensajes
  // (si se renderizara en SSR, el juego podría enviar `arcade:ready` antes de la hidratación).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const sandbox = `allow-scripts allow-pointer-lock allow-popups${sandboxSameOrigin(game.buildUrl!) ? " allow-same-origin" : ""}`;

  const post = (msg: unknown) => frameRef.current?.contentWindow?.postMessage(msg, "*");

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!frameRef.current || e.source !== frameRef.current.contentWindow) return;
      const data = e.data as { type?: unknown; score?: unknown } | null;
      if (!data || typeof data.type !== "string") return;
      if (data.type === "arcade:ready") setReady(true);
      if (data.type === "arcade:score") {
        const score = Number(data.score);
        if (Number.isSafeInteger(score) && score >= 0) setPending(score);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const compete = async () => {
    const s = await startSession();
    if (!s) return;
    setSession(s);
    setPending(null);
    post({ type: "arcade:session", gameId: game.id, player: wallet?.address, verified: true });
  };

  const send = async () => {
    if (pending === null) return;
    const ok = await submit(pending, session?.token);
    if (ok) {
      setPending(null);
      setSession(null);
    }
  };

  const needsSession = Boolean(state?.verifier);

  return (
    <div className="flex h-full w-full flex-col">
      {mounted ? (
        <iframe
          ref={frameRef}
          src={game.buildUrl}
          title={game.title}
          sandbox={sandbox}
          allow="fullscreen; gamepad"
          referrerPolicy="no-referrer"
          className="min-h-0 w-full flex-1 bg-black"
        />
      ) : (
        <div className="min-h-0 w-full flex-1 bg-black" />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-foreground bg-card px-3 py-2 text-sm">
        <span className="font-mono text-xs text-muted-foreground">
          {ready ? "Juego conectado al hub" : "Esperando al juego (arcade-sdk)…"}
          {session && " · partida verificada en curso"}
        </span>
        <div className="flex gap-2">
          {pending !== null && (!needsSession || session) ? (
            <Button size="sm" variant="stellar" onClick={send} disabled={busy || !state}>
              {busy ? <Loader2 className="animate-spin" /> : <Trophy />} Enviar{" "}
              {pending.toLocaleString("en-US")} pts on-chain
            </Button>
          ) : needsSession && !session ? (
            <Button size="sm" variant="stellar" onClick={compete} disabled={busy || !state}>
              {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Competir (iniciar
              partida verificada)
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * `allow-same-origin` deja al build usar su propio almacenamiento (IndexedDB, etc.). Se omite
 * para URLs absolutas del propio hub: con el mismo origen, el build podría quitarse el sandbox.
 * Las demos del hub (`/demo/*.html`) son contenido propio y sí lo llevan.
 */
function sandboxSameOrigin(buildUrl: string): boolean {
  if (buildUrl.startsWith("/demo/")) return true;
  try {
    return new URL(buildUrl).host !== new URL(SITE_URL).host;
  } catch {
    return false;
  }
}
