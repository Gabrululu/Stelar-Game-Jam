import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/cover/$key")({
  server: {
    handlers: {
      GET: async ({ params }) =>
        (await import("@/lib/games/games.server")).handleCoverGet(params.key),
    },
  },
});
