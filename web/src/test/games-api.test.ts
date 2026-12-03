import { beforeEach, describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { env } from "cloudflare:workers";
import {
  handleCoverGet,
  handleCoverUpload,
  handleReport,
  handleUpdate,
  type StoredGameMeta,
} from "@/lib/games/games.server";
import { normalizeMeta, signedMessage, type MetaInput } from "@/lib/games/meta";

const kv = env["GAMES"] as {
  data: Map<string, unknown>;
  put: (k: string, v: string) => Promise<void>;
  get: (k: string, t?: "json") => Promise<unknown>;
};

const creator = Keypair.random();
const stranger = Keypair.random();

const base: StoredGameMeta = {
  id: "mi-juego-ab12",
  title: "Mi juego",
  genre: "Arcade",
  description: "Original",
  coverUrl: undefined,
  buildUrl: undefined,
  contractId: undefined,
  creator: creator.publicKey(),
  txHash: "a".repeat(64),
  createdAt: 1,
};

const meta = (over: Partial<MetaInput> = {}): MetaInput =>
  normalizeMeta({
    id: base.id,
    title: "Mi juego 2",
    genre: "Arcade",
    description: "Editado",
    coverUrl: "",
    buildUrl: "https://example.com/build/",
    contractId: "",
    ...over,
  });

async function signed(kp: Keypair, m: MetaInput, timestamp = Date.now()) {
  const message = await signedMessage("edit", m.id, timestamp, m);
  return { signature: btoa(String.fromCharCode(...kp.signMessage(message))), timestamp };
}

const req = (body: unknown, method = "PUT") =>
  new Request("https://hub.test/api/games", {
    method,
    headers: { "content-type": "application/json", "cf-connecting-ip": "1.2.3.4" },
    body: JSON.stringify(body),
  });

beforeEach(async () => {
  kv.data.clear();
  await kv.put(`game:${base.id}`, JSON.stringify(base));
});

describe("PUT /api/games (editar con firma SEP-53)", () => {
  it("acepta la firma del creador y guarda los cambios", async () => {
    const m = meta();
    const res = await handleUpdate(req({ meta: m, ...(await signed(creator, m)) }));
    expect(res.status).toBe(200);
    const stored = (await kv.get(`game:${base.id}`, "json")) as StoredGameMeta;
    expect(stored.title).toBe("Mi juego 2");
    expect(stored.creator).toBe(creator.publicKey());
  });

  it("rechaza la firma de otra wallet", async () => {
    const m = meta();
    const res = await handleUpdate(req({ meta: m, ...(await signed(stranger, m)) }));
    expect(res.status).toBe(403);
  });

  it("rechaza si se cambian los datos después de firmar", async () => {
    const m = meta();
    const sig = await signed(creator, m);
    const res = await handleUpdate(req({ meta: { ...m, title: "Otro" }, ...sig }));
    expect(res.status).toBe(403);
  });

  it("rechaza firmas vencidas", async () => {
    const m = meta();
    const res = await handleUpdate(
      req({ meta: m, ...(await signed(creator, m, Date.now() - 11 * 60 * 1000)) }),
    );
    expect(res.status).toBe(400);
  });

  it("valida URLs y género", async () => {
    for (const bad of [{ buildUrl: "javascript:alert(1)" }, { genre: "Casino" }]) {
      const m = meta(bad);
      const res = await handleUpdate(req({ meta: m, ...(await signed(creator, m)) }));
      expect(res.status).toBe(400);
    }
  });
});

describe("POST /api/report", () => {
  it("cuenta un reporte por IP", async () => {
    const r1 = await handleReport(req({ id: base.id }, "POST"));
    const r2 = await handleReport(req({ id: base.id }, "POST"));
    expect(((await r1.json()) as { reports: number }).reports).toBe(1);
    expect(((await r2.json()) as { reports: number }).reports).toBe(1);
  });
});

describe("portadas", () => {
  const upload = (type: string, bytes: number) =>
    handleCoverUpload(
      new Request("https://hub.test/api/covers", {
        method: "POST",
        headers: { "content-type": type },
        body: new Uint8Array(bytes),
      }),
    );

  it("sube y sirve una imagen", async () => {
    const res = await upload("image/png", 1000);
    expect(res.status).toBe(201);
    const { url } = (await res.json()) as { url: string };
    const got = await handleCoverGet(url.split("/").pop()!);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/png");
  });

  it("rechaza tipos no permitidos y archivos de más de 1 MB", async () => {
    expect((await upload("image/svg+xml", 100)).status).toBe(415);
    expect((await upload("image/png", 1024 * 1024 + 1)).status).toBe(413);
  });
});
