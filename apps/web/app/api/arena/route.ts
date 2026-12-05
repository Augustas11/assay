import {
  computeArenaTargetCommitment,
  verifyArenaBondReceipt,
} from "@assay/bloxchain-guard";
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  loadClearinghouse,
  persistClearinghouse,
  serializeJsonSafe,
} from "../../../lib/runtime";

interface ArenaRequestBody {
  action?:
    | "prepare-open"
    | "open"
    | "bond"
    | "submit"
    | "prepare-settle"
    | "settle"
    | "claim"
    | "reset";
  roundId?: number;
  auditorEns?: string;
  auditorAddress?: string;
  verifierTool?: string;
  verdict?: "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP";
  groundTruthVerdict?: "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP";
  useAssayCli?: boolean;
  txHash?: string;
  targetEns?: string;
  endpointUrl?: string;
  claimedModelId?: string;
  bondEth?: string;
  bountyEth?: string;
  saltHex?: string;
}

function getArenaAddress(): `0x${string}` | null {
  const raw = process.env.NEXT_PUBLIC_ASSAY_ARENA_ADDRESS?.trim();
  if (!raw || !/^0x[0-9a-fA-F]{40}$/.test(raw)) return null;
  if (raw === "0x0000000000000000000000000000000000000000") return null;
  return raw as `0x${string}`;
}

function isBlockedPrivateIpv4(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  if (octets.some((n) => n < 0 || n > 255)) return true;
  const [a, b] = octets;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function validatePublicHttps(rawUrl: string): URL {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== "https:") {
    throw new Error("Target endpoint URL must use https://");
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".ts.net") ||
    host === "::1" ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    isBlockedPrivateIpv4(host)
  ) {
    throw new Error("Private or local network hostnames cannot be used in public rounds");
  }
  return parsed;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as ArenaRequestBody;
    const ch = await loadClearinghouse();
    const arenaAddress = getArenaAddress();
    const rpcUrl = process.env.BASE_RPC_URL?.trim() || "https://mainnet.base.org";

    if (body.action === "prepare-open") {
      const targetEns = body.targetEns?.trim();
      const rawUrl = body.endpointUrl?.trim();
      if (!targetEns || !rawUrl) {
        return NextResponse.json(
          { error: "targetEns and endpointUrl are required" },
          { status: 400 },
        );
      }
      const validated = validatePublicHttps(rawUrl);
      const saltHex = `0x${crypto.randomBytes(32).toString("hex")}` as `0x${string}`;
      const targetCommitment = computeArenaTargetCommitment(
        targetEns,
        validated.toString(),
        saltHex,
      );
      return NextResponse.json(
        serializeJsonSafe({
          saltHex,
          targetCommitment,
          endpointUrl: validated.toString(),
        }),
      );
    }

    if (body.action === "open") {
      const roundId = Number(body.roundId ?? (ch.getState().arenaRound.roundId + (ch.getState().arenaRound.status === "SETTLED" ? 1 : 0)));
      const targetEns = body.targetEns?.trim() ?? "";
      const endpointUrl = body.endpointUrl?.trim() ?? "";
      const claimedModelId = body.claimedModelId?.trim() ?? "";
      const saltHex = body.saltHex?.trim() as `0x${string}` | undefined;
      if (!targetEns || !endpointUrl || !claimedModelId || !saltHex || !/^0x[0-9a-fA-F]{64}$/.test(saltHex)) {
        return NextResponse.json(
          { error: "roundId, targetEns, endpointUrl, claimedModelId, and 32-byte saltHex are required" },
          { status: 400 },
        );
      }
      const targetCommitment = computeArenaTargetCommitment(
        targetEns,
        endpointUrl,
        saltHex,
      );
      const arenaRound = ch.openLiveRound({
        roundId: Math.max(1, roundId),
        targetEns,
        endpointUrl,
        saltHex,
        targetCommitment,
        claimedModelId,
        bondEth: body.bondEth?.trim() || "0.005",
        bountyEth: body.bountyEth?.trim() || "0.01",
        openTxHash: body.txHash?.trim() || undefined,
      });
      await persistClearinghouse(ch);
      return NextResponse.json(
        serializeJsonSafe({ result: { arenaRound }, state: ch.getState() }),
      );
    }

    if (body.action === "bond") {
      const txHash = body.txHash?.trim();
      if (arenaAddress && ch.liveArenaMode) {
        if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
          return NextResponse.json(
            { error: "Valid on-chain BondPosted transaction hash required in live mode" },
            { status: 400 },
          );
        }
        const activeRoundId = BigInt(ch.getState().arenaRound.roundId);
        const expectedAuditor =
          body.auditorAddress && /^0x[0-9a-fA-F]{40}$/.test(body.auditorAddress)
            ? (body.auditorAddress as `0x${string}`)
            : undefined;
        const verified = await verifyArenaBondReceipt({
          rpcUrl,
          arenaAddress,
          txHash: txHash as `0x${string}`,
          roundId: activeRoundId,
          expectedAuditor,
        });
        if (!verified.verified) {
          return NextResponse.json(
            { error: verified.reason ?? "Bond transaction could not be verified on-chain" },
            { status: 400 },
          );
        }
      }
      const result = await ch.postArenaBond(
        body.auditorEns,
        body.verifierTool,
        txHash,
      );
      await persistClearinghouse(ch);
      return NextResponse.json(
        serializeJsonSafe({ result, state: ch.getState() }),
      );
    }

    if (body.action === "submit") {
      const result = await ch.submitArenaVerdict({
        auditorEns: body.auditorEns,
        verifierTool: body.verifierTool,
        verdict: body.verdict,
        useAssayCli: body.useAssayCli,
        txHash: body.txHash,
      });
      await persistClearinghouse(ch);
      return NextResponse.json(
        serializeJsonSafe({ result, state: ch.getState() }),
      );
    }

    if (body.action === "prepare-settle") {
      const roundId = Number(body.roundId ?? ch.getState().arenaRound.roundId);
      const preimage = ch.getSealedRoundPreimage(roundId);
      if (!preimage) {
        return NextResponse.json(
          { error: `No sealed preimage stored for Round #${roundId}` },
          { status: 404 },
        );
      }
      return NextResponse.json(
        serializeJsonSafe({
          roundId: preimage.roundId,
          revealedTargetEns: preimage.targetEns,
          revealedEndpoint: preimage.endpointUrl,
          revealSalt: preimage.saltHex,
        }),
      );
    }

    if (body.action === "settle") {
      const groundTruth = body.groundTruthVerdict ?? body.verdict;
      if (!groundTruth) {
        return NextResponse.json(
          { error: "groundTruthVerdict is required to settle round" },
          { status: 400 },
        );
      }
      const result = await ch.settleLiveArenaRound({
        roundId: body.roundId,
        groundTruthVerdict: groundTruth,
        txHash: body.txHash,
      });
      await persistClearinghouse(ch);
      return NextResponse.json(
        serializeJsonSafe({ result, state: ch.getState() }),
      );
    }

    if (body.action === "claim") {
      if (!body.txHash?.trim()) {
        return NextResponse.json(
          { error: "txHash is required to record claimRewards" },
          { status: 400 },
        );
      }
      const arenaRound = ch.recordClaimTx(body.txHash);
      await persistClearinghouse(ch);
      return NextResponse.json(
        serializeJsonSafe({ result: { arenaRound }, state: ch.getState() }),
      );
    }

    if (body.action === "reset") {
      if (ch.liveArenaMode) {
        return NextResponse.json(
          { error: "Cannot reset live mainnet rounds; open a new round instead" },
          { status: 400 },
        );
      }
      const result = ch.resetArenaRound();
      await persistClearinghouse(ch);
      return NextResponse.json(
        serializeJsonSafe({ result, state: ch.getState() }),
      );
    }

    return NextResponse.json(
      {
        error:
          "Valid action required: prepare-open | open | bond | submit | prepare-settle | settle | claim | reset",
      },
      { status: 400 },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Arena action failed" },
      { status: 400 },
    );
  }
}
