import { isBlockedHostname, isPrivateOrReservedIp } from "@assay/core";
import dns from "node:dns/promises";

const rlMemKey = "__assay_rl_mem__" as const;

function kvConfig(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL?.trim().replace(/\/+$/, "");
  const token = process.env.KV_REST_API_TOKEN?.trim();
  if (!url || !token) return null;
  return { url, token };
}

function getMemRateLimitMap(): Map<string, { count: number; resetAt: number }> {
  const g = globalThis as unknown as Record<
    string,
    Map<string, { count: number; resetAt: number }> | undefined
  >;
  if (!g[rlMemKey]) g[rlMemKey] = new Map();
  return g[rlMemKey]!;
}

/**
 * Validate that a caller-supplied URL is strict `https://` with no embedded credentials,
 * is not a private/local hostname or literal IP, and resolves via DNS strictly to public IPs.
 */
export async function assertPublicHttpsUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid endpoint URL");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Only public https:// endpoints are allowed");
  }

  if (parsed.username || parsed.password) {
    throw new Error("Embedded URL credentials are not allowed");
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isBlockedHostname(host)) {
    throw new Error(
      "Private, loopback, link-local, or internal hosts are blocked; use the local CLI for LAN hosts",
    );
  }

  // Resolve hostname via OS DNS and reject if empty or any returned IP is private/reserved
  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(host.replace(/\.+$/, ""), { all: true });
  } catch {
    throw new Error("Endpoint hostname could not be resolved");
  }

  if (!records || records.length === 0) {
    throw new Error("Endpoint hostname returned no DNS addresses");
  }

  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error("Endpoint resolves to a private or reserved IP address");
    }
  }

  return parsed;
}

/** Simple sliding/fixed window rate limiter backed by Upstash KV when available or in-memory fallback. */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowSec: number,
): Promise<boolean> {
  const kv = kvConfig();
  if (kv) {
    try {
      const bucketKey = `assay:rl:${key}:${Math.floor(Date.now() / (windowSec * 1000))}`;
      const incrRes = await fetch(kv.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${kv.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(["INCR", bucketKey]),
        cache: "no-store",
      });
      if (incrRes.ok) {
        const body = (await incrRes.json()) as { result?: number };
        const count = Number(body.result ?? 0);
        if (count === 1) {
          void fetch(kv.url, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${kv.token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(["EXPIRE", bucketKey, windowSec * 2]),
            cache: "no-store",
          });
        }
        return count <= limit;
      }
    } catch {
      // Fallback cleanly to in-memory limiter if KV rate-limit check errs transiently
    }
  }

  const now = Date.now();
  const map = getMemRateLimitMap();
  const entry = map.get(key);
  if (!entry || entry.resetAt <= now) {
    map.set(key, { count: 1, resetAt: now + windowSec * 1000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}
