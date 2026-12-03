import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Droplets, Gamepad2, Loader2, Upload, Wallet, LogOut } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useArcade } from "@/lib/arcade-store";
import {
  NETWORK_LABEL,
  connectWallet,
  disconnectWallet,
  fundWithFriendbot,
  getBalance,
  truncateAddress,
} from "@/services/stellarAdapter";
import { stellarConfig } from "@/lib/stellar";

export function Navbar() {
  const { wallet, setWallet, setUploadOpen } = useArcade();
  const [loading, setLoading] = useState(false);

  const onConnect = async () => {
    setLoading(true);
    try {
      const w = await connectWallet();
      setWallet(w);
      toast.success("Wallet conectada", { description: truncateAddress(w.address, 4, 4) });
      if (!w.funded) toast.info("Tu cuenta aún no existe en la red. Fondéala con Friendbot.");
    } catch (e) {
      toast.error((e as Error)?.message || "No se pudo conectar la wallet");
    } finally {
      setLoading(false);
    }
  };

  const onDisconnect = async () => {
    await disconnectWallet();
    setWallet(null);
  };

  const onFund = async () => {
    if (!wallet) return;
    setLoading(true);
    try {
      await fundWithFriendbot(wallet.address);
      setWallet({ ...wallet, ...(await getBalance(wallet.address)) });
      toast.success("Cuenta fondeada con Friendbot");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/70 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4">
        <Link to="/" className="flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-full border-2 border-foreground bg-gold shadow-hard">
            <Gamepad2 className="h-5 w-5 text-gold-foreground" />
          </span>
          <span className="hidden font-display text-xl font-semibold leading-none sm:block">
            Stellar <em className="text-highlight">Arcade</em> Hub
          </span>
        </Link>

        <div className="ml-2 hidden items-center gap-2 rounded-full border border-foreground/20 bg-card px-3 py-1 font-mono text-xs font-medium text-foreground md:flex">
          <span className="h-2 w-2 animate-pulse rounded-full bg-success" />
          {NETWORK_LABEL}
        </div>

        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="rounded-full border-2 border-foreground bg-card"
            onClick={() => setUploadOpen(true)}
          >
            <Upload /> <span className="hidden sm:inline">Upload Game</span>
          </Button>
          {wallet && !wallet.funded && stellarConfig.friendbotUrl && (
            <Button
              size="sm"
              variant="outline"
              className="rounded-full border-2 border-foreground bg-card"
              onClick={onFund}
              disabled={loading}
            >
              {loading ? <Loader2 className="animate-spin" /> : <Droplets />}
              <span className="hidden sm:inline">Fondear con Friendbot</span>
            </Button>
          )}
          {wallet ? (
            <div className="flex items-center gap-2 rounded-full border-2 border-foreground bg-card py-1 pl-4 pr-1 shadow-hard">
              <Link
                to="/player/$address"
                params={{ address: wallet.address }}
                title="Ver mi perfil"
                className="text-right leading-tight hover:underline"
              >
                <div className="font-mono text-xs text-muted-foreground">
                  {truncateAddress(wallet.address)}
                </div>
                <div className="text-xs font-bold text-foreground">
                  {wallet.balance.toLocaleString("en-US", { minimumFractionDigits: 2 })} XLM
                </div>
              </Link>
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8"
                onClick={onDisconnect}
                aria-label="Desconectar"
              >
                <LogOut />
              </Button>
            </div>
          ) : (
            <Button size="sm" onClick={onConnect} disabled={loading} variant="stellar">
              {loading ? <Loader2 className="animate-spin" /> : <Wallet />}
              <span className="hidden sm:inline">Connect Wallet</span>
              <span className="sm:hidden">Connect</span>
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
