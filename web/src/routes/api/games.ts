import { createFileRoute } from "@tanstack/react-router";

const games = () => import("@/lib/games/games.server");

export const Route = createFileRoute("/api/games")({
  server: {
    handlers: {
      GET: async () => (await games()).handleList(),
      POST: async ({ request }) => (await games()).handleCreate(request),
      PUT: async ({ request }) => (await games()).handleUpdate(request),
    },
  },
});
