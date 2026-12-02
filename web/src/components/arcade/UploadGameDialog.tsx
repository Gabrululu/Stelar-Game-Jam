import { useEffect, useState } from "react";
import { Loader2, Rocket } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CATEGORIES, fromStored, useArcade } from "@/lib/arcade-store";
import { savePublishedGame } from "@/services/gamesApi";
import { isValidAddress, publishGame } from "@/services/stellarAdapter";

const empty = {
  title: "",
  description: "",
  genre: "Arcade",
  buildUrl: "",
  coverUrl: "",
  creatorAddress: "",
  contractId: "",
  fee: "0",
};

export function UploadGameDialog() {
  const { uploadOpen, setUploadOpen, wallet, addGame } = useArcade();
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (uploadOpen && wallet)
      setF((p) => ({ ...p, creatorAddress: p.creatorAddress || wallet.address }));
  }, [uploadOpen, wallet]);

  const set =
    (k: keyof typeof empty) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setF((p) => ({ ...p, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.title.trim() || !f.creatorAddress.trim()) {
      toast.error("Nombre y wallet del creador son obligatorios");
      return;
    }
    if (!isValidAddress(f.creatorAddress.trim())) {
      toast.error("La wallet del creador debe ser una cuenta Stellar válida (G...)");
      return;
    }
    setBusy(true);
    const fee = Math.max(0, Number(f.fee) || 0);
    try {
      const { id, hash } = await publishGame(
        { title: f.title, creatorAddress: f.creatorAddress.trim(), feeXlm: fee },
        wallet?.address,
      );
      toast.success(`"${f.title}" registrado on-chain`, {
        description: `Tx ${hash.slice(0, 12)}…`,
      });
      try {
        const stored = await savePublishedGame(
          {
            id,
            title: f.title,
            genre: f.genre,
            description: f.description,
            coverUrl: f.coverUrl,
            buildUrl: f.buildUrl,
            contractId: f.contractId,
          },
          hash,
        );
        addGame(fromStored(stored));
        setUploadOpen(false);
        setF(empty);
      } catch (err) {
        // El juego ya existe on-chain; solo faltan los metadatos.
        toast.error(
          `Registrado on-chain, pero no se guardaron los metadatos: ${(err as Error).message}`,
        );
      }
    } catch (err) {
      toast.error((err as Error)?.message || "No se pudo publicar el juego");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">
            Upload Your <em className="text-highlight">Game</em>
          </DialogTitle>
          <DialogDescription>
            Registra tu juego en el contrato del hub (firma tu wallet). Nombre, descripción y
            portada se guardan en el hub, ligados a esa transacción, y no se pueden editar después.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Nombre del juego">
            <Input value={f.title} onChange={set("title")} placeholder="Lumen Runner 2" />
          </Field>
          <Field label="Descripción breve">
            <Textarea value={f.description} onChange={set("description")} rows={3} />
          </Field>
          <Field label="Género">
            <select
              value={f.genre}
              onChange={set("genre")}
              className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
            >
              {CATEGORIES.filter((c) => c !== "Todos").map((c) => (
                <option key={c} value={c} className="bg-popover">
                  {c}
                </option>
              ))}
            </select>
          </Field>
          <Field label="URL del build web / IPFS">
            <Input
              value={f.buildUrl}
              onChange={set("buildUrl")}
              placeholder="https://ipfs.io/ipfs/..."
            />
          </Field>
          <Field label="URL de la portada">
            <Input value={f.coverUrl} onChange={set("coverUrl")} placeholder="https://..." />
          </Field>
          <Field label="Wallet del creador">
            <Input
              value={f.creatorAddress}
              onChange={set("creatorAddress")}
              placeholder="G..."
              className="font-mono text-xs"
            />
          </Field>
          <Field label="Soroban Contract ID (opcional)">
            <Input
              value={f.contractId}
              onChange={set("contractId")}
              placeholder="C..."
              className="font-mono text-xs"
            />
          </Field>
          <Field label="Tarifa por partida (XLM)">
            <Input type="number" min="0" step="0.1" value={f.fee} onChange={set("fee")} />
          </Field>
          <Button type="submit" disabled={busy} variant="stellar" className="w-full">
            {busy ? <Loader2 className="animate-spin" /> : <Rocket />} Publish to Stellar Testnet
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}
