export type AuditVerdict =
  | "CONSISTENT"
  | "QUANT_DRIFT"
  | "MODEL_SWAP"
  | "INSUFFICIENT_SAMPLES";

export type SamplingClass = "greedy" | "sampled";

export interface TokenLogprob {
  position: number;
  token: string;
  chosenLogprob: number;
  top1Token: string;
  top1Logprob: number;
  top1Match: boolean;
  margin: number;
}

export interface SampleTrace {
  sampleId: string;
  samplingClass: SamplingClass;
  prompt: string;
  response: string;
  capabilityProbePassed: boolean;
  tokens: TokenLogprob[];
}

export interface CalibrationBand {
  top1RateMin: number;
  meanLogprobMin: number;
  quantDriftMeanLogprobMin: number;
  minTokens: number;
}

export interface EvidenceBundle {
  providerEns: string;
  claimedModelId: string;
  claimedArtifactSha256: string;
  actualSimulationMode: "FP16_HONEST" | "Q4_K_M_SILENT" | "SMALL_MODEL_SWAP";
  windowStart: number;
  windowEnd: number;
  calibration: Record<SamplingClass, CalibrationBand>;
  samples: SampleTrace[];
}

export interface ClassMetrics {
  sampleCount: number;
  tokenCount: number;
  top1Rate: number;
  meanLogprob: number;
  medianMargin: number;
  capabilityPassRate: number;
}

export interface AssayScorecard {
  format: "assay.scorecard.v1";
  auditorId: string;
  providerEns: string;
  claimedModelId: string;
  artifactSha256: string;
  windowStart: number;
  windowEnd: number;
  verdict: AuditVerdict;
  capabilityProbePassed: boolean;
  overallTop1Rate: number;
  overallMeanLogprob: number;
  overallMedianMargin: number;
  byClass: Partial<Record<SamplingClass, ClassMetrics>>;
  evidenceSha256: string;
  prevScorecardSha256: string;
  hcsTopicId: string;
  hcsSequence: number;
  verificationMode?: "REFERENCE_PREFILL" | "REFERENCE_DIFFERENTIAL" | "UNANCHORED_PREFLIGHT";
  referenceHashSha256?: string;
  referenceAgreementRate?: number;
  referenceSelfAgreement?: number;
  probeProfile?: "fast" | "contrast" | "deep";
  binomialPValue?: number;
  selfDisagreementUpper99?: number;
  targetDisagreementRate?: number;
  promptBloatDetected?: boolean;
  auditSeed?: number;
  probeIds?: string[];
}

export interface AssayEip712Attestation {
  providerEnsNode: `0x${string}`;
  modelIdHash: `0x${string}`;
  artifactSha256: `0x${string}`;
  top1RateBps: number;
  meanLogprobScaled: number;
  verdict: number; // 1=CONSISTENT, 2=QUANT_DRIFT, 3=MODEL_SWAP
  hcsTopicId: string;
  hcsSeq: bigint;
  scorecardSha256: `0x${string}`;
  windowEnd: bigint;
}

export interface SignedScorecardEnvelope {
  scorecard: AssayScorecard;
  scorecardSha256: `0x${string}`;
  ed25519Signature: string;
  ed25519PublicKeyPem: string;
  eip712Attestation: AssayEip712Attestation;
  eip712Signature: `0x${string}`;
  eip712Signer: `0x${string}`;
}

export interface Aip3VerificationClaims {
  "audit.signature": boolean;
  "audit.binding": boolean;
  "audit.fresh": boolean;
  "audit.consistent": boolean;
  reasons: string[];
}

export interface PnLRecord {
  id: string;
  kind: "PROBE_EXPENSE" | "SCORECARD_SALE" | "ON_DEMAND_AUDIT";
  counterparty: string;
  amountHbar: number;
  x402TxId: string;
  hcsSequence: number;
  timestamp: number;
}

export interface ViralReceiptCard {
  headline: string;
  providerEns: string;
  verdict: AuditVerdict;
  capabilityProbeStatus: string;
  logprobSummary: string;
  hcsProofUrl: string;
  postText: string;
}
