import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/moderate")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        (await import("@/lib/games/games.server")).handleModerate(request),
    },
  },
});
