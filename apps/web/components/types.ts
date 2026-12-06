export interface ReplayResult {
  durationMs: number;
  allPassed: boolean;
  checks: Array<{
    providerEns: string;
    capabilityProbePassed: boolean;
    verdict: string;
    recomputedTop1Rate: number;
    recomputedMeanLogprob: number;
    ed25519Valid: boolean;
    eip712Valid: boolean;
  }>;
}

export interface StateSnapshot {
  auditorEns: string;
  simulateMode: boolean;
  runtimeStatus?: {
    mode: "live" | "simulation";
    evmChainId: number;
    evmChainName: string;
    hederaNetwork: "hedera:mainnet" | "hedera:testnet";
    hederaConnected: boolean;
    scorecardTopicId: string;
    pnlTopicId: string;
    arenaAddress: string | null;
    escrowGuardAddress: string | null;
  };
  providers: string[];
  bundles: Record<
    string,
    {
      providerEns: string;
      claimedModelId: string;
      actualSimulationMode: string;
      samples: Array<{
        samplingClass: string;
        capabilityProbePassed: boolean;
        tokens: Array<{
          position: number;
          token: string;
          chosenLogprob: number;
          top1Match: boolean;
        }>;
      }>;
    }
  >;
  scorecards: Record<
    string,
    {
      scorecardSha256: string;
      ed25519Signature: string;
      eip712Signer: string;
      scorecard: {
        verdict: string;
        capabilityProbePassed: boolean;
        overallTop1Rate: number;
        overallMeanLogprob: number;
        hcsTopicId: string;
        hcsSequence: number;
      };
    }
  >;
  viralCards: Record<
    string,
    {
      headline: string;
      providerEns: string;
      verdict: string;
      capabilityProbeStatus: string;
      logprobSummary: string;
      hcsProofUrl: string;
      postText: string;
    }
  >;
  ensFleet: Record<
    string,
    {
      ensName: string;
      role: string;
      textRecords: Record<string, string>;
    }
  >;
  escrows: Record<
    string,
    {
      providerEns: string;
      escrowBalanceEth: string;
      queuedSettlementEth: string;
      status: string;
      timelockFloorSec: number;
      lastActionNote: string;
    }
  >;
  bloxchainPolicy: {
    accountTemplate: string;
    accountTemplateAddress: string;
    timelockFloorSec: number;
  };
  hcsMessages: Array<{
    topicId: string;
    sequence: number;
    kind: string;
    payloadSha256: string;
    summary: string;
    mirrorNodeUrl: string;
  }>;
  pnlSummary: {
    probeCount: number;
    scorecardSalesCount: number;
    probeSpendHbar: number;
    scorecardRevenueHbar: number;
    netProfitHbar: number;
    amortizationFactor: number;
  };
  arenaRound: {
    roundId: number;
    status: "SEALED" | "REVEALED" | "SETTLED";
    targetCommitment: string;
    claimedModelId: string;
    roundCategory?: "WEIGHT_PURITY" | "ZDR_RESELLER";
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
    groundTruthVerdict: "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP" | null;
    settlementNote: string | null;
    entries: Array<{
      auditorEns: string;
      toolTag: string;
      status: "BONDED" | "REWARDED" | "SLASHED";
      verdict: "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP" | null;
      latencyMs: number;
      payoutHbar: number;
      txHash?: string;
      scorecardSha256?: string;
      submittedAtSec?: number;
      hcsSequence?: number;
      hcsMirrorUrl?: string;
      bondEth?: string;
    }>;
  };
  arenaRounds?: Array<StateSnapshot["arenaRound"]>;
  leaderboard: Array<{
    auditorEns: string;
    toolTag: string;
    roundsEntered: number;
    accurateVerdicts: number;
    slashedCount: number;
    accuracyPct: number;
    x402RoyaltiesHbar: number;
    earnedHbar: number;
    lastRoundStatus: "BONDED" | "REWARDED" | "SLASHED" | "IDLE";
  }>;
}
