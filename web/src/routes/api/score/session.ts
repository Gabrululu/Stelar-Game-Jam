import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/score/session")({
  server: {
    handlers: {
      /** Dirección pública del verifier del hub (la UI la usa al publicar juegos). */
      GET: async () => (await import("@/lib/verifier/verifier.server")).handleVerifierInfo(),
      POST: async ({ request }) =>
        (await import("@/lib/verifier/verifier.server")).handleSession(request),
    },
  },
});
