import { stellarConfig } from "@/lib/stellar";

type Kit = typeof import("@creit-tech/stellar-wallets-kit").StellarWalletsKit;

/**
 * Stellar Wallets Kit v2 (JSR) es un singleton que usa APIs del navegador:
 * se carga con import() solo en el cliente y se inicializa una vez.
 */
let kitPromise: Promise<Kit> | undefined;

export function loadKit(): Promise<Kit> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("La wallet solo está disponible en el navegador."));
  }
  kitPromise ??= (async () => {
    // Lista explícita en vez de `defaultModules()`: ese helper importa el módulo de MetaMask,
    // que depende del paquete v1 de npm (`@creit.tech/stellar-wallets-kit`) y rompe el build.
    // Freighter ahora se llama Varial (FREIGHTER_ID === VARIAL_ID).
    const [{ StellarWalletsKit, Networks }, varial, albedo, xbull, lobstr, rabet, hana] =
      await Promise.all([
        import("@creit-tech/stellar-wallets-kit"),
        import("@creit-tech/stellar-wallets-kit/modules/varial"),
        import("@creit-tech/stellar-wallets-kit/modules/albedo"),
        import("@creit-tech/stellar-wallets-kit/modules/xbull"),
        import("@creit-tech/stellar-wallets-kit/modules/lobstr"),
        import("@creit-tech/stellar-wallets-kit/modules/rabet"),
        import("@creit-tech/stellar-wallets-kit/modules/hana"),
      ]);
    StellarWalletsKit.init({
      modules: [
        new varial.VarialModule(),
        new xbull.xBullModule(),
        new lobstr.LobstrModule(),
        new albedo.AlbedoModule(),
        new rabet.RabetModule(),
        new hana.HanaModule(),
      ],
      network: stellarConfig.network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET,
    });
    return StellarWalletsKit;
  })();
  return kitPromise;
}
