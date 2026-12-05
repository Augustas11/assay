import {
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  parseAbi,
  parseAbiParameters,
  parseEther,
} from "viem";

export const ASSAY_ARENA_ABI = parseAbi([
  "function governance() external view returns (address)",
  "function nextRoundId() external view returns (uint256)",
  "function claimableRewards(address auditor) external view returns (uint256)",
  "function submissions(uint256 roundId, address auditor) external view returns (bool bonded, uint256 bondDeposited, bool submitted, uint8 verdict, bytes32 scorecardSha256, string toolTag, uint64 submittedAt, bool rewarded, bool slashed)",
  "function openRound(bytes32 targetCommitment, string claimedModelId, uint256 bondWei, uint64 durationSec) external payable returns (uint256 roundId)",
  "function postBondToEnter(uint256 roundId) external payable",
  "function submitVerdict(uint256 roundId, uint8 verdict, bytes32 scorecardSha256, string toolTag) external",
  "function settleRound(uint256 roundId, uint8 groundTruthVerdict, string revealedTargetEns, string revealedEndpoint, bytes32 revealSalt) external",
  "function refundExpiredRound(uint256 roundId) external",
  "function claimRewards() external",
  "function getRoundSummary(uint256 roundId) external view returns (bytes32 targetCommitment, string claimedModelId, uint256 bondWei, uint256 bountyPoolWei, uint64 commitDeadline, bool settled, uint8 consensusVerdict, string revealedTargetEns, uint256 bondedCount)",
  "event RoundOpened(uint256 indexed roundId, bytes32 indexed targetCommitment, string claimedModelId, uint256 bondWei, uint256 bountyPoolWei, uint64 commitDeadline)",
  "event BondPosted(uint256 indexed roundId, address indexed auditor, uint256 bondWei)",
  "event VerdictSubmitted(uint256 indexed roundId, address indexed auditor, uint8 verdict, bytes32 scorecardSha256, string toolTag)",
  "event RoundSettled(uint256 indexed roundId, uint8 groundTruthVerdict, string revealedTargetEns, uint256 winnerCount, uint256 slashedCount)",
  "event RoundRefunded(uint256 indexed roundId, uint256 refundedAuditors, uint256 refundedBountyWei)",
  "event RewardsClaimed(address indexed recipient, uint256 amountWei)",
]);

/** Browser-safe RFC 8785 (JCS) canonical JSON serializer with zero Node dependencies. */
export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("Non-finite number cannot be canonicalized in JSON");
    }
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => (item === undefined || typeof item === "function" || typeof item === "symbol" ? "null" : canonicalizeJson(item)));
    return `[${items.join(",")}]`;
  }
  if (typeof value === "object") {
    const rec = value as { toJSON?: () => unknown } & Record<string, unknown>;
    if (typeof rec.toJSON === "function") {
      return canonicalizeJson(rec.toJSON());
    }
    const keys = Object.keys(rec)
      .filter((k) => rec[k] !== undefined && typeof rec[k] !== "function" && typeof rec[k] !== "symbol")
      .sort();
    const pairs = keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(rec[k])}`);
    return `{${pairs.join(",")}}`;
  }
  throw new Error(`Unsupported value type for JSON canonicalization: ${typeof value}`);
}

/** Strictly validate decimal ETH amounts (`1..18` fractional digits, > 0) and convert via viem `parseEther`. */
export function parseStrictPositiveEther(amountEth: string): bigint {
  const trimmed = amountEth.trim();
  if (!/^\d+(\.\d{1,18})?$/.test(trimmed)) {
    throw new Error(`Invalid ETH amount '${amountEth}'; expected positive decimal with <= 18 decimals`);
  }
  const wei = parseEther(trimmed);
  if (wei <= 0n) {
    throw new Error("ETH amount must be greater than zero");
  }
  return wei;
}

/** Match `AssayArena.sol`: `keccak256(abi.encode(targetEns, endpointUrl, revealSalt))`. */
export function computeArenaTargetCommitment(
  targetEns: string,
  endpointUrl: string,
  saltHex: `0x${string}`,
): `0x${string}` {
  return keccak256(
    encodeAbiParameters(parseAbiParameters("string, string, bytes32"), [
      targetEns,
      endpointUrl,
      saltHex,
    ]),
  );
}

/** Encode EIP-1193 calldata for `AssayArena.openRound(...)`. */
export function encodeOpenRoundCalldata(params: {
  targetCommitment: `0x${string}`;
  claimedModelId: string;
  bondWei: bigint;
  durationSec: bigint;
}): `0x${string}` {
  return encodeFunctionData({
    abi: ASSAY_ARENA_ABI,
    functionName: "openRound",
    args: [
      params.targetCommitment,
      params.claimedModelId,
      params.bondWei,
      params.durationSec,
    ],
  });
}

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

/** Encode EIP-1193 calldata for `AssayArena.settleRound(...)`. */
export function encodeSettleRoundCalldata(params: {
  roundId: bigint;
  groundTruthVerdict: number;
  revealedTargetEns: string;
  revealedEndpoint: string;
  revealSalt: `0x${string}`;
}): `0x${string}` {
  return encodeFunctionData({
    abi: ASSAY_ARENA_ABI,
    functionName: "settleRound",
    args: [
      params.roundId,
      params.groundTruthVerdict,
      params.revealedTargetEns,
      params.revealedEndpoint,
      params.revealSalt,
    ],
  });
}

/** Encode EIP-1193 calldata for `AssayArena.claimRewards()`. */
export function encodeClaimRewardsCalldata(): `0x${string}` {
  return encodeFunctionData({
    abi: ASSAY_ARENA_ABI,
    functionName: "claimRewards",
  });
}
