import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Play, Sparkles } from "lucide-react";
import {
  CATEGORIES,
  formatFee,
  matchesCategory,
  onchain,
  useArcade,
  type Category,
} from "@/lib/arcade-store";
import { GameCard, GlowBadge } from "@/components/arcade/GameCard";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Stellar Arcade Hub — Juegos indie en Stellar Testnet" },
      {
        name: "description",
        content:
          "Juega y publica videojuegos indie HTML5 con leaderboards on-chain en Stellar Testnet.",
      },
      { property: "og:title", content: "Stellar Arcade Hub" },
      {
        property: "og:description",
        content: "El itch.io on-chain para juegos indie en Stellar Testnet.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const { games } = useArcade();
  const [cat, setCat] = useState<Category>("Todos");
  const featured = games.find((g) => g.id === "lumen-runner") ?? games[0]!;
  const featuredFee = onchain(featured)?.feeXlm;
  const list = games.filter((g) => matchesCategory(g, cat));

  return (
    <main className="mx-auto max-w-7xl px-4 pb-20">
      <motion.section
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="mt-8 grid overflow-hidden rounded-3xl border-2 border-foreground bg-gold shadow-hard-lg md:grid-cols-[1.1fr_1fr]"
      >
        <div className="flex flex-col justify-center gap-6 p-8 text-gold-foreground md:p-12">
          <span className="flex w-fit items-center gap-2 rounded-full bg-primary px-3 py-1 font-mono text-xs uppercase tracking-widest text-primary-foreground">
            <Sparkles className="h-3.5 w-3.5 text-gold" /> Juego destacado
          </span>
          <h1 className="text-6xl font-medium leading-[0.95] md:text-7xl">
            {featured.title.split(" ")[0]} <em>{featured.title.split(" ").slice(1).join(" ")}</em>
          </h1>
          <p className="max-w-md text-lg leading-relaxed">{featured.description}</p>
          <div className="flex flex-wrap gap-2">
            <GlowBadge>Testnet Ready</GlowBadge>
            <GlowBadge tone="accent">Soroban Powered</GlowBadge>
            <GlowBadge tone="accent">Leaderboard On-Chain</GlowBadge>
          </div>
          <Link
            to="/game/$id"
            params={{ id: featured.id }}
            className="group inline-flex w-fit items-center gap-3 rounded-full bg-primary py-2 pl-6 pr-2 font-semibold text-primary-foreground transition-transform hover:-translate-y-0.5"
          >
            Play Now · {formatFee(featuredFee)}
            <span className="grid h-9 w-9 place-items-center rounded-full bg-gold text-gold-foreground transition-transform group-hover:rotate-12">
              <Play className="h-4 w-4" />
            </span>
          </Link>
        </div>
        <div className="relative min-h-[300px] border-t-2 border-foreground md:border-l-2 md:border-t-0">
          <img
            src={featured.cover}
            alt={featured.title}
            width={1536}
            height={864}
            className="absolute inset-0 h-full w-full object-cover"
          />
          {featuredFee === 0 && (
            <span className="absolute bottom-5 right-5 rotate-6 rounded-full border-2 border-foreground bg-card px-4 py-2 font-display text-lg italic shadow-hard">
              ¡Free to play!
            </span>
          )}
        </div>
      </motion.section>

      <section className="mt-16">
        <div className="mb-8 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
              Catálogo
            </p>
            <h2 className="text-5xl font-medium">
              The <em className="text-highlight">Marketplace</em>
            </h2>
          </div>
          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map((c) => (
              <button
                key={c}
                onClick={() => setCat(c)}
                className={`rounded-full border-2 border-foreground px-4 py-1.5 text-sm font-medium transition-all ${
                  cat === c
                    ? "bg-primary text-primary-foreground shadow-hard"
                    : "bg-card text-foreground hover:-translate-y-0.5 hover:bg-gold"
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
        <motion.div layout className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          <AnimatePresence mode="popLayout">
            {list.map((g, i) => (
              <GameCard key={g.id} game={g} index={i} />
            ))}
          </AnimatePresence>
        </motion.div>
        {list.length === 0 && (
          <p className="py-12 text-center text-muted-foreground">
            No hay juegos en esta categoría todavía.
          </p>
        )}
      </section>
    </main>
  );
}
