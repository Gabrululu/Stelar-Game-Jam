import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/covers")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        (await import("@/lib/games/games.server")).handleCoverUpload(request),
    },
  },
});
