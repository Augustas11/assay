import {
  readAllLiveArenaRoundsFromChain,
  readLiveArenaRoundFromChain,
  type OnChainArenaRoundWithSubmissions,
} from "@assay/bloxchain-guard";
import { NextResponse } from "next/server";
import {
  getClientIp,
  loadClearinghouse,
  resolveRuntimeMode,
  serializeJsonSafe,
} from "../../../lib/runtime";
import { checkRateLimit } from "../../../lib/ssrf";

const LIVE_ROUNDS_CACHE_KEY = "__assay_live_rounds_cache__" as const;
const LIVE_ROUNDS_CACHE_TTL_MS = 15_000;

interface HcsProofLookupEntry {
  txHash?: string;
  hcsSequence: number;
  hcsMirrorUrl: string;
  isVerdict?: boolean;
}

interface LiveRoundsCacheEntry {
  key: string;
  fetchedAt: number;
  rounds: OnChainArenaRoundWithSubmissions[];
  hcsTxLookup: Record<string, HcsProofLookupEntry>;
}

function getLiveRoundsCache(): Map<string, LiveRoundsCacheEntry> {
  const g = globalThis as unknown as Record<
    string,
    Map<string, LiveRoundsCacheEntry> | undefined
  >;
  if (!g[LIVE_ROUNDS_CACHE_KEY]) {
    g[LIVE_ROUNDS_CACHE_KEY] = new Map();
  }
  return g[LIVE_ROUNDS_CACHE_KEY]!;
}

async function fetchHcsProofLookup(params: {
  hederaNetwork: "hedera:mainnet" | "hedera:testnet";
  topicId: string;
}): Promise<{
  hcsTxLookup: Record<string, HcsProofLookupEntry>;
  discoveredAuditors: string[];
}> {
  const hcsTxLookup: Record<string, HcsProofLookupEntry> = {};
  const discoveredAuditors: string[] = [];
  if (!params.topicId || !/^\d+\.\d+\.\d+$/.test(params.topicId)) {
    return { hcsTxLookup, discoveredAuditors };
  }
  const mirrorBase =
    params.hederaNetwork === "hedera:mainnet"
      ? "https://mainnet-public.mirrornode.hedera.com"
      : "https://testnet.mirrornode.hedera.com";
  const url = `${mirrorBase}/api/v1/topics/${params.topicId}/messages?limit=50&order=desc`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) return { hcsTxLookup, discoveredAuditors };
    const body = (await res.json()) as {
      messages?: Array<{ sequence_number?: number; message?: string }>;
    };
    for (const msg of body.messages ?? []) {
      if (!msg.message || typeof msg.sequence_number !== "number") continue;
      let decodedText: string;
      try {
        decodedText = Buffer.from(msg.message, "base64").toString("utf8");
      } catch {
        continue;
      }
      let parsed: {
        roundId?: unknown;
        auditorEns?: unknown;
        verdict?: unknown;
        txHash?: unknown;
      };
      try {
        parsed = JSON.parse(decodedText) as typeof parsed;
      } catch {
        continue;
      }
      const auditor =
        typeof parsed.auditorEns === "string" ? parsed.auditorEns.trim() : "";
      if (/^0x[0-9a-fA-F]{40}$/.test(auditor)) {
        discoveredAuditors.push(auditor);
      }
      const roundId = Number(parsed.roundId);
      if (!Number.isInteger(roundId) || roundId <= 0 || !auditor) continue;
      const key = `${roundId}:${auditor.toLowerCase()}`;
      const isVerdict =
        typeof parsed.verdict === "string" && parsed.verdict.length > 0;
      const existing = hcsTxLookup[key];
      if (existing && existing.isVerdict && !isVerdict) {
        continue;
      }
      hcsTxLookup[key] = {
        ...(typeof parsed.txHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(parsed.txHash)
          ? { txHash: parsed.txHash }
          : {}),
        hcsSequence: msg.sequence_number,
        hcsMirrorUrl: `${mirrorBase}/api/v1/topics/${params.topicId}/messages/${msg.sequence_number}`,
        isVerdict,
      };
    }
  } catch {
    // Graceful fallback to local/KV HCS snapshot when Mirror Node is unreachable
  } finally {
    clearTimeout(timer);
  }
  return { hcsTxLookup, discoveredAuditors };
}

export async function GET(req: Request) {
  const allowed = await checkRateLimit(`state:${getClientIp(req)}`, 60, 60);
  if (!allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded; please retry shortly" },
      { status: 429 },
    );
  }

  const mode = resolveRuntimeMode();
  const ch = await loadClearinghouse();
  if (mode.mode === "live" && mode.arenaAddress) {
    try {
      const preState = ch.getState();
      const cacheKey = `${mode.arenaAddress.toLowerCase()}:${mode.chainId}`;
      const cache = getLiveRoundsCache();
      const cached = cache.get(cacheKey);
      const now = Date.now();

      if (cached && now - cached.fetchedAt < LIVE_ROUNDS_CACHE_TTL_MS) {
        ch.syncAllLiveRoundsFromChain(cached.rounds, cached.hcsTxLookup);
      } else {
        const hcsRes = await fetchHcsProofLookup({
          hederaNetwork: preState.runtimeStatus.hederaNetwork,
          topicId: preState.runtimeStatus.scorecardTopicId,
        });
        const addrRegex = /0x[0-9a-fA-F]{40}/g;
        const hcsAddrs = preState.hcsMessages.flatMap(
          (m) => m.summary.match(addrRegex) ?? [],
        );
        const knownAuditors = [
          ...preState.leaderboard.map((r) => r.auditorEns),
          ...preState.arenaRound.entries.map((e) => e.auditorEns),
          ...hcsAddrs,
          ...hcsRes.discoveredAuditors,
        ];

        const rounds = await readAllLiveArenaRoundsFromChain({
          rpcUrl: mode.rpcUrl,
          arenaAddress: mode.arenaAddress,
          expectedChainId: mode.chainId,
          knownAuditors,
          maxRounds: 20,
        });

        if (rounds.length > 0) {
          cache.set(cacheKey, {
            key: cacheKey,
            fetchedAt: now,
            rounds,
            hcsTxLookup: hcsRes.hcsTxLookup,
          });
          ch.syncAllLiveRoundsFromChain(rounds, hcsRes.hcsTxLookup);
        } else {
          const summary = await readLiveArenaRoundFromChain({
            rpcUrl: mode.rpcUrl,
            arenaAddress: mode.arenaAddress,
            expectedChainId: mode.chainId,
          });
          if (summary) {
            ch.syncLiveRoundFromChain(summary);
          }
        }
      }
    } catch {
      // Keep cached KV snapshot available when public RPC is transiently unavailable
    }
  }
  const full = ch.getState();
  const publicState = {
    auditorEns: full.auditorEns,
    simulateMode: full.simulateMode,
    runtimeStatus: full.runtimeStatus,
    providers: full.providers,
    bundles: full.bundles,
    scorecards: full.scorecards,
    viralCards: full.viralCards,
    ensFleet: full.ensFleet,
    escrows: full.escrows,
    bloxchainPolicy: full.bloxchainPolicy,
    hcsMessages: full.hcsMessages,
    pnlSummary: full.pnlSummary,
    arenaRound: full.arenaRound,
    arenaRounds: full.arenaRounds,
    leaderboard: full.leaderboard,
  };
  return NextResponse.json(serializeJsonSafe(publicState));
}
