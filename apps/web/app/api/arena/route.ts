import {
  computeArenaTargetCommitment,
  readLatestArenaRoundId,
  verifyArenaBondReceipt,
  verifyArenaClaimReceipt,
  verifyArenaRoundOpenedReceipt,
  verifyArenaSettledReceipt,
  verifyArenaVerdictReceipt,
} from "@assay/bloxchain-guard";
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  consumeArenaTxHash,
  loadClearinghouse,
  persistClearinghouse,
  saveSealedRoundAtomic,
  serializeJsonSafe,
} from "../../../lib/runtime";
import { assertPublicHttpsUrl } from "../../../lib/ssrf";

interface ArenaRequestBody {
  action?: "prepare-open" | "open" | "bond" | "submit" | "settle" | "claim" | "reset";
  roundId?: number;
  auditorEns?: string;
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

const CODE_TO_VERDICT = {
  1: "CONSISTENT",
  2: "QUANT_DRIFT",
  3: "MODEL_SWAP",
} as const;

function getArenaAddress(): `0x${string}` | null {
  const raw = process.env.NEXT_PUBLIC_ASSAY_ARENA_ADDRESS?.trim();
  if (!raw || !/^0x[0-9a-fA-F]{40}$/.test(raw)) return null;
  if (raw === "0x0000000000000000000000000000000000000000") return null;
  return raw as `0x${string}`;
}

function assertTxHash(raw?: string): `0x${string}` {
  const tx = raw?.trim();
  if (!tx || !/^0x[0-9a-fA-F]{64}$/.test(tx)) {
    throw new Error("Valid 32-byte on-chain transaction hash required");
  }
  return tx as `0x${string}`;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as ArenaRequestBody;
    const ch = await loadClearinghouse();
    const arenaAddress = getArenaAddress();
    const isLive = Boolean(arenaAddress && ch.liveArenaMode);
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
      let validated: URL;
      try {
        validated = await assertPublicHttpsUrl(rawUrl);
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : "Invalid target endpoint URL" },
          { status: 400 },
        );
      }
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
      const targetEns = body.targetEns?.trim() ?? "";
      const rawUrl = body.endpointUrl?.trim() ?? "";
      const claimedModelId = body.claimedModelId?.trim() ?? "";
      const saltHex = body.saltHex?.trim() as `0x${string}` | undefined;
      if (!targetEns || !rawUrl || !claimedModelId || !saltHex || !/^0x[0-9a-fA-F]{64}$/.test(saltHex)) {
        return NextResponse.json(
          { error: "targetEns, endpointUrl, claimedModelId, and 32-byte saltHex are required" },
          { status: 400 },
        );
      }
      let validatedUrl: URL;
      try {
        validatedUrl = await assertPublicHttpsUrl(rawUrl);
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : "Invalid target endpoint URL" },
          { status: 400 },
        );
      }
      const targetCommitment = computeArenaTargetCommitment(
        targetEns,
        validatedUrl.toString(),
        saltHex,
      );

      let roundId = Number(
        body.roundId ??
          ch.getState().arenaRound.roundId +
            (ch.getState().arenaRound.status === "SETTLED" ? 1 : 0),
      );
      let openTxHash = body.txHash?.trim() || undefined;

      if (isLive && arenaAddress) {
        const txHash = assertTxHash(body.txHash);
        openTxHash = txHash;
        const opened = await verifyArenaRoundOpenedReceipt({
          rpcUrl,
          arenaAddress,
          txHash,
          requireGovernanceSender: true,
        });
        if (!opened.verified || !opened.roundId) {
          return NextResponse.json(
            { error: opened.reason ?? "RoundOpened transaction could not be verified on-chain" },
            { status: 400 },
          );
        }
        if (opened.targetCommitment?.toLowerCase() !== targetCommitment.toLowerCase()) {
          return NextResponse.json(
            { error: "Sealed commitment does not match on-chain RoundOpened event" },
            { status: 400 },
          );
        }
        if (!(await consumeArenaTxHash("open", txHash))) {
          return NextResponse.json(
            { error: "Transaction hash has already been processed" },
            { status: 409 },
          );
        }
        roundId = Number(opened.roundId);
      }

      const preimage = {
        roundId: Math.max(1, roundId),
        targetEns,
        endpointUrl: validatedUrl.toString(),
        saltHex,
        targetCommitment,
        claimedModelId,
        bondEth: body.bondEth?.trim() || "0.005",
        bountyEth: body.bountyEth?.trim() || "0.01",
        openTxHash,
      };
      const stored = await saveSealedRoundAtomic(preimage);
      if (!stored) {
        return NextResponse.json(
          { error: `Sealed preimage for Round #${preimage.roundId} already exists` },
          { status: 409 },
        );
      }

      const arenaRound = ch.openLiveRound(preimage);
      await persistClearinghouse(ch);
      return NextResponse.json(
        serializeJsonSafe({ result: { arenaRound }, state: ch.getState() }),
      );
    }

    if (body.action === "bond") {
      let txHash = body.txHash?.trim() || undefined;
      let canonicalAuditor = body.auditorEns;
      if (isLive && arenaAddress) {
        const verifiedTx = assertTxHash(body.txHash);
        txHash = verifiedTx;
        const activeRoundId = await readLatestArenaRoundId(rpcUrl, arenaAddress);
        const verified = await verifyArenaBondReceipt({
          rpcUrl,
          arenaAddress,
          txHash: verifiedTx,
          roundId: activeRoundId,
        });
        if (!verified.verified || !verified.auditor) {
          return NextResponse.json(
            { error: verified.reason ?? "Bond transaction could not be verified on-chain" },
            { status: 400 },
          );
        }
        if (!(await consumeArenaTxHash("bond", verifiedTx))) {
          return NextResponse.json(
            { error: "Transaction hash has already been processed" },
            { status: 409 },
          );
        }
        canonicalAuditor = verified.auditor.toLowerCase();
      }
      const result = await ch.postArenaBond(
        canonicalAuditor,
        body.verifierTool,
        txHash,
      );
      await persistClearinghouse(ch);
      return NextResponse.json(
        serializeJsonSafe({ result, state: ch.getState() }),
      );
    }

    if (body.action === "submit") {
      let auditorEns = body.auditorEns;
      let verifierTool = body.verifierTool;
      let verdict = body.verdict;
      let txHash = body.txHash?.trim() || undefined;

      if (isLive && arenaAddress) {
        const verifiedTx = assertTxHash(body.txHash);
        txHash = verifiedTx;
        const activeRoundId = await readLatestArenaRoundId(rpcUrl, arenaAddress);
        const verified = await verifyArenaVerdictReceipt({
          rpcUrl,
          arenaAddress,
          txHash: verifiedTx,
          roundId: activeRoundId,
        });
        if (!verified.verified || !verified.auditor || !verified.verdict) {
          return NextResponse.json(
            { error: verified.reason ?? "VerdictSubmitted transaction could not be verified" },
            { status: 400 },
          );
        }
        if (!(await consumeArenaTxHash("submit", verifiedTx))) {
          return NextResponse.json(
            { error: "Transaction hash has already been processed" },
            { status: 409 },
          );
        }
        const mapped = CODE_TO_VERDICT[verified.verdict as 1 | 2 | 3];
        if (!mapped) {
          return NextResponse.json({ error: "Invalid on-chain verdict code" }, { status: 400 });
        }
        auditorEns = verified.auditor.toLowerCase();
        verifierTool = verified.toolTag || verifierTool;
        verdict = mapped;
      }

      const result = await ch.submitArenaVerdict({
        auditorEns,
        verifierTool,
        verdict,
        useAssayCli: isLive ? false : body.useAssayCli,
        txHash,
      });
      await persistClearinghouse(ch);
      return NextResponse.json(
        serializeJsonSafe({ result, state: ch.getState() }),
      );
    }

    if (body.action === "settle") {
      let groundTruth = body.groundTruthVerdict ?? body.verdict;
      let roundId = body.roundId;
      let txHash = body.txHash?.trim() || undefined;

      if (isLive && arenaAddress) {
        const verifiedTx = assertTxHash(body.txHash);
        txHash = verifiedTx;
        const activeRoundId = BigInt(body.roundId ?? ch.getState().arenaRound.roundId);
        const verified = await verifyArenaSettledReceipt({
          rpcUrl,
          arenaAddress,
          txHash: verifiedTx,
          roundId: activeRoundId,
        });
        if (!verified.verified || !verified.groundTruthVerdict) {
          return NextResponse.json(
            { error: verified.reason ?? "RoundSettled transaction could not be verified" },
            { status: 400 },
          );
        }
        const mapped = CODE_TO_VERDICT[verified.groundTruthVerdict as 1 | 2 | 3];
        if (!mapped) {
          return NextResponse.json({ error: "Invalid on-chain settlement verdict" }, { status: 400 });
        }
        if (!(await consumeArenaTxHash("settle", verifiedTx))) {
          return NextResponse.json(
            { error: "Transaction hash has already been processed" },
            { status: 409 },
          );
        }
        groundTruth = mapped;
        roundId = Number(activeRoundId);
      }

      if (!groundTruth) {
        return NextResponse.json(
          { error: "groundTruthVerdict is required to settle round" },
          { status: 400 },
        );
      }
      const result = await ch.settleLiveArenaRound({
        roundId,
        groundTruthVerdict: groundTruth,
        txHash,
      });
      await persistClearinghouse(ch);
      return NextResponse.json(
        serializeJsonSafe({ result, state: ch.getState() }),
      );
    }

    if (body.action === "claim") {
      const txHash = assertTxHash(body.txHash);
      if (isLive && arenaAddress) {
        const verified = await verifyArenaClaimReceipt({
          rpcUrl,
          arenaAddress,
          txHash,
        });
        if (!verified.verified) {
          return NextResponse.json(
            { error: verified.reason ?? "RewardsClaimed transaction could not be verified" },
            { status: 400 },
          );
        }
        if (!(await consumeArenaTxHash("claim", txHash))) {
          return NextResponse.json(
            { error: "Transaction hash has already been processed" },
            { status: 409 },
          );
        }
      }
      const arenaRound = ch.recordClaimTx(txHash);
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
          "Valid action required: prepare-open | open | bond | submit | settle | claim | reset",
      },
      { status: 400 },
    );
  } catch (err) {
    console.error("[/api/arena]", err);
    return NextResponse.json(
      { error: "Arena request failed" },
      { status: 500 },
    );
  }
}
