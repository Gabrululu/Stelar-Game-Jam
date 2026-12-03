/**
 * Stellar Arcade Hub SDK (para builds web que se cargan en el hub dentro de un iframe).
 *
 *   <script src="https://stellar-arcade-hub.mintedinpe.workers.dev/arcade-sdk.js"></script>
 *   <script>
 *     ArcadeHub.ready();                       // al cargar el juego
 *     ArcadeHub.onSession((s) => { ... });     // el jugador abrió una partida verificada
 *     ArcadeHub.submitScore(1234);             // al terminar la partida (entero ≥ 0)
 *   </script>
 *
 * El hub muestra el botón para firmar y enviar el puntaje on-chain. Si el juego tiene el
 * verifier del hub, el puntaje debe respetar las reglas de plausibilidad de la sesión.
 * Protocolo completo: docs/GAME_PROTOCOL.md en el repositorio.
 */
(function () {
  var listeners = [];
  var session = null;
  function send(msg) {
    if (window.parent && window.parent !== window) window.parent.postMessage(msg, "*");
  }
  window.addEventListener("message", function (e) {
    if (e.source !== window.parent) return;
    var d = e.data;
    if (d && d.type === "arcade:session") {
      session = { gameId: d.gameId, player: d.player, verified: !!d.verified };
      listeners.forEach(function (fn) {
        try {
          fn(session);
        } catch (err) {
          console.error(err);
        }
      });
    }
  });
  window.ArcadeHub = {
    version: 1,
    ready: function () {
      send({ type: "arcade:ready", version: 1 });
    },
    submitScore: function (score) {
      var n = Math.floor(Number(score));
      if (!isFinite(n) || n < 0) throw new Error("ArcadeHub.submitScore: entero >= 0");
      send({ type: "arcade:score", score: n });
    },
    onSession: function (fn) {
      listeners.push(fn);
      if (session) fn(session);
    },
    get session() {
      return session;
    },
  };
})();
