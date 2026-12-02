import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/score/session")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        (await import("@/lib/verifier/verifier.server")).handleSession(request),
    },
  },
});
