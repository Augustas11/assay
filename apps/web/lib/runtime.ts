import {
  AssayClearinghouse,
  type AssayClearinghouseSnapshot,
} from "@assay/hedera-agent";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const globalKey = "__assay_clearinghouse__" as const;
const hydratedKey = "__assay_clearinghouse_hydrated__" as const;
const KV_STATE_KEY = "assay:state:v1";

function kvConfig(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL?.trim().replace(/\/+$/, "");
  const token = process.env.KV_REST_API_TOKEN?.trim();
  if (!url || !token) return null;
  return { url, token };
}

async function readSnapshotFromKv(): Promise<Partial<AssayClearinghouseSnapshot> | null> {
  const kv = kvConfig();
  if (!kv) return null;
  const res = await fetch(`${kv.url}/get/${encodeURIComponent(KV_STATE_KEY)}`, {
    headers: { Authorization: `Bearer ${kv.token}` },
    cache: "no-store",
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { result?: string | null };
  if (!body.result) return null;
  return JSON.parse(body.result) as Partial<AssayClearinghouseSnapshot>;
}

async function writeSnapshotToKv(serialized: string): Promise<void> {
  const kv = kvConfig();
  if (!kv) return;
  await fetch(`${kv.url}/set/${encodeURIComponent(KV_STATE_KEY)}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${kv.token}`,
      "Content-Type": "application/json",
    },
    body: serialized,
  });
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

/** Load the clearinghouse and hydrate from Vercel KV REST or ASSAY_STATE_FILE on cold start. */
export async function loadClearinghouse(): Promise<AssayClearinghouse> {
  const ch = getClearinghouse();
  const g = globalThis as unknown as Record<string, boolean | undefined>;
  if (g[hydratedKey]) return ch;
  g[hydratedKey] = true;

  try {
    const snap = (await readSnapshotFromKv()) ?? (await readSnapshotFromFile());
    if (snap) {
      ch.hydrateSnapshot(snap);
    }
  } catch {
    // Keep cold-start resilience when KV is empty or unreachable
  }
  return ch;
}

/** Persist mutated clearinghouse state to Vercel KV REST or ASSAY_STATE_FILE when configured. */
export async function persistClearinghouse(ch: AssayClearinghouse): Promise<void> {
  if (!kvConfig() && !process.env.ASSAY_STATE_FILE?.trim()) return;
  const serialized = JSON.stringify(serializeJsonSafe(ch.exportSnapshot()));
  try {
    await Promise.all([writeSnapshotToKv(serialized), writeSnapshotToFile(serialized)]);
  } catch {
    // Non-fatal persistence best effort
  }
}

export function serializeJsonSafe<T>(value: T): unknown {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
  );
}
