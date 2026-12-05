import { readLiveArenaRoundFromChain } from "@assay/bloxchain-guard";
import { NextResponse } from "next/server";
import {
  getClientIp,
  loadClearinghouse,
  resolveRuntimeMode,
  serializeJsonSafe,
} from "../../../lib/runtime";
import { checkRateLimit } from "../../../lib/ssrf";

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
      const summary = await readLiveArenaRoundFromChain({
        rpcUrl: mode.rpcUrl,
        arenaAddress: mode.arenaAddress,
        expectedChainId: mode.chainId,
      });
      if (summary) {
        ch.syncLiveRoundFromChain(summary);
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
    leaderboard: full.leaderboard,
  };
  return NextResponse.json(serializeJsonSafe(publicState));
}
