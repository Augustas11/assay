import { canonicalizeJson, sha256Hex, verifyScorecardEd25519 } from "./crypto.js";
import type {
  Aip3VerificationClaims,
  AssayScorecard,
  AuditVerdict,
  ClassMetrics,
  EvidenceBundle,
  SamplingClass,
  ViralReceiptCard,
} from "./types.js";

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function round6(val: number): number {
  return Math.round(val * 1_000_000) / 1_000_000;
}

export function scoreEvidenceBundle(
  bundle: EvidenceBundle,
  options: {
    auditorId?: string;
    prevScorecardSha256?: string;
    hcsTopicId?: string;
    hcsSequence?: number;
    verificationMode?: AssayScorecard["verificationMode"];
    referenceHashSha256?: string;
    referenceAgreementRate?: number;
    referenceSelfAgreement?: number;
    probeProfile?: AssayScorecard["probeProfile"];
    binomialPValue?: number;
    selfDisagreementUpper99?: number;
    targetDisagreementRate?: number;
    promptBloatDetected?: boolean;
    auditSeed?: number;
    probeIds?: string[];
  } = {},
): AssayScorecard {
  const byClass: Partial<Record<SamplingClass, ClassMetrics>> = {};
  let totalTokens = 0;
  let totalTop1Matches = 0;
  let totalLogprobSum = 0;
  const allMargins: number[] = [];
  let capabilityPassedCount = 0;

  for (const sClass of ["greedy", "sampled"] as SamplingClass[]) {
    const group = bundle.samples.filter((s) => s.samplingClass === sClass);
    if (group.length === 0) continue;

    let classTokens = 0;
    let classTop1 = 0;
    let classLogprob = 0;
    const classMargins: number[] = [];
    let classCapPass = 0;

    for (const sample of group) {
      if (sample.capabilityProbePassed) classCapPass += 1;
      for (const tok of sample.tokens) {
        classTokens += 1;
        if (tok.top1Match) classTop1 += 1;
        classLogprob += tok.chosenLogprob;
        classMargins.push(tok.margin);
      }
    }

    byClass[sClass] = {
      sampleCount: group.length,
      tokenCount: classTokens,
      top1Rate: classTokens > 0 ? round6(classTop1 / classTokens) : 0,
      meanLogprob: classTokens > 0 ? round6(classLogprob / classTokens) : 0,
      medianMargin: round6(median(classMargins)),
      capabilityPassRate: round6(classCapPass / group.length),
    };

    totalTokens += classTokens;
    totalTop1Matches += classTop1;
    totalLogprobSum += classLogprob;
    allMargins.push(...classMargins);
    capabilityPassedCount += classCapPass;
  }

  const overallTop1Rate = totalTokens > 0 ? round6(totalTop1Matches / totalTokens) : 0;
  const overallMeanLogprob = totalTokens > 0 ? round6(totalLogprobSum / totalTokens) : 0;
  const overallMedianMargin = round6(median(allMargins));
  const capabilityProbePassed =
    bundle.samples.length > 0 && capabilityPassedCount === bundle.samples.length;

  let verdict: AuditVerdict = "CONSISTENT";
  let insufficient = false;
  let quantDrift = false;
  let modelSwap = false;

  for (const sClass of Object.keys(byClass) as SamplingClass[]) {
    const metrics = byClass[sClass];
    const band = bundle.calibration[sClass];
    if (!metrics || !band) continue;
    if (metrics.tokenCount < band.minTokens) {
      insufficient = true;
      continue;
    }
    if (metrics.meanLogprob < band.quantDriftMeanLogprobMin) {
      modelSwap = true;
    } else if (
      metrics.top1Rate < band.top1RateMin ||
      metrics.meanLogprob < band.meanLogprobMin
    ) {
      quantDrift = true;
    }
  }

  if (bundle.samples.length > 0 && !capabilityProbePassed) {
    verdict = "MODEL_SWAP";
  } else if (totalTokens === 0) {
    verdict = "INSUFFICIENT_SAMPLES";
  } else if (modelSwap) {
    verdict = "MODEL_SWAP";
  } else if (quantDrift) {
    verdict = "QUANT_DRIFT";
  } else if (insufficient) {
    verdict = "INSUFFICIENT_SAMPLES";
  }

  const evidenceSha256 = sha256Hex(canonicalizeJson(bundle.samples));

  return {
    format: "assay.scorecard.v1",
    auditorId: options.auditorId ?? "shopper-1.auditors.assay.eth",
    providerEns: bundle.providerEns,
    claimedModelId: bundle.claimedModelId,
    artifactSha256: bundle.claimedArtifactSha256,
    windowStart: bundle.windowStart,
    windowEnd: bundle.windowEnd,
    verdict,
    capabilityProbePassed,
    overallTop1Rate,
    overallMeanLogprob,
    overallMedianMargin,
    byClass,
    evidenceSha256,
    prevScorecardSha256:
      options.prevScorecardSha256 ??
      "0x0000000000000000000000000000000000000000000000000000000000000000",
    hcsTopicId: options.hcsTopicId ?? "0.0.5004021",
    hcsSequence: options.hcsSequence ?? 1,
    ...(options.verificationMode ? { verificationMode: options.verificationMode } : {}),
    ...(options.referenceHashSha256 ? { referenceHashSha256: options.referenceHashSha256 } : {}),
    ...(typeof options.referenceAgreementRate === "number"
      ? { referenceAgreementRate: options.referenceAgreementRate }
      : {}),
    ...(typeof options.referenceSelfAgreement === "number"
      ? { referenceSelfAgreement: options.referenceSelfAgreement }
      : {}),
    ...(options.probeProfile ? { probeProfile: options.probeProfile } : {}),
    ...(typeof options.binomialPValue === "number"
      ? { binomialPValue: options.binomialPValue }
      : {}),
    ...(typeof options.selfDisagreementUpper99 === "number"
      ? { selfDisagreementUpper99: options.selfDisagreementUpper99 }
      : {}),
    ...(typeof options.targetDisagreementRate === "number"
      ? { targetDisagreementRate: options.targetDisagreementRate }
      : {}),
    ...(typeof options.promptBloatDetected === "boolean"
      ? { promptBloatDetected: options.promptBloatDetected }
      : {}),
    ...(typeof options.auditSeed === "number" ? { auditSeed: options.auditSeed } : {}),
    ...(Array.isArray(options.probeIds) ? { probeIds: options.probeIds } : {}),
  };
}

export function verifyStapledScorecard(
  scorecard: AssayScorecard,
  signatureHex: string,
  expectedPubkeyPem: string,
  expectedProviderEns: string,
  expectedModelId: string,
  nowSec = Math.floor(Date.now() / 1000),
  maxAgeSec = 7 * 86400,
): Aip3VerificationClaims {
  const reasons: string[] = [];
  const sigValid = verifyScorecardEd25519(scorecard, signatureHex, expectedPubkeyPem);
  if (!sigValid) reasons.push("Ed25519 JCS signature invalid");

  const bindingValid =
    scorecard.providerEns.toLowerCase() === expectedProviderEns.toLowerCase() &&
    scorecard.claimedModelId === expectedModelId;
  if (!bindingValid) reasons.push("Provider ENS or model binding mismatch");

  const freshValid =
    scorecard.windowStart <= scorecard.windowEnd &&
    scorecard.windowEnd <= nowSec + 300 &&
    nowSec <= scorecard.windowEnd + maxAgeSec;
  if (!freshValid) reasons.push("Scorecard freshness window invalid or expired");

  const consistentValid = scorecard.verdict === "CONSISTENT";
  if (!consistentValid) reasons.push(`Non-consistent verdict: ${scorecard.verdict}`);

  return {
    "audit.signature": sigValid,
    "audit.binding": bindingValid,
    "audit.fresh": freshValid,
    "audit.consistent": consistentValid,
    reasons,
  };
}

export function buildViralReceiptCard(
  scorecard: AssayScorecard,
  hcsProofUrl: string,
  options: { simulated?: boolean } = {},
): ViralReceiptCard {
  const capLabel = scorecard.capabilityProbePassed
    ? "PASS (100% trivia/coding)"
    : "FAIL";
  const top1Pct = (scorecard.overallTop1Rate * 100).toFixed(1);
  const logprobStr = `top1=${top1Pct}%, mean_logprob=${scorecard.overallMeanLogprob.toFixed(3)}`;
  const isSimulated = Boolean(
    options.simulated ||
      scorecard.hcsTopicId === "unanchored-local" ||
      !hcsProofUrl.trim(),
  );

  if (scorecard.verdict === "CONSISTENT") {
    const headline = `${isSimulated ? "[SIMULATED DEMO FIXTURE] " : ""}VERIFIED FULL-PRECISION: ${scorecard.providerEns}`;
    const postText = isSimulated
      ? [
          `[SIMULATED DEMO FIXTURE — no live payment, escrow freeze, or on-chain proof]`,
          `Assay demo fixture for ${scorecard.providerEns} (claiming ${scorecard.claimedModelId}).`,
          `Capability probe: ${capLabel}`,
          `Logprob purity: ${logprobStr} -> CONSISTENT`,
          `Simulated fixture replay only (no live escrow settlement or Hedera proof).`,
        ].join("\n")
      : [
          `Assay mystery-shopped ${scorecard.providerEns} (claiming ${scorecard.claimedModelId}) via @hedera x402.`,
          `Capability probe: ${capLabel}`,
          `Logprob purity: ${logprobStr} -> CONSISTENT`,
          `Buyer DAO escrow cleared automatically. Verify: ${hcsProofUrl}`,
        ].join("\n");
    return {
      headline,
      providerEns: scorecard.providerEns,
      verdict: scorecard.verdict,
      capabilityProbeStatus: capLabel,
      logprobSummary: logprobStr,
      hcsProofUrl: isSimulated ? "" : hcsProofUrl,
      postText,
    };
  }

  const cheatTag =
    scorecard.verdict === "QUANT_DRIFT"
      ? "silent 4-bit quantization (Q4_K_M)"
      : "cheaper model swap";
  const headline = `${isSimulated ? "[SIMULATED DEMO FIXTURE] " : ""}CAUGHT CHEATING (${scorecard.verdict}): ${scorecard.providerEns}`;
  const postText = isSimulated
    ? [
        `[SIMULATED DEMO FIXTURE — no live payment, escrow freeze, or on-chain proof]`,
        `Assay demo fixture for ${scorecard.providerEns}.`,
        `Standard capability check: ${capLabel} (missed the cheat!)`,
        `Logprob fingerprint: ${logprobStr} -> ${scorecard.verdict} (${cheatTag})`,
        `Simulated fixture replay only (no live payout freeze or Hedera proof).`,
      ].join("\n")
    : [
        `Assay mystery-shopped ${scorecard.providerEns} via x402.`,
        `Standard capability check: ${capLabel} (missed the cheat!)`,
        `Logprob fingerprint: ${logprobStr} -> ${scorecard.verdict} (${cheatTag})`,
        `Bloxchain AccountBlox froze payout & locked dispute escrow. Proof: ${hcsProofUrl}`,
      ].join("\n");

  return {
    headline,
    providerEns: scorecard.providerEns,
    verdict: scorecard.verdict,
    capabilityProbeStatus: capLabel,
    logprobSummary: logprobStr,
    hcsProofUrl: isSimulated ? "" : hcsProofUrl,
    postText,
  };
}
