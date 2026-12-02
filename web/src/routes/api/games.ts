import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/games")({
  server: {
    handlers: {
      GET: async () => (await import("@/lib/games/games.server")).handleList(),
      POST: async ({ request }) => (await import("@/lib/games/games.server")).handleCreate(request),
    },
  },
});
