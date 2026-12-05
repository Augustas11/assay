import {
  AssayClearinghouse,
  type AssayClearinghouseSnapshot,
  type SealedRoundPreimage,
} from "@assay/hedera-agent";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const globalKey = "__assay_clearinghouse__" as const;
const sealedMemKey = "__assay_sealed_mem__" as const;
const nonceMemKey = "__assay_nonce_mem__" as const;
const txMemKey = "__assay_tx_mem__" as const;
const KV_STATE_KEY = "assay:state:v1";

function kvConfig(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL?.trim().replace(/\/+$/, "");
  const token = process.env.KV_REST_API_TOKEN?.trim();
  if (!url || !token) return null;
  return { url, token };
}

function isValidArenaAddr(): boolean {
  const raw = process.env.NEXT_PUBLIC_ASSAY_ARENA_ADDRESS?.trim();
  return Boolean(
    raw &&
      /^0x[0-9a-fA-F]{40}$/.test(raw) &&
      raw !== "0x0000000000000000000000000000000000000000",
  );
}

export function isLivePersistenceRequired(): boolean {
  return process.env.ASSAY_SIMULATE_X402 === "0" && isValidArenaAddr();
}

async function kvCommand(cmd: unknown[]): Promise<unknown> {
  const kv = kvConfig();
  if (!kv) {
    throw new Error("KV_REST_API_URL / KV_REST_API_TOKEN missing");
  }
  const res = await fetch(kv.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${kv.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(cmd),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`KV REST HTTP ${res.status}`);
  }
  const body = (await res.json()) as { result?: unknown; error?: string };
  if (body.error) {
    throw new Error(`KV error: ${body.error}`);
  }
  return body.result ?? null;
}

async function readSnapshotFromKv(): Promise<Partial<AssayClearinghouseSnapshot> | null> {
  const kv = kvConfig();
  if (!kv) return null;
  const raw = await kvCommand(["GET", KV_STATE_KEY]);
  if (typeof raw !== "string" || !raw) return null;
  return JSON.parse(raw) as Partial<AssayClearinghouseSnapshot>;
}

async function writeSnapshotToKv(serialized: string): Promise<void> {
  const kv = kvConfig();
  if (!kv) return;
  await kvCommand(["SET", KV_STATE_KEY, serialized]);
}

async function readSnapshotFromFile(): Promise<Partial<AssayClearinghouseSnapshot> | null> {
  const filePath = process.env.ASSAY_STATE_FILE?.trim();
  if (!filePath) return null;
  try {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw) as Partial<AssayClearinghouseSnapshot>;
  } catch {
    return null;
  }
}

async function writeSnapshotToFile(serialized: string): Promise<void> {
  const filePath = process.env.ASSAY_STATE_FILE?.trim();
  if (!filePath) return;
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, serialized, "utf8");
}

function getMemSealedMap(): Map<number, SealedRoundPreimage> {
  const g = globalThis as unknown as Record<string, Map<number, SealedRoundPreimage> | undefined>;
  if (!g[sealedMemKey]) g[sealedMemKey] = new Map();
  return g[sealedMemKey]!;
}

function getMemNonceMap(): Map<string, number> {
  const g = globalThis as unknown as Record<string, Map<string, number> | undefined>;
  if (!g[nonceMemKey]) g[nonceMemKey] = new Map();
  return g[nonceMemKey]!;
}

function getMemTxSet(): Set<string> {
  const g = globalThis as unknown as Record<string, Set<string> | undefined>;
  if (!g[txMemKey]) g[txMemKey] = new Set();
  return g[txMemKey]!;
}

export function getClearinghouse(): AssayClearinghouse {
  const g = globalThis as unknown as Record<string, AssayClearinghouse | undefined>;
  if (!g[globalKey]) {
    g[globalKey] = new AssayClearinghouse({
      simulate: process.env.ASSAY_SIMULATE_X402 !== "0",
      network:
        process.env.HEDERA_NETWORK === "hedera:mainnet"
          ? "hedera:mainnet"
          : "hedera:testnet",
    });
  }
  return g[globalKey]!;
}

/** Re-hydrate state on every request from KV/file so concurrent serverless lambdas stay consistent; fail closed in live mode. */
export async function loadClearinghouse(): Promise<AssayClearinghouse> {
  const ch = getClearinghouse();
  const liveReq = isLivePersistenceRequired();
  const kv = kvConfig();

  if (liveReq && !kv) {
    throw new Error("KV persistence (KV_REST_API_URL / KV_REST_API_TOKEN) is required in live mode");
  }

  try {
    const snap = kv ? await readSnapshotFromKv() : await readSnapshotFromFile();
    if (snap) {
      ch.hydrateSnapshot(snap);
    }
  } catch (err) {
    if (liveReq) {
      throw new Error(
        `Unable to load live state from KV: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return ch;
}

/** Persist mutated clearinghouse state to KV/file; fail closed in live mode if persistence fails. */
export async function persistClearinghouse(ch: AssayClearinghouse): Promise<void> {
  const liveReq = isLivePersistenceRequired();
  const kv = kvConfig();
  if (liveReq && !kv) {
    throw new Error("KV persistence is required in live mode");
  }
  if (!kv && !process.env.ASSAY_STATE_FILE?.trim()) return;

  const serialized = JSON.stringify(serializeJsonSafe(ch.exportSnapshot()));
  try {
    await Promise.all([writeSnapshotToKv(serialized), writeSnapshotToFile(serialized)]);
  } catch (err) {
    if (liveReq) {
      throw new Error(
        `Failed to persist live state to KV: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

/** Atomically store sealed round preimage using SET NX so an active round salt can never be overwritten. */
export async function saveSealedRoundAtomic(preimage: SealedRoundPreimage): Promise<boolean> {
  const kv = kvConfig();
  if (kv) {
    const res = await kvCommand([
      "SET",
      `assay:sealed:${preimage.roundId}`,
      JSON.stringify(preimage),
      "NX",
    ]);
    return res === "OK";
  }
  if (isLivePersistenceRequired()) {
    throw new Error("KV persistence is required for sealed rounds in live mode");
  }
  const map = getMemSealedMap();
  if (map.has(preimage.roundId)) return false;
  map.set(preimage.roundId, preimage);
  return true;
}

export async function loadSealedRound(roundId: number): Promise<SealedRoundPreimage | null> {
  const kv = kvConfig();
  if (kv) {
    const raw = await kvCommand(["GET", `assay:sealed:${roundId}`]);
    if (typeof raw !== "string" || !raw) return null;
    return JSON.parse(raw) as SealedRoundPreimage;
  }
  return getMemSealedMap().get(roundId) ?? null;
}

/** Single-use EIP-191 reveal nonce check with 5-minute TTL. */
export async function consumeRevealNonce(nonce: string): Promise<boolean> {
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(nonce)) {
    return false;
  }
  const kv = kvConfig();
  if (kv) {
    const res = await kvCommand(["SET", `assay:nonce:${nonce}`, "1", "EX", 300, "NX"]);
    return res === "OK";
  }
  const now = Date.now();
  const map = getMemNonceMap();
  for (const [k, exp] of map.entries()) {
    if (exp <= now) map.delete(k);
  }
  if (map.has(nonce)) return false;
  map.set(nonce, now + 300_000);
  return true;
}

/** Single-use Arena txHash guard keyed per action to prevent cross-action or duplicate tx replay. */
export async function consumeArenaTxHash(action: string, txHash: string): Promise<boolean> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    return false;
  }
  const normalized = `${action}:${txHash.toLowerCase()}`;
  const kv = kvConfig();
  if (kv) {
    const res = await kvCommand(["SET", `assay:tx:${normalized}`, "1", "EX", 2_592_000, "NX"]);
    return res === "OK";
  }
  if (isLivePersistenceRequired()) {
    throw new Error("KV persistence is required for transaction replay protection in live mode");
  }
  const set = getMemTxSet();
  if (set.has(normalized)) return false;
  set.add(normalized);
  return true;
}

export function serializeJsonSafe<T>(value: T): unknown {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
  );
}
