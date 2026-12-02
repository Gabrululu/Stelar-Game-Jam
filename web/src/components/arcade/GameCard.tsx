import { Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { Play, Users } from "lucide-react";
import { formatFee, onchain, type Game } from "@/lib/arcade-store";
import { truncateAddress } from "@/services/stellarAdapter";

export function GameCard({ game, index }: { game: Game; index: number }) {
  const state = onchain(game);
  const status =
    game.chain === undefined
      ? "Cargando datos on-chain…"
      : game.chain === "error"
        ? "No se pudo leer la red"
        : game.chain === null
          ? "No registrado on-chain"
          : null;
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95 }}
      transition={{ delay: index * 0.05 }}
      whileHover={{ y: -6 }}
      className="group overflow-hidden rounded-2xl border-2 border-foreground bg-card shadow-hard transition-shadow hover:shadow-hard-lg"
    >
      <Link to="/game/$id" params={{ id: game.id }} className="block">
        <div className="relative aspect-[16/10] overflow-hidden border-b-2 border-foreground">
          <img
            src={game.cover}
            alt={game.title}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
          />
          <span className="absolute left-3 top-3 rounded-full border-2 border-foreground bg-card px-2.5 py-0.5 font-mono text-xs font-semibold text-foreground">
            {game.genre}
          </span>
          <span
            className={`absolute right-3 top-3 rotate-3 rounded-full border-2 border-foreground px-2.5 py-0.5 font-mono text-xs font-bold ${state && state.feeXlm > 0 ? "bg-gold text-gold-foreground" : "bg-card text-foreground"}`}
          >
            {formatFee(state?.feeXlm)}
          </span>
        </div>
        <div className="space-y-3 p-4">
          <div>
            <h3 className="text-2xl font-semibold">{game.title}</h3>
            <p className="font-mono text-xs text-muted-foreground">
              {state ? `por ${truncateAddress(state.creator, 4, 4)}` : status}
            </p>
          </div>
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Users className="h-3.5 w-3.5" />{" "}
              {state ? `${state.plays.toLocaleString("en-US")} partidas` : "—"}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-primary px-4 py-1.5 text-sm font-semibold text-primary-foreground transition-colors group-hover:bg-gold group-hover:text-gold-foreground">
              <Play className="h-3.5 w-3.5" /> Play
            </span>
          </div>
        </div>
      </Link>
    </motion.div>
  );
}

export function GlowBadge({
  children,
  tone = "primary",
}: {
  children: React.ReactNode;
  tone?: "primary" | "accent" | "gold";
}) {
  const cls = {
    primary: "bg-primary text-primary-foreground -rotate-2",
    accent: "bg-card text-foreground rotate-1",
    gold: "bg-gold text-gold-foreground -rotate-1",
  }[tone];
  return (
    <span
      className={`inline-flex items-center rounded-full border-2 border-foreground px-3 py-1 font-mono text-xs font-semibold ${cls}`}
    >
      {children}
    </span>
  );
}
