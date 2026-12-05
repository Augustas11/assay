import {
  ensNameToNode,
  type SignedScorecardEnvelope,
} from "@assay/core";
import { encodeFunctionData, parseAbi } from "viem";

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
  "function queueBatchSettlement(bytes32 providerEnsNode, uint256 amountWei, uint64 timelockSec) external",
  "function cancelQueuedSettlement(bytes32 providerEnsNode) external",
  "function releaseBatchSettlement((bytes32 providerEnsNode, bytes32 modelIdHash, bytes32 artifactSha256, uint16 top1RateBps, int32 meanLogprobScaled, uint8 verdict, string hcsTopicId, uint64 hcsSeq, bytes32 scorecardSha256, uint64 windowEnd) attestation, bytes signature) external",
  "function freezeAndOpenDispute((bytes32 providerEnsNode, bytes32 modelIdHash, bytes32 artifactSha256, uint16 top1RateBps, int32 meanLogprobScaled, uint8 verdict, string hcsTopicId, uint64 hcsSeq, bytes32 scorecardSha256, uint64 windowEnd) attestation, bytes signature) external",
  "function resolveDisputeRefund(bytes32 providerEnsNode, address refundRecipient) external",
]);

export const ASSAY_ARENA_ABI = parseAbi([
  "function postBondToEnter(uint256 roundId) external payable",
  "function submitVerdict(uint256 roundId, uint8 verdict, bytes32 scorecardSha256, string toolTag) external",
  "function claimRewards() external",
  "function getRoundSummary(uint256 roundId) external view returns (bytes32 targetCommitment, string claimedModelId, uint256 bondWei, uint256 bountyPoolWei, uint64 commitDeadline, bool settled, uint8 consensusVerdict, string revealedTargetEns, uint256 bondedCount)",
]);

/** Encode EIP-1193 calldata for `AssayArena.postBondToEnter(roundId)`. */
export function encodePostBondCalldata(roundId: bigint): `0x${string}` {
  return encodeFunctionData({
    abi: ASSAY_ARENA_ABI,
    functionName: "postBondToEnter",
    args: [roundId],
  });
}

/** Encode EIP-1193 calldata for `AssayArena.submitVerdict(...)`. */
export function encodeSubmitVerdictCalldata(params: {
  roundId: bigint;
  verdictCode: number;
  scorecardSha256: `0x${string}`;
  toolTag: string;
}): `0x${string}` {
  return encodeFunctionData({
    abi: ASSAY_ARENA_ABI,
    functionName: "submitVerdict",
    args: [params.roundId, params.verdictCode, params.scorecardSha256, params.toolTag],
  });
}

/** Encode EIP-1193 calldata for `AssayArena.claimRewards()`. */
export function encodeClaimRewardsCalldata(): `0x${string}` {
  return encodeFunctionData({
    abi: ASSAY_ARENA_ABI,
    functionName: "claimRewards",
  });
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
