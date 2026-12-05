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
const memVersionKey = "__assay_mem_version__" as const;
const KV_STATE_KEY = "assay:state:v1";
const KV_VERSION_KEY = "assay:state:version";
const SUPPORTED_BASE_CHAIN_IDS = new Set([8453, 84532]);

const CAS_PERSIST_LUA = `
local cur = tonumber(redis.call('GET', KEYS[1]) or '0')
if cur ~= tonumber(ARGV[1]) then
  return 0
end
redis.call('SET', KEYS[1], ARGV[2])
redis.call('SET', KEYS[2], ARGV[3])
return 1
`.trim();

export class StateConflictError extends Error {
  constructor(message = "Concurrent state update conflict; please retry") {
    super(message);
    this.name = "StateConflictError";
  }
}

export class RequestConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RequestConflictError";
  }
}

export interface AssayRuntimeMode {
  mode: "live" | "simulation";
  arenaAddress: `0x${string}` | null;
  rpcUrl: string;
  chainId: number;
  minConfirmations: number;
}

function kvConfig(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL?.trim().replace(/\/+$/, "");
  const token = process.env.KV_REST_API_TOKEN?.trim();
  if (!url || !token) return null;
  return { url, token };
}

function parseArenaAddress(): `0x${string}` | null {
  const raw = process.env.NEXT_PUBLIC_ASSAY_ARENA_ADDRESS?.trim();
  if (
    raw &&
    /^0x[0-9a-fA-F]{40}$/.test(raw) &&
    raw !== "0x0000000000000000000000000000000000000000"
  ) {
    return raw as `0x${string}`;
  }
  return null;
}

/** Single source of truth for runtime mode across all API routes and persistence helpers. Fails closed in live mode. */
export function resolveRuntimeMode(): AssayRuntimeMode {
  const simulate = process.env.ASSAY_SIMULATE_X402 !== "0";
  const arenaAddress = parseArenaAddress();
  const rawChainId = Number(process.env.NEXT_PUBLIC_ASSAY_CHAIN_ID ?? 8453);
  const chainId = Number.isInteger(rawChainId) && rawChainId > 0 ? rawChainId : 8453;
  const defaultRpc =
    chainId === 84532 ? "https://sepolia.base.org" : "https://mainnet.base.org";
  const rpcUrl = process.env.BASE_RPC_URL?.trim() || defaultRpc;

  if (!simulate) {
    if (!arenaAddress) {
      throw new Error(
        "Live mode (ASSAY_SIMULATE_X402=0) requires valid non-zero NEXT_PUBLIC_ASSAY_ARENA_ADDRESS",
      );
    }
    if (!kvConfig()) {
      throw new Error(
        "Live mode (ASSAY_SIMULATE_X402=0) requires KV_REST_API_URL and KV_REST_API_TOKEN",
      );
    }
    if (!SUPPORTED_BASE_CHAIN_IDS.has(chainId)) {
      throw new Error(
        `Live mode only supports Base Mainnet (8453) or Base Sepolia (84532); got ${chainId}`,
      );
    }
    const rawConfs = Number(process.env.ASSAY_MIN_CONFIRMATIONS ?? 3);
    const minConfirmations = Number.isFinite(rawConfs)
      ? Math.max(3, Math.trunc(rawConfs))
      : 3;
    return {
      mode: "live",
      arenaAddress,
      rpcUrl,
      chainId,
      minConfirmations,
    };
  }

  return {
    mode: "simulation",
    arenaAddress,
    rpcUrl,
    chainId,
    minConfirmations: 1,
  };
}

export function isLivePersistenceRequired(): boolean {
  return process.env.ASSAY_SIMULATE_X402 === "0";
}

export function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "unknown";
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

function getMemVersion(): number {
  const g = globalThis as unknown as Record<string, number | undefined>;
  return g[memVersionKey] ?? 0;
}

function setMemVersion(v: number): void {
  const g = globalThis as unknown as Record<string, number | undefined>;
  g[memVersionKey] = v;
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
export async function loadClearinghouseWithVersion(): Promise<{
  ch: AssayClearinghouse;
  version: number;
}> {
  const ch = getClearinghouse();
  const mode = resolveRuntimeMode();
  const liveReq = mode.mode === "live";
  const kv = kvConfig();

  try {
    if (kv) {
      const [rawVer, snap] = await Promise.all([
        kvCommand(["GET", KV_VERSION_KEY]),
        readSnapshotFromKv(),
      ]);
      if (snap) {
        ch.hydrateSnapshot(snap);
      }
      const ver = rawVer !== null && rawVer !== undefined ? Number(rawVer) : 0;
      return { ch, version: Number.isFinite(ver) ? ver : 0 };
    }
    const snap = await readSnapshotFromFile();
    if (snap) {
      ch.hydrateSnapshot(snap);
    }
    return { ch, version: getMemVersion() };
  } catch (err) {
    if (liveReq) {
      throw new Error(
        `Unable to load live state from KV: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return { ch, version: getMemVersion() };
  }
}

export async function loadClearinghouse(): Promise<AssayClearinghouse> {
  const { ch } = await loadClearinghouseWithVersion();
  return ch;
}

/** Persist mutated clearinghouse state with optimistic CAS version check; fail closed in live mode. */
export async function persistClearinghouseCas(
  ch: AssayClearinghouse,
  expectedVersion: number,
): Promise<number> {
  const mode = resolveRuntimeMode();
  const liveReq = mode.mode === "live";
  const kv = kvConfig();
  if (liveReq && !kv) {
    throw new Error("KV persistence is required in live mode");
  }
  const nextVersion = expectedVersion + 1;
  const serialized = JSON.stringify(serializeJsonSafe(ch.exportSnapshot()));

  if (kv) {
    const res = await kvCommand([
      "EVAL",
      CAS_PERSIST_LUA,
      2,
      KV_VERSION_KEY,
      KV_STATE_KEY,
      String(expectedVersion),
      String(nextVersion),
      serialized,
    ]);
    if (Number(res) !== 1) {
      throw new StateConflictError();
    }
  } else {
    if (getMemVersion() !== expectedVersion) {
      throw new StateConflictError();
    }
    setMemVersion(nextVersion);
  }

  if (process.env.ASSAY_STATE_FILE?.trim()) {
    try {
      await writeSnapshotToFile(serialized);
    } catch (err) {
      if (liveReq) {
        throw new Error(
          `Failed to persist live state file: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }
  return nextVersion;
}

/** Execute a state mutation inside an optimistic CAS retry loop so concurrent requests never clobber updates. */
export async function withClearinghouseMutation<T>(
  fn: (ch: AssayClearinghouse) => Promise<T> | T,
  maxRetries = 3,
): Promise<{ result: T; ch: AssayClearinghouse }> {
  return withLiveTxMutation({
    action: "mutation",
    isLive: false,
    mutate: fn,
    maxRetries,
  });
}

/** Execute a state mutation paired with single-use txHash claiming, releasing the txHash lock automatically if CAS/KV persistence fails. */
export async function withLiveTxMutation<T>(params: {
  action: string;
  txHash?: `0x${string}`;
  isLive: boolean;
  mutate: (ch: AssayClearinghouse) => Promise<T> | T;
  maxRetries?: number;
}): Promise<{ result: T; ch: AssayClearinghouse }> {
  const maxRetries = params.maxRetries ?? 3;
  let attempt = 0;
  while (true) {
    const { ch, version } = await loadClearinghouseWithVersion();
    const result = await params.mutate(ch);
    let claimedHere = false;
    if (params.isLive && params.txHash) {
      const claimed = await consumeArenaTxHash(params.action, params.txHash);
      if (!claimed) {
        throw new RequestConflictError("Transaction hash has already been processed");
      }
      claimedHere = true;
    }
    try {
      await persistClearinghouseCas(ch, version);
      return { result, ch };
    } catch (err) {
      if (claimedHere && params.txHash) {
        await releaseArenaTxHash(params.action, params.txHash);
      }
      if (err instanceof StateConflictError && attempt < maxRetries - 1) {
        attempt += 1;
        continue;
      }
      throw err;
    }
  }
}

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

/** Read-only check whether an Arena txHash has already been processed for `action`. */
export async function isArenaTxHashConsumed(
  action: string,
  txHash: string,
): Promise<boolean> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    return false;
  }
  const normalized = `${action}:${txHash.toLowerCase()}`;
  const kv = kvConfig();
  if (kv) {
    const res = await kvCommand(["GET", `assay:tx:${normalized}`]);
    return res !== null && res !== undefined;
  }
  return getMemTxSet().has(normalized);
}

/** Release a claimed txHash marker when CAS/KV persistence fails after state validation. */
export async function releaseArenaTxHash(
  action: string,
  txHash: string,
): Promise<void> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return;
  const normalized = `${action}:${txHash.toLowerCase()}`;
  const kv = kvConfig();
  if (kv) {
    await kvCommand(["DEL", `assay:tx:${normalized}`]).catch(() => undefined);
    return;
  }
  getMemTxSet().delete(normalized);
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
