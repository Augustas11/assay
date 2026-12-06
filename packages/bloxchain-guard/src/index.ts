import {
  ensNameToNode,
  type SignedScorecardEnvelope,
} from "@assay/core";
import {
  createPublicClient,
  decodeEventLog,
  encodeFunctionData,
  formatEther,
  http,
  isAddress,
  parseAbi,
  verifyMessage,
} from "viem";
import { ASSAY_ARENA_ABI } from "./abi.js";

export {
  ASSAY_ARENA_ABI,
  canonicalizeJson,
  computeArenaTargetCommitment,
  encodeClaimRewardsCalldata,
  encodeOpenRoundCalldata,
  encodePostBondCalldata,
  encodeSettleRoundCalldata,
  encodeSubmitVerdictCalldata,
  parseStrictPositiveEther,
} from "./abi.js";

/**
 * Verified ParticleCS / Bloxchain Protocol v2.0.0 addresses on Sepolia (11155111).
 * Explicitly uses experimental AccountBlox (1-second timelock floor) rather than
 * BasicAccount (86,400-second / 1-day minimum timelock floor) for live hackathon demos.
 */
export const BLOXCHAIN_SEPOLIA_ADDRESSES = {
  AccountBlox: "0x783eb64d7d5de55f6913f9cb42ef5a4c402884c0",
  BasicFactory: "0x6b6e4fb86ab52728d983d1a316ad9d8b48513215",
  BasicAccount: "0x234c0a76399456832a74fb29de3c78d13c22e182",
  EngineBlox: "0xb1fde79830ee7f748022922d07b3f19042ee6526",
  GuardControllerDefinitions: "0x8e8f6c8a11161214fdf04c702981bcd8b78f2fe0",
} as const;

export const ASSAY_ESCROW_GUARD_ABI = parseAbi([
  "function setPayoutRecipient(bytes32 providerEnsNode, address payoutRecipient) external",
  "function depositEscrow(bytes32 providerEnsNode, address payoutRecipient) external payable",
  "function queueBatchSettlement(bytes32 providerEnsNode, uint256 amountWei, uint64 timelockSec) external",
  "function cancelQueuedSettlement(bytes32 providerEnsNode) external",
  "function releaseBatchSettlement((bytes32 providerEnsNode, bytes32 modelIdHash, bytes32 artifactSha256, uint16 top1RateBps, int32 meanLogprobScaled, uint8 verdict, string hcsTopicId, uint64 hcsSeq, bytes32 scorecardSha256, uint64 windowEnd) attestation, bytes signature) external",
  "function freezeAndOpenDispute((bytes32 providerEnsNode, bytes32 modelIdHash, bytes32 artifactSha256, uint16 top1RateBps, int32 meanLogprobScaled, uint8 verdict, string hcsTopicId, uint64 hcsSeq, bytes32 scorecardSha256, uint64 windowEnd) attestation, bytes signature) external",
  "function resolveDisputeRefund(bytes32 providerEnsNode, address refundRecipient) external",
]);

export interface OnChainArenaRoundSummary {
  roundId: number;
  targetCommitment: `0x${string}`;
  claimedModelId: string;
  bondEth: string;
  bountyEth: string;
  commitDeadlineSec: number;
  settled: boolean;
  consensusVerdict: number;
  revealedTargetEns: string;
  bondedCount: number;
}

export interface OnChainAuditorSubmission {
  roundId: number;
  auditor: `0x${string}`;
  bonded: boolean;
  bondDepositedEth: string;
  submitted: boolean;
  verdictCode: number;
  verdict: "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP" | null;
  scorecardSha256: `0x${string}`;
  toolTag: string;
  submittedAtSec: number;
  rewarded: boolean;
  slashed: boolean;
}

export interface OnChainArenaRoundWithSubmissions extends OnChainArenaRoundSummary {
  submissions: OnChainAuditorSubmission[];
}

const RPC_CHAIN_CACHE_TTL_MS = 5 * 60_000;
const verifiedRpcChainCache = new Map<string, { chainId: number; expiresAt: number }>();

function makeRpcClient(rpcUrl: string) {
  return createPublicClient({
    transport: http(rpcUrl, { timeout: 10_000 }),
  });
}

/** Verify the configured JSON-RPC endpoint serves `expectedChainId`; caches verified tuples for 5 minutes and fails closed on mismatch. */
export async function assertRpcChainId(
  rpcUrl: string,
  expectedChainId: number,
): Promise<void> {
  if (!Number.isInteger(expectedChainId) || expectedChainId <= 0) {
    throw new Error(`Invalid expectedChainId: ${expectedChainId}`);
  }
  const cacheKey = `${rpcUrl.trim()}::${expectedChainId}`;
  const now = Date.now();
  const cached = verifiedRpcChainCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return;
  }
  const client = makeRpcClient(rpcUrl);
  const actualChainId = await client.getChainId();
  if (actualChainId !== expectedChainId) {
    throw new Error(
      `RPC chain ID mismatch: expected ${expectedChainId}, got ${actualChainId}`,
    );
  }
  verifiedRpcChainCache.set(cacheKey, {
    chainId: actualChainId,
    expiresAt: now + RPC_CHAIN_CACHE_TTL_MS,
  });
}

async function fetchArenaReceiptAndLogs(params: {
  rpcUrl: string;
  arenaAddress: `0x${string}`;
  txHash: `0x${string}`;
  expectedChainId?: number;
  minConfirmations?: number;
}) {
  if (params.expectedChainId !== undefined) {
    await assertRpcChainId(params.rpcUrl, params.expectedChainId);
  }
  const client = makeRpcClient(params.rpcUrl);
  const receipt = await client.getTransactionReceipt({ hash: params.txHash });
  if (receipt.status !== "success") {
    return { ok: false as const, reason: "On-chain transaction reverted", receipt, client };
  }
  const defaultMinConfs =
    params.expectedChainId === 8453 || params.expectedChainId === 84532 ? 3 : 1;
  const minConfs = params.minConfirmations ?? defaultMinConfs;
  if (minConfs > 0) {
    const latestBlock = await client.getBlockNumber();
    if (
      latestBlock < receipt.blockNumber ||
      latestBlock - receipt.blockNumber + 1n < BigInt(minConfs)
    ) {
      return {
        ok: false as const,
        reason: `Transaction requires at least ${minConfs} confirmation(s)`,
        receipt,
        client,
      };
    }
  }
  const arenaLower = params.arenaAddress.toLowerCase();
  const decodedLogs: Array<{ eventName: string; args: Record<string, unknown> }> = [];
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== arenaLower) continue;
    try {
      const decoded = decodeEventLog({
        abi: ASSAY_ARENA_ABI,
        data: log.data,
        topics: log.topics,
      });
      decodedLogs.push({
        eventName: decoded.eventName,
        args: (decoded.args ?? {}) as Record<string, unknown>,
      });
    } catch {
      // Ignore non-matching event logs
    }
  }
  return { ok: true as const, receipt, decodedLogs, client };
}

/** Read current `governance()` address from `AssayArena`. */
export async function readArenaGovernance(params: {
  rpcUrl: string;
  arenaAddress: `0x${string}`;
  expectedChainId?: number;
}): Promise<`0x${string}`> {
  if (params.expectedChainId !== undefined) {
    await assertRpcChainId(params.rpcUrl, params.expectedChainId);
  }
  const client = makeRpcClient(params.rpcUrl);
  return (await client.readContract({
    address: params.arenaAddress,
    abi: ASSAY_ARENA_ABI,
    functionName: "governance",
  })) as `0x${string}`;
}

/** Read current latest opened roundId (`nextRoundId() - 1`, minimum 1) from `AssayArena`. */
export async function readLatestArenaRoundId(
  rpcUrl: string,
  arenaAddress: `0x${string}`,
  expectedChainId?: number,
): Promise<bigint> {
  if (expectedChainId !== undefined) {
    await assertRpcChainId(rpcUrl, expectedChainId);
  }
  const client = makeRpcClient(rpcUrl);
  const nextId = (await client.readContract({
    address: arenaAddress,
    abi: ASSAY_ARENA_ABI,
    functionName: "nextRoundId",
  })) as bigint;
  return nextId > 1n ? nextId - 1n : 1n;
}

/** Check on-chain whether `auditor` has posted a bond in `roundId`. */
export async function isAuditorBondedOnChain(params: {
  rpcUrl: string;
  arenaAddress: `0x${string}`;
  roundId: bigint;
  auditor: `0x${string}`;
  expectedChainId?: number;
}): Promise<boolean> {
  if (params.expectedChainId !== undefined) {
    await assertRpcChainId(params.rpcUrl, params.expectedChainId);
  }
  const client = makeRpcClient(params.rpcUrl);
  const sub = (await client.readContract({
    address: params.arenaAddress,
    abi: ASSAY_ARENA_ABI,
    functionName: "submissions",
    args: [params.roundId, params.auditor],
  })) as readonly [boolean, ...unknown[]];
  return Boolean(sub?.[0]);
}

/** Verify an EIP-191 personal_sign signature for Arena reveal authentication. */
export async function verifyEip191RevealSignature(params: {
  address: string;
  message: string;
  signature: `0x${string}`;
}): Promise<boolean> {
  if (!isAddress(params.address)) return false;
  return verifyMessage({
    address: params.address,
    message: params.message,
    signature: params.signature,
  });
}

/** Verify an on-chain `BondPosted` log in a confirmed EVM transaction receipt before recording bond entry. */
export async function verifyArenaBondReceipt(params: {
  rpcUrl: string;
  arenaAddress: `0x${string}`;
  txHash: `0x${string}`;
  roundId: bigint;
  expectedAuditor?: `0x${string}`;
  expectedChainId?: number;
  minConfirmations?: number;
}): Promise<{
  verified: boolean;
  auditor?: `0x${string}`;
  bondWei?: bigint;
  reason?: string;
}> {
  const fetched = await fetchArenaReceiptAndLogs(params);
  if (!fetched.ok) return { verified: false, reason: fetched.reason };

  for (const log of fetched.decodedLogs) {
    if (log.eventName !== "BondPosted") continue;
    const args = log.args as { roundId: bigint; auditor: `0x${string}`; bondWei: bigint };
    if (args.roundId !== params.roundId) continue;
    if (
      params.expectedAuditor &&
      args.auditor.toLowerCase() !== params.expectedAuditor.toLowerCase()
    ) {
      return {
        verified: false,
        reason: `BondPosted auditor ${args.auditor} does not match expected ${params.expectedAuditor}`,
      };
    }
    return { verified: true, auditor: args.auditor, bondWei: args.bondWei };
  }

  return {
    verified: false,
    reason: `No BondPosted log for round #${params.roundId.toString()} in receipt`,
  };
}

async function isAuthorizedGovernanceTx(params: {
  rpcUrl: string;
  arenaAddress: `0x${string}`;
  expectedChainId?: number;
  receipt: { from: string; to?: string | null };
  client: ReturnType<typeof makeRpcClient>;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  const gov = await readArenaGovernance(params);
  const govLower = gov.toLowerCase();
  if (
    params.receipt.from.toLowerCase() === govLower ||
    params.receipt.to?.toLowerCase() === govLower
  ) {
    return { ok: true };
  }
  const govCode = await params.client.getCode({ address: gov }).catch(() => undefined);
  if (govCode && govCode !== "0x") {
    return { ok: true };
  }
  return {
    ok: false,
    reason: `Governance sender ${params.receipt.from} is not governance ${gov}`,
  };
}

/** Verify `RoundOpened` receipt and governance sender on-chain before storing sealed preimage. */
export async function verifyArenaRoundOpenedReceipt(params: {
  rpcUrl: string;
  arenaAddress: `0x${string}`;
  txHash: `0x${string}`;
  requireGovernanceSender?: boolean;
  expectedChainId?: number;
  minConfirmations?: number;
}): Promise<{
  verified: boolean;
  roundId?: bigint;
  targetCommitment?: `0x${string}`;
  claimedModelId?: string;
  bondWei?: bigint;
  bountyPoolWei?: bigint;
  reason?: string;
}> {
  const fetched = await fetchArenaReceiptAndLogs(params);
  if (!fetched.ok) return { verified: false, reason: fetched.reason };

  if (params.requireGovernanceSender !== false) {
    const auth = await isAuthorizedGovernanceTx({
      ...params,
      receipt: fetched.receipt,
      client: fetched.client,
    });
    if (!auth.ok) {
      return { verified: false, reason: auth.reason };
    }
  }

  for (const log of fetched.decodedLogs) {
    if (log.eventName !== "RoundOpened") continue;
    const args = log.args as {
      roundId: bigint;
      targetCommitment: `0x${string}`;
      claimedModelId: string;
      bondWei: bigint;
      bountyPoolWei: bigint;
    };
    return {
      verified: true,
      roundId: args.roundId,
      targetCommitment: args.targetCommitment,
      claimedModelId: args.claimedModelId,
      bondWei: args.bondWei,
      bountyPoolWei: args.bountyPoolWei,
    };
  }

  return { verified: false, reason: "No RoundOpened log found in receipt" };
}

/** Verify `VerdictSubmitted` receipt on-chain for `roundId`. */
export async function verifyArenaVerdictReceipt(params: {
  rpcUrl: string;
  arenaAddress: `0x${string}`;
  txHash: `0x${string}`;
  roundId: bigint;
  expectedChainId?: number;
  minConfirmations?: number;
}): Promise<{
  verified: boolean;
  auditor?: `0x${string}`;
  verdict?: number;
  scorecardSha256?: `0x${string}`;
  toolTag?: string;
  reason?: string;
}> {
  const fetched = await fetchArenaReceiptAndLogs(params);
  if (!fetched.ok) return { verified: false, reason: fetched.reason };

  for (const log of fetched.decodedLogs) {
    if (log.eventName !== "VerdictSubmitted") continue;
    const args = log.args as {
      roundId: bigint;
      auditor: `0x${string}`;
      verdict: number;
      scorecardSha256: `0x${string}`;
      toolTag: string;
    };
    if (args.roundId !== params.roundId) continue;
    return {
      verified: true,
      auditor: args.auditor,
      verdict: Number(args.verdict),
      scorecardSha256: args.scorecardSha256,
      toolTag: args.toolTag,
    };
  }

  return {
    verified: false,
    reason: `No VerdictSubmitted log for round #${params.roundId.toString()} in receipt`,
  };
}

/** Verify `RoundSettled` receipt and governance sender on-chain before finalizing round settlement in API. */
export async function verifyArenaSettledReceipt(params: {
  rpcUrl: string;
  arenaAddress: `0x${string}`;
  txHash: `0x${string}`;
  roundId: bigint;
  expectedChainId?: number;
  minConfirmations?: number;
}): Promise<{
  verified: boolean;
  groundTruthVerdict?: number;
  revealedTargetEns?: string;
  reason?: string;
}> {
  const fetched = await fetchArenaReceiptAndLogs(params);
  if (!fetched.ok) return { verified: false, reason: fetched.reason };

  const auth = await isAuthorizedGovernanceTx({
    ...params,
    receipt: fetched.receipt,
    client: fetched.client,
  });
  if (!auth.ok) {
    return { verified: false, reason: auth.reason };
  }

  for (const log of fetched.decodedLogs) {
    if (log.eventName !== "RoundSettled") continue;
    const args = log.args as {
      roundId: bigint;
      groundTruthVerdict: number;
      revealedTargetEns: string;
    };
    if (args.roundId !== params.roundId) continue;
    return {
      verified: true,
      groundTruthVerdict: Number(args.groundTruthVerdict),
      revealedTargetEns: args.revealedTargetEns,
    };
  }

  return {
    verified: false,
    reason: `No RoundSettled log for round #${params.roundId.toString()} in receipt`,
  };
}

/** Verify `RewardsClaimed` receipt on-chain before recording claim txHash. */
export async function verifyArenaClaimReceipt(params: {
  rpcUrl: string;
  arenaAddress: `0x${string}`;
  txHash: `0x${string}`;
  expectedChainId?: number;
  minConfirmations?: number;
}): Promise<{
  verified: boolean;
  recipient?: `0x${string}`;
  amountWei?: bigint;
  reason?: string;
}> {
  const fetched = await fetchArenaReceiptAndLogs(params);
  if (!fetched.ok) return { verified: false, reason: fetched.reason };

  for (const log of fetched.decodedLogs) {
    if (log.eventName !== "RewardsClaimed") continue;
    const args = log.args as { recipient: `0x${string}`; amountWei: bigint };
    return { verified: true, recipient: args.recipient, amountWei: args.amountWei };
  }

  return { verified: false, reason: "No RewardsClaimed log found in receipt" };
}

/** Read the latest opened round directly from `AssayArena` on-chain via EVM JSON-RPC. */
export async function readLiveArenaRoundFromChain(params: {
  rpcUrl: string;
  arenaAddress: `0x${string}`;
  expectedChainId?: number;
}): Promise<OnChainArenaRoundSummary | null> {
  if (params.expectedChainId !== undefined) {
    await assertRpcChainId(params.rpcUrl, params.expectedChainId);
  }
  const client = makeRpcClient(params.rpcUrl);

  const nextId = (await client.readContract({
    address: params.arenaAddress,
    abi: ASSAY_ARENA_ABI,
    functionName: "nextRoundId",
  })) as bigint;

  if (nextId <= 1n) {
    return null;
  }

  const latestId = nextId - 1n;
  const summary = (await client.readContract({
    address: params.arenaAddress,
    abi: ASSAY_ARENA_ABI,
    functionName: "getRoundSummary",
    args: [latestId],
  })) as readonly [
    `0x${string}`,
    string,
    bigint,
    bigint,
    bigint,
    boolean,
    number,
    string,
    bigint,
  ];

  return {
    roundId: Number(latestId),
    targetCommitment: summary[0],
    claimedModelId: summary[1],
    bondEth: formatEther(summary[2]),
    bountyEth: formatEther(summary[3]),
    commitDeadlineSec: Number(summary[4]),
    settled: summary[5],
    consensusVerdict: Number(summary[6]),
    revealedTargetEns: summary[7],
    bondedCount: Number(summary[8]),
  };
}

const VERDICT_CODE_TO_NAME: Record<number, "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP"> = {
  1: "CONSISTENT",
  2: "QUANT_DRIFT",
  3: "MODEL_SWAP",
};

/** Read all recent rounds (descending) plus bonded auditor submissions via O(1) contract view calls (no eth_getLogs). */
export async function readAllLiveArenaRoundsFromChain(params: {
  rpcUrl: string;
  arenaAddress: `0x${string}`;
  expectedChainId?: number;
  knownAuditors?: string[];
  maxRounds?: number;
}): Promise<OnChainArenaRoundWithSubmissions[]> {
  if (params.expectedChainId !== undefined) {
    await assertRpcChainId(params.rpcUrl, params.expectedChainId);
  }
  const client = makeRpcClient(params.rpcUrl);
  const nextId = (await client.readContract({
    address: params.arenaAddress,
    abi: ASSAY_ARENA_ABI,
    functionName: "nextRoundId",
  })) as bigint;

  if (nextId <= 1n) {
    return [];
  }

  const maxRounds = BigInt(Math.max(1, params.maxRounds ?? 20));
  const lowestId = nextId > maxRounds ? nextId - maxRounds : 1n;
  const roundIds: bigint[] = [];
  for (let id = nextId - 1n; id >= lowestId; id -= 1n) {
    roundIds.push(id);
    if (id === 1n) break;
  }

  const summaries = await Promise.all(
    roundIds.map(async (id) => {
      const s = (await client.readContract({
        address: params.arenaAddress,
        abi: ASSAY_ARENA_ABI,
        functionName: "getRoundSummary",
        args: [id],
      })) as readonly [
        `0x${string}`,
        string,
        bigint,
        bigint,
        bigint,
        boolean,
        number,
        string,
        bigint,
      ];
      return {
        roundId: Number(id),
        targetCommitment: s[0],
        claimedModelId: s[1],
        bondEth: formatEther(s[2]),
        bountyEth: formatEther(s[3]),
        commitDeadlineSec: Number(s[4]),
        settled: s[5],
        consensusVerdict: Number(s[6]),
        revealedTargetEns: s[7],
        bondedCount: Number(s[8]),
      } satisfies OnChainArenaRoundSummary;
    }),
  );

  const uniqueAuditors = Array.from(
    new Map(
      (params.knownAuditors ?? [])
        .map((a) => a.trim())
        .filter((a) => isAddress(a))
        .map((a) => [a.toLowerCase(), a as `0x${string}`]),
    ).values(),
  );

  const enriched = await Promise.all(
    summaries.map(async (round) => {
      if (round.bondedCount <= 0 || uniqueAuditors.length === 0) {
        return { ...round, submissions: [] };
      }
      const subsRaw = await Promise.all(
        uniqueAuditors.map(async (auditor) => {
          const sub = (await client.readContract({
            address: params.arenaAddress,
            abi: ASSAY_ARENA_ABI,
            functionName: "submissions",
            args: [BigInt(round.roundId), auditor],
          })) as readonly [
            boolean,
            bigint,
            boolean,
            number,
            `0x${string}`,
            string,
            bigint,
            boolean,
            boolean,
          ];
          if (!sub[0]) return null;
          const verdictCode = Number(sub[3]);
          return {
            roundId: round.roundId,
            auditor,
            bonded: Boolean(sub[0]),
            bondDepositedEth: formatEther(sub[1]),
            submitted: sub[2],
            verdictCode,
            verdict: sub[2] ? VERDICT_CODE_TO_NAME[verdictCode] ?? null : null,
            scorecardSha256: sub[4],
            toolTag: sub[5],
            submittedAtSec: Number(sub[6]),
            rewarded: sub[7],
            slashed: sub[8],
          } satisfies OnChainAuditorSubmission;
        }),
      );
      const submissions = subsRaw
        .filter((s): s is OnChainAuditorSubmission => s !== null)
        .sort((a, b) => (b.submittedAtSec || 0) - (a.submittedAtSec || 0));
      return { ...round, submissions };
    }),
  );

  return enriched.sort((a, b) => b.roundId - a.roundId);
}

export type EscrowAccountStatus =
  | "IDLE"
  | "QUEUED_TIMELOCK"
  | "SETTLED"
  | "FROZEN_DISPUTE";

export interface ProviderEscrowView {
  providerEns: string;
  escrowBalanceEth: string;
  queuedSettlementEth: string;
  status: EscrowAccountStatus;
  timelockFloorSec: number;
  lastActionNote: string;
  lastCalldataPreview: `0x${string}` | null;
}

export interface BloxchainGovernancePolicy {
  accountTemplate: "AccountBlox";
  accountTemplateAddress: `0x${string}`;
  timelockFloorSec: number;
  roles: {
    BUYER_AGENT: string;
    AUDITOR_WATCHDOG: string;
    TREASURY_OWNER: string;
  };
  guardControllerAllowlist: `0x${string}`[];
}

export function getAssayBloxchainPolicy(
  escrowGuardAddress: `0x${string}` = "0x000000000000000000000000000000000000a55a",
): BloxchainGovernancePolicy {
  return {
    accountTemplate: "AccountBlox",
    accountTemplateAddress: BLOXCHAIN_SEPOLIA_ADDRESSES.AccountBlox,
    timelockFloorSec: 1,
    roles: {
      BUYER_AGENT: "May queue batch invoice payouts to allowlisted AssayEscrowGuard only",
      AUDITOR_WATCHDOG: "May cancel timelocked payouts & invoke freezeAndOpenDispute on HCS cheat proofs",
      TREASURY_OWNER: "May resolve disputes & withdraw refunded escrow collateral",
    },
    guardControllerAllowlist: [escrowGuardAddress],
  };
}

export function buildReleaseSettlementCalldata(
  envelope: SignedScorecardEnvelope,
): `0x${string}` {
  const a = envelope.eip712Attestation;
  return encodeFunctionData({
    abi: ASSAY_ESCROW_GUARD_ABI,
    functionName: "releaseBatchSettlement",
    args: [
      {
        providerEnsNode: a.providerEnsNode,
        modelIdHash: a.modelIdHash,
        artifactSha256: a.artifactSha256,
        top1RateBps: a.top1RateBps,
        meanLogprobScaled: a.meanLogprobScaled,
        verdict: a.verdict,
        hcsTopicId: a.hcsTopicId,
        hcsSeq: a.hcsSeq,
        scorecardSha256: a.scorecardSha256,
        windowEnd: a.windowEnd,
      },
      envelope.eip712Signature,
    ],
  });
}

export function buildFreezeDisputeCalldata(
  envelope: SignedScorecardEnvelope,
): `0x${string}` {
  const a = envelope.eip712Attestation;
  return encodeFunctionData({
    abi: ASSAY_ESCROW_GUARD_ABI,
    functionName: "freezeAndOpenDispute",
    args: [
      {
        providerEnsNode: a.providerEnsNode,
        modelIdHash: a.modelIdHash,
        artifactSha256: a.artifactSha256,
        top1RateBps: a.top1RateBps,
        meanLogprobScaled: a.meanLogprobScaled,
        verdict: a.verdict,
        hcsTopicId: a.hcsTopicId,
        hcsSeq: a.hcsSeq,
        scorecardSha256: a.scorecardSha256,
        windowEnd: a.windowEnd,
      },
      envelope.eip712Signature,
    ],
  });
}

export function evaluateWatchdogAction(
  current: ProviderEscrowView,
  envelope: SignedScorecardEnvelope,
): ProviderEscrowView {
  const verdict = envelope.scorecard.verdict;
  if (verdict === "QUANT_DRIFT" || verdict === "MODEL_SWAP") {
    const calldata = buildFreezeDisputeCalldata(envelope);
    return {
      ...current,
      queuedSettlementEth: "0.00",
      status: "FROZEN_DISPUTE",
      lastActionNote: `AUDITOR_WATCHDOG cancelled timelock & froze escrow (${verdict}, HCS #${envelope.scorecard.hcsSequence})`,
      lastCalldataPreview: calldata,
    };
  }
  if (verdict === "CONSISTENT" && current.status !== "FROZEN_DISPUTE") {
    const calldata = buildReleaseSettlementCalldata(envelope);
    return {
      ...current,
      queuedSettlementEth: "0.00",
      status: "SETTLED",
      lastActionNote: `AccountBlox released batch invoice after 1s timelock (CONSISTENT, HCS #${envelope.scorecard.hcsSequence})`,
      lastCalldataPreview: calldata,
    };
  }
  return current;
}

export function createInitialEscrowStates(): Record<string, ProviderEscrowView> {
  const mk = (providerEns: string, bal: string, queued: string): ProviderEscrowView => ({
    providerEns,
    escrowBalanceEth: bal,
    queuedSettlementEth: queued,
    status: "QUEUED_TIMELOCK",
    timelockFloorSec: 1,
    lastActionNote: `Queued in AccountBlox (${ensNameToNode(providerEns).slice(0, 10)}...) awaiting Assay verification`,
    lastCalldataPreview: null,
  });

  return {
    "honest-fp16.providers.assay.eth": mk("honest-fp16.providers.assay.eth", "1.25", "0.40"),
    "cutrate-q4.providers.assay.eth": mk("cutrate-q4.providers.assay.eth", "1.50", "0.60"),
    "bait-small.providers.assay.eth": mk("bait-small.providers.assay.eth", "0.90", "0.35"),
  };
}
