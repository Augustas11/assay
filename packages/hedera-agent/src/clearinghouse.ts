import {
  buildEip712Attestation,
  buildViralReceiptCard,
  createDemoEvidenceBundles,
  DEMO_AUDITOR_EVM_KEY,
  deriveEd25519PublicKeyPem,
  generateEd25519Keypair,
  scoreEvidenceBundle,
  sha256Hex,
  signScorecardEd25519,
  signScorecardEip712,
  type ArenaRoundCategory,
  type EvidenceBundle,
  type SignedScorecardEnvelope,
  type ViralReceiptCard,
} from "@assay/core";
import {
  applyScorecardToEnsNode,
  createInitialEnsFleet,
  type EnsFleetNode,
} from "@assay/ens-fleet";
import {
  createInitialEscrowStates,
  evaluateWatchdogAction,
  getAssayBloxchainPolicy,
  type ProviderEscrowView,
} from "@assay/bloxchain-guard";
import {
  HederaAuditLedger,
  type HcsLedgerMessage,
  type HederaLedgerSnapshot,
  type HederaNetworkId,
  type PnLSummary,
} from "./hcs.js";
import { buildHederaX402Challenge, simulateX402Settlement } from "./x402.js";

export type ArenaVerdict = "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP";
export type { ArenaRoundCategory };

export interface ArenaEntry {
  auditorEns: string;
  toolTag: string;
  status: "BONDED" | "REWARDED" | "SLASHED";
  verdict: ArenaVerdict | null;
  latencyMs: number;
  payoutHbar: number;
  txHash?: string;
  scorecardSha256?: string;
  submittedAtSec?: number;
  hcsSequence?: number;
  hcsMirrorUrl?: string;
  bondEth?: string;
}

export interface AssayRuntimeStatus {
  mode: "live" | "simulation";
  evmChainId: number;
  evmChainName: string;
  hederaNetwork: HederaNetworkId;
  hederaConnected: boolean;
  scorecardTopicId: string;
  pnlTopicId: string;
  arenaAddress: string | null;
  escrowGuardAddress: string | null;
}

export interface SealedRoundPreimage {
  roundId: number;
  targetEns: string;
  endpointUrl: string;
  saltHex: `0x${string}`;
  targetCommitment: `0x${string}`;
  claimedModelId: string;
  roundCategory?: ArenaRoundCategory;
  claimedZdrPolicy?: string;
  bondEth: string;
  bountyEth: string;
  openTxHash?: string;
}

export interface AssayClearinghouseSnapshot {
  prevScorecardSha: `0x${string}`;
  scorecards: Record<string, SignedScorecardEnvelope>;
  viralCards: Record<string, ViralReceiptCard>;
  ensFleet: Record<string, EnsFleetNode>;
  escrows: Record<string, ProviderEscrowView>;
  arenaRound: ArenaRoundState;
  leaderboard: AuditorLeaderboardRow[];
  ledger: HederaLedgerSnapshot;
  sealedRounds?: Record<number, SealedRoundPreimage>;
}

export interface ArenaRoundState {
  roundId: number;
  status: "SEALED" | "REVEALED" | "SETTLED";
  targetCommitment: string;
  claimedModelId: string;
  roundCategory?: ArenaRoundCategory;
  claimedZdrPolicy?: string;
  bondEth: string;
  bountyPoolHbar: number;
  bountyEth?: string;
  commitDeadlineSec?: number;
  bondedCount?: number;
  liveMode?: boolean;
  openTxHash?: string;
  settleTxHash?: string;
  claimTxHash?: string;
  revealedTargetEns: string | null;
  revealedEndpoint: string | null;
  groundTruthVerdict: ArenaVerdict | null;
  settlementNote: string | null;
  entries: ArenaEntry[];
}

export interface AuditorLeaderboardRow {
  auditorEns: string;
  toolTag: string;
  roundsEntered: number;
  accurateVerdicts: number;
  slashedCount: number;
  accuracyPct: number;
  x402RoyaltiesHbar: number;
  earnedHbar: number;
  lastRoundStatus: "BONDED" | "REWARDED" | "SLASHED" | "IDLE";
}

export interface AssayClearinghouseState {
  auditorEns: string;
  simulateMode: boolean;
  runtimeStatus: AssayRuntimeStatus;
  providers: string[];
  bundles: Record<string, EvidenceBundle>;
  scorecards: Record<string, SignedScorecardEnvelope>;
  viralCards: Record<string, ViralReceiptCard>;
  ensFleet: Record<string, EnsFleetNode>;
  escrows: Record<string, ProviderEscrowView>;
  bloxchainPolicy: ReturnType<typeof getAssayBloxchainPolicy>;
  hcsMessages: HcsLedgerMessage[];
  pnlSummary: PnLSummary;
  arenaRound: ArenaRoundState;
  arenaRounds: ArenaRoundState[];
  leaderboard: AuditorLeaderboardRow[];
}

const TARGET_PROVIDER_ENS = "cutrate-q4.providers.assay.eth";
const TARGET_ENDPOINT_URL = "https://target-04.assay.example/v1/chat/completions";
const TARGET_COMMITMENT = sha256Hex(
  `${TARGET_PROVIDER_ENS}|https://target-04.assay.example/v1|round-4-salt`,
);

function createEmptyLiveArenaRound(): ArenaRoundState {
  return {
    roundId: 1,
    status: "SEALED",
    targetCommitment:
      "0x0000000000000000000000000000000000000000000000000000000000000000",
    claimedModelId: "No active round opened on-chain yet",
    bondEth: "0.001",
    bountyPoolHbar: 0,
    bountyEth: "0.00",
    liveMode: true,
    revealedTargetEns: null,
    revealedEndpoint: null,
    groundTruthVerdict: null,
    settlementNote: null,
    entries: [],
  };
}

function createInitialArenaRound(): ArenaRoundState {
  return {
    roundId: 4,
    status: "SEALED",
    targetCommitment: TARGET_COMMITMENT,
    claimedModelId: "Qwen/Qwen2.5-1.5B-Instruct (FP16)",
    bondEth: "0.001",
    bountyPoolHbar: 42.0,
    revealedTargetEns: null,
    revealedEndpoint: null,
    groundTruthVerdict: null,
    settlementNote: null,
    entries: [
      {
        auditorEns: "sentinel.auditors.assay.eth",
        toolTag: "assay-prefill-cli",
        status: "BONDED",
        verdict: "QUANT_DRIFT",
        latencyMs: 310,
        payoutHbar: 0,
      },
      {
        auditorEns: "logit-hawk.eth",
        toolTag: "byo-vllm-probe",
        status: "BONDED",
        verdict: "QUANT_DRIFT",
        latencyMs: 420,
        payoutHbar: 0,
      },
      {
        auditorEns: "rubberstamp-bot.eth",
        toolTag: "byo-trivia-only",
        status: "BONDED",
        verdict: "CONSISTENT",
        latencyMs: 140,
        payoutHbar: 0,
      },
    ],
  };
}

function createInitialLeaderboard(): AuditorLeaderboardRow[] {
  return [
    {
      auditorEns: "sentinel.auditors.assay.eth",
      toolTag: "assay-prefill-cli",
      roundsEntered: 14,
      accurateVerdicts: 14,
      slashedCount: 0,
      accuracyPct: 100.0,
      x402RoyaltiesHbar: 18.4,
      earnedHbar: 112.4,
      lastRoundStatus: "BONDED",
    },
    {
      auditorEns: "logit-hawk.eth",
      toolTag: "byo-vllm-probe",
      roundsEntered: 11,
      accurateVerdicts: 10,
      slashedCount: 1,
      accuracyPct: 90.9,
      x402RoyaltiesHbar: 9.2,
      earnedHbar: 78.6,
      lastRoundStatus: "BONDED",
    },
    {
      auditorEns: "aip3-watcher.eth",
      toolTag: "byo-aip3-guard",
      roundsEntered: 9,
      accurateVerdicts: 7,
      slashedCount: 2,
      accuracyPct: 77.8,
      x402RoyaltiesHbar: 3.1,
      earnedHbar: 41.5,
      lastRoundStatus: "IDLE",
    },
    {
      auditorEns: "rubberstamp-bot.eth",
      toolTag: "byo-trivia-only",
      roundsEntered: 8,
      accurateVerdicts: 3,
      slashedCount: 5,
      accuracyPct: 37.5,
      x402RoyaltiesHbar: 0.4,
      earnedHbar: 6.2,
      lastRoundStatus: "BONDED",
    },
  ];
}

function resolveEvmChainName(chainId: number): string {
  switch (chainId) {
    case 8453:
      return "Base Mainnet";
    case 84532:
      return "Base Sepolia";
    case 1:
      return "Ethereum Mainnet";
    case 295:
      return "Hedera Mainnet";
    case 11155111:
      return "Sepolia";
    default:
      return `EVM Chain ${chainId}`;
  }
}

export function assertLiveConfig(): {
  edKeys: { publicKeyPem: string; privateKeyPem: string };
  evmAuditorKey: `0x${string}`;
} {
  const edPemRaw = process.env.ASSAY_SIGNING_KEY_PEM?.trim();
  if (!edPemRaw) {
    throw new Error("Live mode requires ASSAY_SIGNING_KEY_PEM to be configured");
  }
  const normalizedPem = edPemRaw.includes("\\n")
    ? edPemRaw.replace(/\\n/g, "\n")
    : edPemRaw;
  const publicKeyPem = deriveEd25519PublicKeyPem(normalizedPem);

  const evmKey = process.env.ASSAY_EVM_AUDITOR_KEY?.trim();
  if (!evmKey || !/^0x[0-9a-fA-F]{64}$/.test(evmKey)) {
    throw new Error("Live mode requires a valid 32-byte ASSAY_EVM_AUDITOR_KEY");
  }
  if (evmKey.toLowerCase() === DEMO_AUDITOR_EVM_KEY.toLowerCase()) {
    throw new Error("Live mode forbids using DEMO_AUDITOR_EVM_KEY");
  }
  return {
    edKeys: { privateKeyPem: normalizedPem, publicKeyPem },
    evmAuditorKey: evmKey as `0x${string}`,
  };
}

export class AssayClearinghouse {
  private readonly edKeys: { publicKeyPem: string; privateKeyPem: string };
  private readonly evmAuditorKey: `0x${string}`;
  private readonly bundles: Record<string, EvidenceBundle> = {};
  private scorecards: Record<string, SignedScorecardEnvelope> = {};
  private viralCards: Record<string, ViralReceiptCard> = {};
  private ensFleet: Record<string, EnsFleetNode>;
  private escrows: Record<string, ProviderEscrowView>;
  private arenaRound: ArenaRoundState;
  private arenaRounds: ArenaRoundState[] = [];
  private leaderboard: AuditorLeaderboardRow[];
  private sealedRounds: Record<number, SealedRoundPreimage> = {};
  private prevScorecardSha: `0x${string}` =
    "0x0000000000000000000000000000000000000000000000000000000000000000";
  public readonly ledger: HederaAuditLedger;
  public readonly simulateMode: boolean;
  public readonly liveArenaMode: boolean;

  constructor(
    options: {
      simulate?: boolean;
      network?: HederaNetworkId;
      liveArena?: boolean;
    } = {},
  ) {
    this.simulateMode =
      options.simulate ?? process.env.ASSAY_SIMULATE_X402 !== "0";
    this.liveArenaMode =
      options.liveArena ??
      (!this.simulateMode &&
        Boolean(process.env.NEXT_PUBLIC_ASSAY_ARENA_ADDRESS?.trim()));

    if (!this.simulateMode) {
      const liveCfg = assertLiveConfig();
      this.edKeys = liveCfg.edKeys;
      this.evmAuditorKey = liveCfg.evmAuditorKey;
    } else {
      const envPem = process.env.ASSAY_SIGNING_KEY_PEM?.trim();
      this.edKeys = envPem
        ? {
            privateKeyPem: envPem.includes("\\n")
              ? envPem.replace(/\\n/g, "\n")
              : envPem,
            publicKeyPem: deriveEd25519PublicKeyPem(
              envPem.includes("\\n") ? envPem.replace(/\\n/g, "\n") : envPem,
            ),
          }
        : generateEd25519Keypair();
      this.evmAuditorKey = DEMO_AUDITOR_EVM_KEY;
    }

    this.ledger = new HederaAuditLedger({
      simulate: this.simulateMode,
      network: options.network,
    });
    this.ensFleet = createInitialEnsFleet();
    this.escrows = createInitialEscrowStates();
    this.arenaRound = this.liveArenaMode
      ? createEmptyLiveArenaRound()
      : createInitialArenaRound();
    this.leaderboard = this.liveArenaMode ? [] : createInitialLeaderboard();

    for (const bundle of createDemoEvidenceBundles()) {
      this.bundles[bundle.providerEns] = bundle;
    }
  }

  openLiveRound(preimage: SealedRoundPreimage): ArenaRoundState {
    this.sealedRounds[preimage.roundId] = preimage;
    this.arenaRound = {
      roundId: preimage.roundId,
      status: "SEALED",
      targetCommitment: preimage.targetCommitment,
      claimedModelId: preimage.claimedModelId,
      roundCategory: preimage.roundCategory ?? "WEIGHT_PURITY",
      ...(preimage.claimedZdrPolicy ? { claimedZdrPolicy: preimage.claimedZdrPolicy } : {}),
      bondEth: preimage.bondEth,
      bountyPoolHbar: Number(preimage.bountyEth) || 0,
      bountyEth: preimage.bountyEth,
      liveMode: true,
      openTxHash: preimage.openTxHash,
      revealedTargetEns: null,
      revealedEndpoint: null,
      groundTruthVerdict: null,
      settlementNote: null,
      entries: [],
    };
    return this.arenaRound;
  }

  getSealedRoundPreimage(roundId: number): SealedRoundPreimage | undefined {
    return this.sealedRounds[roundId];
  }

  syncLiveRoundFromChain(summary: {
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
  }): void {
    const preimage = this.sealedRounds[summary.roundId];
    const isSameRound = this.arenaRound.roundId === summary.roundId;
    const verdictMap: Record<number, ArenaVerdict> = {
      1: "CONSISTENT",
      2: "QUANT_DRIFT",
      3: "MODEL_SWAP",
    };

    const existingEntries = isSameRound ? this.arenaRound.entries : [];
    const nextStatus: ArenaRoundState["status"] = summary.settled
      ? "SETTLED"
      : !this.liveArenaMode && (existingEntries.length > 0 || this.arenaRound.status === "REVEALED")
        ? "REVEALED"
        : "SEALED";

    const resolvedCategory =
      preimage?.roundCategory ??
      (isSameRound ? this.arenaRound.roundCategory : undefined) ??
      "WEIGHT_PURITY";
    const resolvedZdrPolicy =
      preimage?.claimedZdrPolicy ??
      (isSameRound ? this.arenaRound.claimedZdrPolicy : undefined);

    this.arenaRound = {
      ...(isSameRound ? this.arenaRound : createEmptyLiveArenaRound()),
      roundId: summary.roundId,
      status: nextStatus,
      targetCommitment: summary.targetCommitment,
      claimedModelId: summary.claimedModelId,
      roundCategory: resolvedCategory,
      ...(resolvedZdrPolicy ? { claimedZdrPolicy: resolvedZdrPolicy } : {}),
      bondEth: summary.bondEth,
      bountyPoolHbar: Number(summary.bountyEth) || 0,
      bountyEth: summary.bountyEth,
      commitDeadlineSec: summary.commitDeadlineSec,
      liveMode: true,
      revealedTargetEns: summary.settled
        ? summary.revealedTargetEns || preimage?.targetEns || null
        : null,
      revealedEndpoint: summary.settled
        ? preimage?.endpointUrl ?? (isSameRound ? this.arenaRound.revealedEndpoint : null)
        : null,
      groundTruthVerdict: summary.settled
        ? verdictMap[summary.consensusVerdict] ?? null
        : isSameRound
          ? this.arenaRound.groundTruthVerdict
          : null,
      bondedCount: Math.max(summary.bondedCount, existingEntries.length),
      entries: existingEntries,
    };
  }

  syncAllLiveRoundsFromChain(
    rounds: Array<{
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
      submissions: Array<{
        auditor: `0x${string}`;
        bonded: boolean;
        bondDepositedEth: string;
        submitted: boolean;
        verdictCode: number;
        verdict: ArenaVerdict | null;
        scorecardSha256: `0x${string}`;
        toolTag: string;
        submittedAtSec: number;
        rewarded: boolean;
        slashed: boolean;
      }>;
    }>,
    hcsTxLookup: Record<
      string,
      { txHash?: string; hcsSequence: number; hcsMirrorUrl: string }
    > = {},
  ): void {
    if (rounds.length === 0) return;
    const sorted = [...rounds].sort((a, b) => b.roundId - a.roundId);
    this.syncLiveRoundFromChain(sorted[0]);

    const verdictMap: Record<number, ArenaVerdict> = {
      1: "CONSISTENT",
      2: "QUANT_DRIFT",
      3: "MODEL_SWAP",
    };

    const mappedRounds: ArenaRoundState[] = sorted.map((r) => {
      const isSameAsActive = this.arenaRound.roundId === r.roundId;
      const preimage = this.sealedRounds[r.roundId];
      const existingRound = isSameAsActive ? this.arenaRound : undefined;
      const consensus = r.settled ? verdictMap[r.consensusVerdict] ?? null : null;

      let entries: ArenaEntry[];
      if (r.submissions.length > 0) {
        entries = r.submissions.map((sub) => {
          const addrLower = sub.auditor.toLowerCase();
          const lookup = hcsTxLookup[`${r.roundId}:${addrLower}`];
          const existingEntry = existingRound?.entries.find(
            (e) => e.auditorEns.toLowerCase() === addrLower,
          );
          const matchingHcs =
            this.ledger.messages.find(
              (m) =>
                m.summary.toLowerCase().includes(addrLower) &&
                m.summary.includes(`Round #${r.roundId}`) &&
                m.summary.includes("submitted on-chain verdict"),
            ) ??
            this.ledger.messages.find(
              (m) =>
                m.summary.toLowerCase().includes(addrLower) &&
                m.summary.includes(`Round #${r.roundId}`),
            );
          const resolvedTx = lookup?.txHash ?? existingEntry?.txHash;
          const resolvedSeq = lookup?.hcsSequence ?? existingEntry?.hcsSequence ?? matchingHcs?.sequence;
          const resolvedUrl =
            lookup?.hcsMirrorUrl ?? existingEntry?.hcsMirrorUrl ?? matchingHcs?.mirrorNodeUrl;

          return {
            auditorEns: sub.auditor,
            toolTag: sub.toolTag || existingEntry?.toolTag || "unknown",
            status: sub.rewarded ? "REWARDED" : sub.slashed ? "SLASHED" : "BONDED",
            verdict: sub.verdict ?? existingEntry?.verdict ?? null,
            latencyMs: existingEntry?.latencyMs ?? 0,
            payoutHbar: existingEntry?.payoutHbar ?? 0,
            bondEth: sub.bondDepositedEth,
            ...(sub.submitted ? { scorecardSha256: sub.scorecardSha256 } : {}),
            ...(sub.submittedAtSec ? { submittedAtSec: sub.submittedAtSec } : {}),
            ...(resolvedTx ? { txHash: resolvedTx } : {}),
            ...(resolvedSeq !== undefined ? { hcsSequence: resolvedSeq } : {}),
            ...(resolvedUrl ? { hcsMirrorUrl: resolvedUrl } : {}),
          };
        });
      } else {
        entries = existingRound?.entries ?? [];
      }

      const resolvedCategory =
        preimage?.roundCategory ??
        existingRound?.roundCategory ??
        "WEIGHT_PURITY";
      const resolvedZdrPolicy =
        preimage?.claimedZdrPolicy ?? existingRound?.claimedZdrPolicy;
      const revealedTargetEns = r.settled
        ? r.revealedTargetEns || preimage?.targetEns || null
        : null;
      const bondedCount = Math.max(r.bondedCount, entries.length);
      const winnerCount = entries.filter((e) => e.status === "REWARDED").length;
      const slashedCount = entries.filter((e) => e.status === "SLASHED").length;

      const mapped: ArenaRoundState = {
        roundId: r.roundId,
        status: r.settled ? "SETTLED" : existingRound?.status === "REVEALED" && !this.liveArenaMode ? "REVEALED" : "SEALED",
        targetCommitment: r.targetCommitment,
        claimedModelId: r.claimedModelId,
        roundCategory: resolvedCategory,
        ...(resolvedZdrPolicy ? { claimedZdrPolicy: resolvedZdrPolicy } : {}),
        bondEth: r.bondEth,
        bountyPoolHbar: Number(r.bountyEth) || 0,
        bountyEth: r.bountyEth,
        commitDeadlineSec: r.commitDeadlineSec,
        bondedCount,
        liveMode: true,
        ...(isSameAsActive && existingRound?.openTxHash
          ? { openTxHash: existingRound.openTxHash }
          : preimage?.openTxHash
            ? { openTxHash: preimage.openTxHash }
            : {}),
        ...(isSameAsActive && existingRound?.settleTxHash
          ? { settleTxHash: existingRound.settleTxHash }
          : {}),
        ...(isSameAsActive && existingRound?.claimTxHash
          ? { claimTxHash: existingRound.claimTxHash }
          : {}),
        revealedTargetEns,
        revealedEndpoint: null,
        groundTruthVerdict: consensus,
        settlementNote: r.settled
          ? existingRound?.settlementNote ??
            `Settled on ${consensus ?? "CONSENSUS"} for ${revealedTargetEns ?? "revealed target"} (${winnerCount} rewarded, ${slashedCount} slashed).`
          : existingRound?.settlementNote ?? null,
        entries,
      };

      if (isSameAsActive) {
        this.arenaRound = {
          ...this.arenaRound,
          ...mapped,
          entries: entries.length >= this.arenaRound.entries.length ? entries : this.arenaRound.entries,
        };
      }

      return mapped;
    });

    this.arenaRounds = mappedRounds;
  }

  async postArenaBond(
    auditorEns = "your-agent.auditors.assay.eth",
    verifierTool = "assay-prefill-cli",
    txHash?: string,
  ): Promise<{
    arenaRound: ArenaRoundState;
    leaderboard: AuditorLeaderboardRow[];
    hcsMessage: HcsLedgerMessage;
  }> {
    const cleanAuditor = auditorEns.trim() || "your-agent.auditors.assay.eth";
    const cleanTool = verifierTool.trim() || "assay-prefill-cli";
    const cleanTxHash = txHash?.trim() || undefined;

    if (this.arenaRound.status === "SETTLED") {
      throw new Error("Round already settled");
    }

    const preimage = this.sealedRounds[this.arenaRound.roundId];

    const hcsMessage = await this.ledger.recordArenaEvent(
      "ARENA_BOND",
      `${cleanAuditor} staked ${this.arenaRound.bondEth} ETH (${cleanTool}) for Round #${this.arenaRound.roundId}`,
      {
        roundId: this.arenaRound.roundId,
        auditorEns: cleanAuditor,
        toolTag: cleanTool,
        bondEth: this.arenaRound.bondEth,
        ...(cleanTxHash ? { txHash: cleanTxHash } : {}),
      },
    );

    if (!this.liveArenaMode) {
      this.arenaRound.status = "REVEALED";
      this.arenaRound.revealedTargetEns = preimage?.targetEns ?? TARGET_PROVIDER_ENS;
      this.arenaRound.revealedEndpoint = preimage?.endpointUrl ?? TARGET_ENDPOINT_URL;
    } else {
      // Never leak hidden target in shared live state before settlement.
      this.arenaRound.status = "SEALED";
      this.arenaRound.revealedTargetEns = null;
      this.arenaRound.revealedEndpoint = null;
    }

    const existingEntry = this.arenaRound.entries.find(
      (e) => e.auditorEns === cleanAuditor,
    );
    if (existingEntry) {
      existingEntry.toolTag = cleanTool;
      existingEntry.status = "BONDED";
      if (cleanTxHash) existingEntry.txHash = cleanTxHash;
    } else {
      this.arenaRound.entries.push({
        auditorEns: cleanAuditor,
        toolTag: cleanTool,
        status: "BONDED",
        verdict: null,
        latencyMs: 280,
        payoutHbar: 0,
        ...(cleanTxHash ? { txHash: cleanTxHash } : {}),
      });
    }

    const existingLeader = this.leaderboard.find(
      (r) => r.auditorEns === cleanAuditor,
    );
    if (existingLeader) {
      existingLeader.toolTag = cleanTool;
      existingLeader.lastRoundStatus = "BONDED";
      if (this.liveArenaMode && !existingEntry) {
        existingLeader.roundsEntered += 1;
      }
    } else {
      this.leaderboard.push({
        auditorEns: cleanAuditor,
        toolTag: cleanTool,
        roundsEntered: 1,
        accurateVerdicts: 0,
        slashedCount: 0,
        accuracyPct: 0,
        x402RoyaltiesHbar: 0,
        earnedHbar: 0,
        lastRoundStatus: "BONDED",
      });
    }

    return {
      arenaRound: this.arenaRound,
      leaderboard: this.leaderboard,
      hcsMessage,
    };
  }

  async submitArenaVerdict(params: {
    auditorEns?: string;
    verifierTool?: string;
    verdict?: ArenaVerdict;
    useAssayCli?: boolean;
    txHash?: string;
    deferSettlement?: boolean;
  }): Promise<{
    arenaRound: ArenaRoundState;
    leaderboard: AuditorLeaderboardRow[];
    hcsMessage: HcsLedgerMessage;
  }> {
    const cleanAuditor =
      params.auditorEns?.trim() || "your-agent.auditors.assay.eth";
    const cleanTool =
      params.verifierTool?.trim() ||
      (params.useAssayCli !== false ? "assay-prefill-cli" : "byo-custom-agent");

    if (this.arenaRound.status === "SETTLED") {
      throw new Error("Round already settled");
    }

    const alreadyBonded = this.arenaRound.entries.some(
      (e) => e.auditorEns.toLowerCase() === cleanAuditor.toLowerCase(),
    );
    if (!alreadyBonded) {
      if (this.liveArenaMode) {
        throw new Error(`Auditor ${cleanAuditor} must bond on-chain before submitting a verdict`);
      }
      await this.postArenaBond(cleanAuditor, cleanTool, params.txHash);
    }

    const shouldDefer = params.deferSettlement ?? this.liveArenaMode;
    if (shouldDefer) {
      const verdict = params.verdict ?? "QUANT_DRIFT";
      const entry = this.arenaRound.entries.find(
        (e) => e.auditorEns === cleanAuditor,
      );
      if (entry) {
        entry.toolTag = cleanTool;
        entry.verdict = verdict;
        if (params.txHash?.trim()) entry.txHash = params.txHash.trim();
      }
      const hcsMessage = await this.ledger.recordArenaEvent(
        "ARENA_BOND",
        `${cleanAuditor} submitted on-chain verdict ${verdict} (${cleanTool}) for Round #${this.arenaRound.roundId}`,
        {
          roundId: this.arenaRound.roundId,
          auditorEns: cleanAuditor,
          verdict,
          toolTag: cleanTool,
          ...(params.txHash?.trim() ? { txHash: params.txHash.trim() } : {}),
        },
      );
      return {
        arenaRound: this.arenaRound,
        leaderboard: this.leaderboard,
        hcsMessage,
      };
    }

    const useAssayCli = params.useAssayCli ?? true;
    let submittedVerdict: ArenaVerdict;
    let latencyMs = 265;

    if (useAssayCli) {
      const started = Date.now();
      const probeRes = await this.runMysteryShopperProbe(TARGET_PROVIDER_ENS);
      latencyMs = Math.max(31, Date.now() - started);
      const rawVerdict = probeRes.envelope.scorecard.verdict;
      submittedVerdict =
        rawVerdict === "CONSISTENT" ||
        rawVerdict === "QUANT_DRIFT" ||
        rawVerdict === "MODEL_SWAP"
          ? rawVerdict
          : "QUANT_DRIFT";
    } else {
      submittedVerdict = params.verdict ?? "QUANT_DRIFT";
      const targetScorecard = scoreEvidenceBundle(
        this.bundles[TARGET_PROVIDER_ENS],
      );
      if (!this.scorecards[TARGET_PROVIDER_ENS] && targetScorecard) {
        await this.runMysteryShopperProbe(TARGET_PROVIDER_ENS);
      }
    }

    const actorEntry = this.arenaRound.entries.find(
      (e) => e.auditorEns === cleanAuditor,
    );
    if (actorEntry) {
      actorEntry.toolTag = cleanTool;
      actorEntry.verdict = submittedVerdict;
      actorEntry.latencyMs = latencyMs;
      if (params.txHash?.trim()) actorEntry.txHash = params.txHash.trim();
    }

    return this.finalizeRoundSettlement("QUANT_DRIFT");
  }

  async settleLiveArenaRound(params: {
    roundId?: number;
    groundTruthVerdict: ArenaVerdict;
    txHash?: string;
  }): Promise<{
    arenaRound: ArenaRoundState;
    leaderboard: AuditorLeaderboardRow[];
    hcsMessage: HcsLedgerMessage;
  }> {
    if (
      typeof params.roundId === "number" &&
      params.roundId !== this.arenaRound.roundId
    ) {
      throw new Error(
        `Active round is #${this.arenaRound.roundId}, cannot settle #${params.roundId}`,
      );
    }
    if (this.arenaRound.status === "SETTLED") {
      throw new Error("Round already settled");
    }
    const preimage = this.sealedRounds[this.arenaRound.roundId];
    if (preimage) {
      this.arenaRound.revealedTargetEns = preimage.targetEns;
      this.arenaRound.revealedEndpoint = preimage.endpointUrl;
    }
    if (params.txHash?.trim()) {
      this.arenaRound.settleTxHash = params.txHash.trim();
    }
    return this.finalizeRoundSettlement(params.groundTruthVerdict);
  }

  private async finalizeRoundSettlement(groundTruth: ArenaVerdict): Promise<{
    arenaRound: ArenaRoundState;
    leaderboard: AuditorLeaderboardRow[];
    hcsMessage: HcsLedgerMessage;
  }> {
    const winners = this.arenaRound.entries.filter(
      (e) => e.verdict === groundTruth,
    );
    const slashed = this.arenaRound.entries.filter(
      (e) => e.verdict !== groundTruth,
    );

    const bondNum = Number(this.arenaRound.bondEth) || 0.001;
    const basePool = this.liveArenaMode
      ? Number(this.arenaRound.bountyEth ?? this.arenaRound.bountyPoolHbar) || 0
      : this.arenaRound.bountyPoolHbar;
    const slashedPool = this.liveArenaMode
      ? slashed.length * bondNum
      : slashed.length * 8.0;
    const totalPool = basePool + slashedPool;
    const unitLabel = this.liveArenaMode ? "ETH" : "HBAR";
    const precision = this.liveArenaMode ? 4 : 2;
    const share =
      winners.length > 0
        ? Number((totalPool / winners.length).toFixed(precision))
        : 0;
    const royaltyHbar = !this.liveArenaMode && winners.length > 0 ? 1.5 : 0;

    for (const entry of this.arenaRound.entries) {
      const isWinner = entry.verdict === groundTruth;
      entry.status = isWinner ? "REWARDED" : "SLASHED";
      entry.payoutHbar = isWinner ? share : 0;

      const row = this.leaderboard.find((r) => r.auditorEns === entry.auditorEns);
      if (row) {
        const isPreseeded =
          entry.auditorEns === "sentinel.auditors.assay.eth" ||
          entry.auditorEns === "logit-hawk.eth" ||
          entry.auditorEns === "rubberstamp-bot.eth";
        if (!this.liveArenaMode && isPreseeded) {
          row.roundsEntered += 1;
        }
        if (isWinner) {
          row.accurateVerdicts += 1;
          row.x402RoyaltiesHbar = Number(
            (row.x402RoyaltiesHbar + royaltyHbar).toFixed(2),
          );
          row.earnedHbar = Number(
            (row.earnedHbar + share + royaltyHbar).toFixed(precision),
          );
          row.lastRoundStatus = "REWARDED";
        } else {
          row.slashedCount += 1;
          row.lastRoundStatus = "SLASHED";
        }
        row.accuracyPct = Number(
          ((row.accurateVerdicts / Math.max(1, row.roundsEntered)) * 100).toFixed(1),
        );
      }
    }

    this.leaderboard.sort((a, b) => b.earnedHbar - a.earnedHbar);

    const slashedNames = slashed.map((s) => s.auditorEns).join(", ") || "none";
    const hcsMessage = await this.ledger.recordArenaEvent(
      "ARENA_SETTLE",
      `Round #${this.arenaRound.roundId} settled (${groundTruth}): ${winners.length} rewarded (+${share.toFixed(precision)} ${unitLabel}), slashed: ${slashedNames}`,
      {
        roundId: this.arenaRound.roundId,
        groundTruthVerdict: groundTruth,
        winnerCount: winners.length,
        slashedCount: slashed.length,
        share,
        ...(this.arenaRound.settleTxHash
          ? { txHash: this.arenaRound.settleTxHash }
          : {}),
      },
    );

    this.arenaRound.status = "SETTLED";
    this.arenaRound.groundTruthVerdict = groundTruth;
    this.arenaRound.settlementNote = `Settled on ${groundTruth}: ${winners.length} accurate auditors split ${totalPool.toFixed(precision)} ${unitLabel} (${share.toFixed(precision)} ${unitLabel} each${royaltyHbar > 0 ? " + 1.50 HBAR x402 royalties" : ""}). Slashed: ${slashedNames}.`;

    return {
      arenaRound: this.arenaRound,
      leaderboard: this.leaderboard,
      hcsMessage,
    };
  }

  recordClaimTx(txHash: string): ArenaRoundState {
    this.arenaRound.claimTxHash = txHash.trim();
    return this.arenaRound;
  }

  resetArenaRound(): {
    arenaRound: ArenaRoundState;
    leaderboard: AuditorLeaderboardRow[];
  } {
    if (this.liveArenaMode) {
      throw new Error("Cannot reset live mainnet rounds; open a new round on-chain");
    }
    this.arenaRound = createInitialArenaRound();
    this.leaderboard = createInitialLeaderboard();
    return {
      arenaRound: this.arenaRound,
      leaderboard: this.leaderboard,
    };
  }

  async runMysteryShopperProbe(
    providerEns: string,
  ): Promise<{
    envelope: SignedScorecardEnvelope;
    hcsMessage: HcsLedgerMessage;
    escrow: ProviderEscrowView;
    viralCard: ViralReceiptCard;
  }> {
    if (!this.simulateMode) {
      throw new Error(
        "Live x402 settlement requires a verified HTTP 402 payment facilitator; simulated x402 settlement is disabled in live mode",
      );
    }
    const bundle = this.bundles[providerEns];
    if (!bundle) {
      throw new Error(`Unknown provider ENS: ${providerEns}`);
    }

    // 1. Outbound HTTP 402 probe payment via Hedera x402
    const node = this.ensFleet[providerEns];
    const payTo = node?.textRecords["assay.hedera.account"] ?? "0.0.5004101";
    const challenge = buildHederaX402Challenge({
      payTo,
      amountHbar: 0.05,
      memo: `assay-probe:${providerEns}`,
    });
    const receipt = simulateX402Settlement(challenge);

    await this.ledger.recordPnL({
      id: `probe-${Date.now()}`,
      kind: "PROBE_EXPENSE",
      counterparty: providerEns,
      amountHbar: -receipt.amountHbar,
      x402TxId: receipt.x402TxId,
      timestamp: Date.now(),
    });

    // 2. Score prefill logprob trace against claimed model
    const scorecard = scoreEvidenceBundle(bundle, {
      prevScorecardSha256: this.prevScorecardSha,
    });
    const { scorecardSha256, signatureHex } = signScorecardEd25519(
      scorecard,
      this.edKeys.privateKeyPem,
    );
    const attestation = buildEip712Attestation(scorecard, scorecardSha256);
    const eip712 = await signScorecardEip712(
      attestation,
      this.evmAuditorKey,
    );

    const envelope: SignedScorecardEnvelope = {
      scorecard,
      scorecardSha256,
      ed25519Signature: signatureHex,
      ed25519PublicKeyPem: this.edKeys.publicKeyPem,
      eip712Attestation: attestation,
      eip712Signature: eip712.signature,
      eip712Signer: eip712.signer,
    };

    // 3. Publish scorecard to Hedera HCS
    const hcsMessage = await this.ledger.publishScorecard(envelope);
    this.prevScorecardSha = scorecardSha256;
    this.scorecards[providerEns] = envelope;

    // 4. Update ENSv2 ROLE_SET_TEXT pointers
    if (node) {
      const { updated } = applyScorecardToEnsNode(node, envelope);
      this.ensFleet[providerEns] = updated;
    }

    // 5. Trigger Bloxchain AccountBlox watchdog on cheat or release on consistent
    const currentEscrow = this.escrows[providerEns];
    if (currentEscrow) {
      this.escrows[providerEns] = evaluateWatchdogAction(currentEscrow, envelope);
    }

    // 6. Generate X viral receipt card (labeled as simulated demo fixture in simulation mode)
    const viralCard = buildViralReceiptCard(scorecard, hcsMessage.mirrorNodeUrl, {
      simulated: this.simulateMode,
    });
    this.viralCards[providerEns] = viralCard;

    return {
      envelope,
      hcsMessage,
      escrow: this.escrows[providerEns],
      viralCard,
    };
  }

  async buyCachedScorecard(
    providerEns: string,
    buyerAgent = "treasury-bot.buyers.assay.eth",
  ): Promise<{
    envelope: SignedScorecardEnvelope;
    x402TxId: string;
    pnlSummary: PnLSummary;
  }> {
    if (!this.simulateMode) {
      throw new Error(
        "Live x402 settlement requires a verified HTTP 402 payment facilitator; simulated x402 settlement is disabled in live mode",
      );
    }
    let envelope = this.scorecards[providerEns];
    if (!envelope) {
      const res = await this.runMysteryShopperProbe(providerEns);
      envelope = res.envelope;
    }

    const challenge = buildHederaX402Challenge({
      payTo: "0.0.5004001",
      amountHbar: 0.02,
      memo: `assay-scorecard:${providerEns}`,
    });
    const receipt = simulateX402Settlement(challenge);

    await this.ledger.recordPnL({
      id: `sale-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      kind: "SCORECARD_SALE",
      counterparty: `${buyerAgent} -> ${providerEns}`,
      amountHbar: receipt.amountHbar,
      x402TxId: receipt.x402TxId,
      timestamp: Date.now(),
    });

    return {
      envelope,
      x402TxId: receipt.x402TxId,
      pnlSummary: this.ledger.getPnLSummary(),
    };
  }

  exportSnapshot(): AssayClearinghouseSnapshot {
    return {
      prevScorecardSha: this.prevScorecardSha,
      scorecards: { ...this.scorecards },
      viralCards: { ...this.viralCards },
      ensFleet: { ...this.ensFleet },
      escrows: { ...this.escrows },
      arenaRound: this.arenaRound,
      leaderboard: [...this.leaderboard],
      ledger: this.ledger.exportLedger(),
      sealedRounds: { ...this.sealedRounds },
    };
  }

  hydrateSnapshot(snapshot: Partial<AssayClearinghouseSnapshot>): void {
    if (snapshot.prevScorecardSha) {
      this.prevScorecardSha = snapshot.prevScorecardSha;
    }
    if (snapshot.scorecards) this.scorecards = { ...snapshot.scorecards };
    if (snapshot.viralCards) this.viralCards = { ...snapshot.viralCards };
    if (snapshot.ensFleet) this.ensFleet = { ...snapshot.ensFleet };
    if (snapshot.escrows) this.escrows = { ...snapshot.escrows };
    if (snapshot.arenaRound) this.arenaRound = snapshot.arenaRound;
    if (Array.isArray(snapshot.leaderboard)) {
      this.leaderboard = [...snapshot.leaderboard];
    }
    if (snapshot.sealedRounds) {
      this.sealedRounds = { ...snapshot.sealedRounds };
    }
    if (snapshot.ledger) {
      this.ledger.hydrateLedger(snapshot.ledger);
    }
  }

  getState(): AssayClearinghouseState {
    const ledgerStatus = this.ledger.getStatus();
    const rawChainId = Number(process.env.NEXT_PUBLIC_ASSAY_CHAIN_ID ?? 8453);
    const evmChainId = Number.isFinite(rawChainId) && rawChainId > 0 ? rawChainId : 8453;
    const arenaAddress =
      process.env.NEXT_PUBLIC_ASSAY_ARENA_ADDRESS?.trim() || null;
    const escrowGuardAddress =
      process.env.NEXT_PUBLIC_ASSAY_ESCROW_GUARD_ADDRESS?.trim() ||
      process.env.ASSAY_ESCROW_GUARD_ADDRESS?.trim() ||
      null;

    return {
      auditorEns: "shopper-1.auditors.assay.eth",
      simulateMode: this.simulateMode,
      runtimeStatus: {
        mode: !ledgerStatus.simulate && ledgerStatus.hederaConnected ? "live" : "simulation",
        evmChainId,
        evmChainName: resolveEvmChainName(evmChainId),
        hederaNetwork: ledgerStatus.network,
        hederaConnected: ledgerStatus.hederaConnected,
        scorecardTopicId: ledgerStatus.scorecardTopicId,
        pnlTopicId: ledgerStatus.pnlTopicId,
        arenaAddress,
        escrowGuardAddress:
          escrowGuardAddress && escrowGuardAddress !== "0x0000000000000000000000000000000000000000"
            ? escrowGuardAddress
            : null,
      },
      providers: Object.keys(this.bundles),
      bundles: this.bundles,
      scorecards: this.scorecards,
      viralCards: this.viralCards,
      ensFleet: this.ensFleet,
      escrows: this.escrows,
      bloxchainPolicy: getAssayBloxchainPolicy(),
      hcsMessages: this.ledger.messages,
      pnlSummary: this.ledger.getPnLSummary(),
      arenaRound: this.arenaRound,
      arenaRounds:
        this.arenaRounds.length > 0 ? this.arenaRounds : [this.arenaRound],
      leaderboard: this.leaderboard,
    };
  }
}
