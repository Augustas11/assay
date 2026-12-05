import { readLiveArenaRoundFromChain } from "@assay/bloxchain-guard";
import { NextResponse } from "next/server";
import { loadClearinghouse, serializeJsonSafe } from "../../../lib/runtime";

function validArenaAddress(): `0x${string}` | null {
  const raw = process.env.NEXT_PUBLIC_ASSAY_ARENA_ADDRESS?.trim();
  if (!raw || !/^0x[0-9a-fA-F]{40}$/.test(raw)) return null;
  if (raw === "0x0000000000000000000000000000000000000000") return null;
  return raw as `0x${string}`;
}

export async function GET() {
  const ch = await loadClearinghouse();
  const arenaAddress = validArenaAddress();
  if (arenaAddress && ch.liveArenaMode) {
    try {
      const rpcUrl = process.env.BASE_RPC_URL?.trim() || "https://mainnet.base.org";
      const summary = await readLiveArenaRoundFromChain({ rpcUrl, arenaAddress });
      if (summary) {
        ch.syncLiveRoundFromChain(summary);
      }
    } catch {
      // Keep cached KV snapshot available when public RPC is transiently unavailable
    }
  }
  return NextResponse.json(serializeJsonSafe(ch.getState()));
}
