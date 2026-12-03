import { useEffect, useRef, useState } from "react";
import { ImageUp, Loader2, Rocket, Save, ShieldCheck } from "lucide-react";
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
import { fromStored, useArcade, type Game } from "@/lib/arcade-store";
import { GENRES } from "@/lib/games/meta";
import { isValidAddress, publishGame } from "@/services/stellarAdapter";
import {
  hubVerifier,
  savePublishedGame,
  updatePublishedGame,
  uploadCover,
} from "@/services/gamesApi";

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
type FormState = typeof empty;

/** Publicar un juego nuevo (registro on-chain + metadatos firmados). */
export function UploadGameDialog() {
  const { uploadOpen, setUploadOpen, wallet, addGame } = useArcade();
  const [f, setF] = useState(empty);
  const [antiCheat, setAntiCheat] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (uploadOpen && wallet)
      setF((p) => ({ ...p, creatorAddress: p.creatorAddress || wallet.address }));
  }, [uploadOpen, wallet]);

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
    const creator = f.creatorAddress.trim();
    try {
      const verifier = antiCheat ? await hubVerifier() : undefined;
      if (antiCheat && !verifier) {
        throw new Error("No se pudo obtener el verifier del hub; inténtalo de nuevo");
      }
      const { id, hash } = await publishGame(
        { title: f.title, creatorAddress: creator, feeXlm: fee },
        wallet?.address,
        verifier,
      );
      toast.success(`"${f.title}" registrado on-chain`, {
        description: `Tx ${hash.slice(0, 12)}… Ahora firma los metadatos en tu wallet.`,
      });
      try {
        const stored = await savePublishedGame(creator, { id, ...metaFields(f) }, hash);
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
            Tu wallet firma dos veces: el registro en el contrato del hub y los metadatos (nombre,
            descripción, portada), que se guardan en el hub y podrás editar después.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <MetaFields f={f} setF={setF} />
          <Field label="Wallet del creador">
            <Input
              value={f.creatorAddress}
              onChange={(e) => setF((p) => ({ ...p, creatorAddress: e.target.value }))}
              placeholder="G..."
              className="font-mono text-xs"
            />
          </Field>
          <Field label="Tarifa por partida (XLM)">
            <Input
              type="number"
              min="0"
              step="0.1"
              value={f.fee}
              onChange={(e) => setF((p) => ({ ...p, fee: e.target.value }))}
            />
          </Field>
          <label className="flex items-start gap-3 rounded-lg border-2 border-foreground bg-gold/30 p-3 text-sm">
            <input
              type="checkbox"
              checked={antiCheat}
              onChange={(e) => setAntiCheat(e.target.checked)}
              className="mt-1"
            />
            <span>
              <span className="flex items-center gap-1 font-bold">
                <ShieldCheck className="h-4 w-4" /> Anti-trampa del hub
              </span>
              Los puntajes necesitan la co-firma del verifier del hub (sesión de juego y reglas de
              plausibilidad). Sin esto, cualquiera puede enviar cualquier puntaje.
            </span>
          </label>
          <Button type="submit" disabled={busy} variant="stellar" className="w-full">
            {busy ? <Loader2 className="animate-spin" /> : <Rocket />} Publish to Stellar Testnet
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Editar metadatos de un juego de la comunidad (firma el creador). */
export function EditGameDialog({
  game,
  open,
  onOpenChange,
}: {
  game: Game;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { wallet, addGame } = useArcade();
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setF({
      ...empty,
      title: game.title,
      description: game.description,
      genre: game.genre,
      buildUrl: game.buildUrl ?? "",
      coverUrl: game.community?.coverUrl ?? "",
      contractId: game.contractId ?? "",
    });
  }, [open, game]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const creator = game.community?.creator;
    if (!creator || wallet?.address !== creator) {
      toast.error("Conecta la wallet del creador para editar");
      return;
    }
    setBusy(true);
    try {
      const stored = await updatePublishedGame(creator, { id: game.id, ...metaFields(f) });
      addGame(fromStored(stored));
      toast.success("Metadatos actualizados");
      onOpenChange(false);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">Editar juego</DialogTitle>
          <DialogDescription>
            Tu wallet firma los cambios (SEP-53). La tarifa y el verifier viven en el contrato y no
            se cambian aquí.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <MetaFields f={f} setF={setF} />
          <Button type="submit" disabled={busy} variant="stellar" className="w-full">
            {busy ? <Loader2 className="animate-spin" /> : <Save />} Guardar cambios
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const metaFields = (f: FormState) => ({
  title: f.title,
  genre: f.genre,
  description: f.description,
  coverUrl: f.coverUrl,
  buildUrl: f.buildUrl,
  contractId: f.contractId,
});

function MetaFields({
  f,
  setF,
}: {
  f: FormState;
  setF: React.Dispatch<React.SetStateAction<FormState>>;
}) {
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const set =
    (k: keyof FormState) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setF((p) => ({ ...p, [k]: e.target.value }));

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadCover(file);
      setF((p) => ({ ...p, coverUrl: url }));
      toast.success("Portada subida");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <>
      <Field label="Nombre del juego">
        <Input
          value={f.title}
          onChange={set("title")}
          placeholder="Lumen Runner 2"
          maxLength={80}
        />
      </Field>
      <Field label="Descripción breve">
        <Textarea value={f.description} onChange={set("description")} rows={3} maxLength={1000} />
      </Field>
      <Field label="Género">
        <select
          value={f.genre}
          onChange={set("genre")}
          className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
        >
          {GENRES.map((c) => (
            <option key={c} value={c} className="bg-popover">
              {c}
            </option>
          ))}
        </select>
      </Field>
      <Field label="URL del build web (https:// o IPFS)">
        <Input value={f.buildUrl} onChange={set("buildUrl")} placeholder="https://..." />
      </Field>
      <Field label="Portada">
        <div className="flex gap-2">
          <Input
            value={f.coverUrl}
            onChange={set("coverUrl")}
            placeholder="https://... o sube una imagen"
          />
          <Button
            type="button"
            variant="outline"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
          >
            {uploading ? <Loader2 className="animate-spin" /> : <ImageUp />} Subir
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={onFile}
          />
        </div>
        {f.coverUrl && (
          <img
            src={f.coverUrl}
            alt="Vista previa de la portada"
            className="mt-2 h-24 w-40 rounded-md border-2 border-foreground object-cover"
          />
        )}
      </Field>
      <Field label="Soroban Contract ID (opcional)">
        <Input
          value={f.contractId}
          onChange={set("contractId")}
          placeholder="C..."
          className="font-mono text-xs"
        />
      </Field>
    </>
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
