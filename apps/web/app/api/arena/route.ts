import {
  computeArenaTargetCommitment,
  readLatestArenaRoundId,
  readLiveArenaRoundFromChain,
  verifyArenaBondReceipt,
  verifyArenaClaimReceipt,
  verifyArenaRoundOpenedReceipt,
  verifyArenaSettledReceipt,
  verifyArenaVerdictReceipt,
} from "@assay/bloxchain-guard";
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  deleteSealedRound,
  getClientIp,
  isArenaTxHashConsumed,
  RequestConflictError,
  resolveRuntimeMode,
  saveSealedRoundAtomic,
  serializeJsonSafe,
  StateConflictError,
  withClearinghouseMutation,
  withLiveTxMutation,
} from "../../../lib/runtime";
import { assertPublicHttpsUrl, checkRateLimit } from "../../../lib/ssrf";

class ClientInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClientInputError";
  }
}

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
  roundCategory?: "WEIGHT_PURITY" | "ZDR_RESELLER";
  claimedZdrPolicy?: string;
  bondEth?: string;
  bountyEth?: string;
  saltHex?: string;
}

const CODE_TO_VERDICT = {
  1: "CONSISTENT",
  2: "QUANT_DRIFT",
  3: "MODEL_SWAP",
} as const;

function assertTxHash(raw?: string): `0x${string}` {
  const tx = raw?.trim();
  if (!tx || !/^0x[0-9a-fA-F]{64}$/.test(tx)) {
    throw new ClientInputError("Valid 32-byte on-chain transaction hash required");
  }
  return tx as `0x${string}`;
}

export async function POST(req: Request) {
  const allowed = await checkRateLimit(`arena:${getClientIp(req)}`, 30, 60);
  if (!allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded; please retry shortly" },
      { status: 429 },
    );
  }

  let body: ArenaRequestBody;
  try {
    body = (await req.json()) as ArenaRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    const mode = resolveRuntimeMode();
    const arenaAddress = mode.arenaAddress;
    const isLive = mode.mode === "live" && arenaAddress !== null;
    const { rpcUrl, chainId: expectedChainId, minConfirmations } = mode;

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

      let roundId = Number(body.roundId ?? 0);
      let openTxHash = body.txHash?.trim() as `0x${string}` | undefined;

      if (isLive && arenaAddress) {
        const verifiedTx = assertTxHash(body.txHash);
        openTxHash = verifiedTx;
        if (await isArenaTxHashConsumed("open", verifiedTx)) {
          return NextResponse.json(
            { error: "Transaction hash has already been processed" },
            { status: 409 },
          );
        }
        const opened = await verifyArenaRoundOpenedReceipt({
          rpcUrl,
          arenaAddress,
          txHash: verifiedTx,
          requireGovernanceSender: true,
          expectedChainId,
          minConfirmations,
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
        roundId = Number(opened.roundId);
      }

      if (roundId < 1) {
        const { loadClearinghouse } = await import("../../../lib/runtime");
        const snapCh = await loadClearinghouse();
        const curRound = snapCh.getState().arenaRound;
        roundId = curRound.roundId + (curRound.status === "SETTLED" ? 1 : 0);
      }

      const roundCategory: "WEIGHT_PURITY" | "ZDR_RESELLER" =
        body.roundCategory === "ZDR_RESELLER" ? "ZDR_RESELLER" : "WEIGHT_PURITY";
      const claimedZdrPolicy = body.claimedZdrPolicy?.trim();

      const preimage = {
        roundId: Math.max(1, roundId),
        targetEns,
        endpointUrl: validatedUrl.toString(),
        saltHex,
        targetCommitment,
        claimedModelId,
        roundCategory,
        ...(claimedZdrPolicy ? { claimedZdrPolicy } : {}),
        bondEth: body.bondEth?.trim() || "0.001",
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

      try {
        const { result: arenaRound, ch } = await withLiveTxMutation({
          action: "open",
          txHash: openTxHash,
          isLive,
          mutate: (targetCh) => targetCh.openLiveRound(preimage),
        });
        return NextResponse.json(
          serializeJsonSafe({ result: { arenaRound }, state: ch.getState() }),
        );
      } catch (openErr) {
        await deleteSealedRound(preimage.roundId).catch(() => undefined);
        throw openErr;
      }
    }

    if (body.action === "bond") {
      let txHash = body.txHash?.trim() as `0x${string}` | undefined;
      let canonicalAuditor = body.auditorEns;
      let activeRoundId: bigint | undefined;
      if (isLive && arenaAddress) {
        const verifiedTx = assertTxHash(body.txHash);
        txHash = verifiedTx;
        if (await isArenaTxHashConsumed("bond", verifiedTx)) {
          return NextResponse.json(
            { error: "Transaction hash has already been processed" },
            { status: 409 },
          );
        }
        activeRoundId = await readLatestArenaRoundId(
          rpcUrl,
          arenaAddress,
          expectedChainId,
        );
        const verified = await verifyArenaBondReceipt({
          rpcUrl,
          arenaAddress,
          txHash: verifiedTx,
          roundId: activeRoundId,
          expectedChainId,
          minConfirmations,
        });
        if (!verified.verified || !verified.auditor) {
          return NextResponse.json(
            { error: verified.reason ?? "Bond transaction could not be verified on-chain" },
            { status: 400 },
          );
        }
        canonicalAuditor = verified.auditor.toLowerCase();
      }
      const { result, ch } = await withLiveTxMutation({
        action: "bond",
        txHash,
        isLive,
        mutate: async (targetCh) => {
          if (isLive && arenaAddress && activeRoundId !== undefined) {
            const targetId = Number(activeRoundId);
            if (targetCh.getState().arenaRound.roundId !== targetId) {
              const summary = await readLiveArenaRoundFromChain({
                rpcUrl,
                arenaAddress,
                expectedChainId,
              });
              if (summary) targetCh.syncLiveRoundFromChain(summary);
              if (targetCh.getState().arenaRound.roundId !== targetId) {
                throw new RequestConflictError(
                  `Active round #${targetId} is not synced yet; retry once opened`,
                );
              }
            }
          }
          try {
            return await targetCh.postArenaBond(canonicalAuditor, body.verifierTool, txHash);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (/already|settled/i.test(msg)) throw new RequestConflictError(msg);
            throw err;
          }
        },
      });
      return NextResponse.json(
        serializeJsonSafe({ result, state: ch.getState() }),
      );
    }

    if (body.action === "submit") {
      let auditorEns = body.auditorEns;
      let verifierTool = body.verifierTool;
      let verdict = body.verdict;
      let txHash = body.txHash?.trim() as `0x${string}` | undefined;
      let activeRoundId: bigint | undefined;

      if (isLive && arenaAddress) {
        const verifiedTx = assertTxHash(body.txHash);
        txHash = verifiedTx;
        if (await isArenaTxHashConsumed("submit", verifiedTx)) {
          return NextResponse.json(
            { error: "Transaction hash has already been processed" },
            { status: 409 },
          );
        }
        activeRoundId = await readLatestArenaRoundId(
          rpcUrl,
          arenaAddress,
          expectedChainId,
        );
        const verified = await verifyArenaVerdictReceipt({
          rpcUrl,
          arenaAddress,
          txHash: verifiedTx,
          roundId: activeRoundId,
          expectedChainId,
          minConfirmations,
        });
        if (!verified.verified || !verified.auditor || !verified.verdict) {
          return NextResponse.json(
            { error: verified.reason ?? "VerdictSubmitted transaction could not be verified" },
            { status: 400 },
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

      const { result, ch } = await withLiveTxMutation({
        action: "submit",
        txHash,
        isLive,
        mutate: async (targetCh) => {
          if (isLive && arenaAddress && activeRoundId !== undefined) {
            const targetId = Number(activeRoundId);
            if (targetCh.getState().arenaRound.roundId !== targetId) {
              const summary = await readLiveArenaRoundFromChain({
                rpcUrl,
                arenaAddress,
                expectedChainId,
              });
              if (summary) targetCh.syncLiveRoundFromChain(summary);
              if (targetCh.getState().arenaRound.roundId !== targetId) {
                throw new RequestConflictError(
                  `Active round #${targetId} mismatch; wait for round sync`,
                );
              }
            }
          }
          try {
            return await targetCh.submitArenaVerdict({
              auditorEns,
              verifierTool,
              verdict,
              useAssayCli: isLive ? false : body.useAssayCli,
              txHash,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (/must bond|already settled/i.test(msg)) {
              throw new RequestConflictError(msg);
            }
            throw err;
          }
        },
      });
      return NextResponse.json(
        serializeJsonSafe({ result, state: ch.getState() }),
      );
    }

    if (body.action === "settle") {
      let groundTruth = body.groundTruthVerdict ?? body.verdict;
      let roundId = body.roundId;
      let txHash = body.txHash?.trim() as `0x${string}` | undefined;

      if (isLive && arenaAddress) {
        const verifiedTx = assertTxHash(body.txHash);
        txHash = verifiedTx;
        if (await isArenaTxHashConsumed("settle", verifiedTx)) {
          return NextResponse.json(
            { error: "Transaction hash has already been processed" },
            { status: 409 },
          );
        }
        const activeRoundId = BigInt(
          body.roundId ?? (await readLatestArenaRoundId(rpcUrl, arenaAddress, expectedChainId)),
        );
        const verified = await verifyArenaSettledReceipt({
          rpcUrl,
          arenaAddress,
          txHash: verifiedTx,
          roundId: activeRoundId,
          expectedChainId,
          minConfirmations,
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
        groundTruth = mapped;
        roundId = Number(activeRoundId);
      }

      if (!groundTruth) {
        return NextResponse.json(
          { error: "groundTruthVerdict is required to settle round" },
          { status: 400 },
        );
      }
      const { result, ch } = await withLiveTxMutation({
        action: "settle",
        txHash,
        isLive,
        mutate: (targetCh) =>
          targetCh.settleLiveArenaRound({
            roundId,
            groundTruthVerdict: groundTruth!,
            txHash,
          }),
      });
      return NextResponse.json(
        serializeJsonSafe({ result, state: ch.getState() }),
      );
    }

    if (body.action === "claim") {
      const txHash = assertTxHash(body.txHash);
      if (isLive && arenaAddress) {
        if (await isArenaTxHashConsumed("claim", txHash)) {
          return NextResponse.json(
            { error: "Transaction hash has already been processed" },
            { status: 409 },
          );
        }
        const verified = await verifyArenaClaimReceipt({
          rpcUrl,
          arenaAddress,
          txHash,
          expectedChainId,
          minConfirmations,
        });
        if (!verified.verified) {
          return NextResponse.json(
            { error: verified.reason ?? "RewardsClaimed transaction could not be verified" },
            { status: 400 },
          );
        }
      }
      const { result: arenaRound, ch } = await withLiveTxMutation({
        action: "claim",
        txHash,
        isLive,
        mutate: (targetCh) => targetCh.recordClaimTx(txHash),
      });
      return NextResponse.json(
        serializeJsonSafe({ result: { arenaRound }, state: ch.getState() }),
      );
    }

    if (body.action === "reset") {
      if (isLive) {
        return NextResponse.json(
          { error: "Cannot reset live mainnet rounds; open a new round instead" },
          { status: 400 },
        );
      }
      const { result, ch } = await withClearinghouseMutation((targetCh) => {
        if (targetCh.liveArenaMode) {
          throw new ClientInputError("Cannot reset live mainnet rounds; open a new round instead");
        }
        return targetCh.resetArenaRound();
      });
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
    if (err instanceof ClientInputError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    if (err instanceof RequestConflictError || err instanceof StateConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    console.error("[/api/arena]", err);
    return NextResponse.json(
      { error: "Arena request failed" },
      { status: 500 },
    );
  }
}
