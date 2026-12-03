import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, ExternalLink, Loader2, Medal, Trophy } from "lucide-react";
import { onchain, useArcade } from "@/lib/arcade-store";
import { SITE_NAME } from "@/lib/site";
import { accountUrl } from "@/lib/stellar";
import { isValidAddress, playerBestScores, truncateAddress } from "@/services/stellarAdapter";

export const Route = createFileRoute("/player/$address")({
  head: ({ params }) => ({
    meta: [
      { title: `Jugador ${truncateAddress(params.address, 4, 4)} — ${SITE_NAME}` },
      { name: "description", content: "Récords on-chain del jugador en Stellar Arcade Hub." },
    ],
  }),
  component: PlayerPage,
});

function PlayerPage() {
  const { address } = Route.useParams();
  const { games, wallet } = useArcade();
  const [best, setBest] = useState<Record<string, number | null> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const valid = isValidAddress(address);
  const ids = games.map((g) => g.id).join(",");

  useEffect(() => {
    if (!valid) return;
    let cancelled = false;
    setError(null);
    playerBestScores(address, ids.split(",").filter(Boolean))
      .then((r) => !cancelled && setBest(r))
      .catch((e: unknown) => !cancelled && setError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [address, ids, valid]);

  if (!valid) {
    return (
      <main className="mx-auto max-w-xl px-4 py-24 text-center">
        <h1 className="text-3xl font-bold">Dirección no válida</h1>
        <Link to="/" className="mt-4 inline-block underline">
          Volver al catálogo
        </Link>
      </main>
    );
  }

  const rows = games
    .map((g) => {
      const board = onchain(g)?.leaderboard ?? [];
      const rank = board.findIndex((e) => e.player === address);
      return { game: g, score: best?.[g.id] ?? null, rank: rank >= 0 ? rank + 1 : null };
    })
    .filter((r) => r.score !== null)
    .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  const podiums = rows.filter((r) => r.rank !== null && r.rank <= 3).length;
  const mine = wallet?.address === address;

  return (
    <main className="mx-auto max-w-4xl px-4 pb-20 pt-6">
      <Link
        to="/"
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" /> Catálogo
      </Link>
      <div className="rounded-2xl border-2 border-foreground bg-card p-6 shadow-hard">
        <p className="font-mono text-xs uppercase text-muted-foreground">
          {mine ? "Tu perfil" : "Perfil de jugador"}
        </p>
        <h1 className="mt-1 font-display text-3xl font-semibold">
          {truncateAddress(address, 6, 6)}
        </h1>
        <a
          href={accountUrl(address)}
          target="_blank"
          rel="noreferrer"
          className="mt-1 inline-flex items-center gap-1 break-all font-mono text-xs underline"
        >
          {address} <ExternalLink className="h-3 w-3" />
        </a>
        <div className="mt-4 flex flex-wrap gap-3">
          <Stat label="Juegos con récord" value={best ? String(rows.length) : "—"} />
          <Stat label="Podios (top 3)" value={best ? String(podiums) : "—"} />
          <Stat
            label="Mejor puesto"
            value={rows[0]?.rank ? `#${rows[0].rank}` : best ? "—" : "…"}
          />
        </div>
      </div>

      <h2 className="mt-8 text-2xl font-semibold">Récords on-chain</h2>
      {error ? (
        <p className="mt-3 text-muted-foreground">No se pudo leer el contrato: {error}</p>
      ) : !best ? (
        <p className="mt-3 flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Leyendo el contrato…
        </p>
      ) : rows.length === 0 ? (
        <p className="mt-3 text-muted-foreground">Este jugador aún no tiene puntajes.</p>
      ) : (
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          {rows.map(({ game, score, rank }) => (
            <li key={game.id}>
              <Link
                to="/game/$id"
                params={{ id: game.id }}
                className="flex items-center gap-3 rounded-xl border-2 border-foreground bg-card p-3 shadow-hard transition-transform hover:-translate-y-0.5"
              >
                <img
                  src={game.cover}
                  alt=""
                  className="h-14 w-20 rounded-md border-2 border-foreground object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{game.title}</div>
                  <div className="font-mono text-sm">{score!.toLocaleString("en-US")} pts</div>
                </div>
                {rank ? (
                  <span className="flex items-center gap-1 rounded-full border-2 border-foreground bg-gold px-2.5 py-0.5 font-display font-bold text-gold-foreground">
                    {rank <= 3 ? <Medal className="h-4 w-4" /> : <Trophy className="h-4 w-4" />}#
                    {rank}
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">fuera del top 10</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-32 rounded-xl border-2 border-foreground bg-background px-4 py-2">
      <div className="font-display text-2xl font-bold">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}
