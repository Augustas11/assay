#!/usr/bin/env node
import { verifyScorecardEd25519, verifyScorecardEip712 } from "./crypto.js";
import { generateSignedDemoEnvelopes } from "./fixtures.js";
import { scoreEvidenceBundle, verifyStapledScorecard } from "./stats.js";

export interface ReplayCheckResult {
  providerEns: string;
  capabilityProbePassed: boolean;
  verdict: string;
  recomputedTop1Rate: number;
  recomputedMeanLogprob: number;
  statsMatch: boolean;
  ed25519Valid: boolean;
  eip712Valid: boolean;
  aip3Claims: Record<string, unknown>;
}

export async function runDeterministicReplay(nowSec = 1_796_450_100): Promise<{
  durationMs: number;
  allPassed: boolean;
  checks: ReplayCheckResult[];
}> {
  const t0 = Date.now();
  const { bundles, envelopes } = await generateSignedDemoEnvelopes(nowSec - 100);
  const checks: ReplayCheckResult[] = [];

  for (let i = 0; i < bundles.length; i++) {
    const bundle = bundles[i];
    const env = envelopes[i];
    const recomputed = scoreEvidenceBundle(bundle, {
      prevScorecardSha256: env.scorecard.prevScorecardSha256,
      hcsTopicId: env.scorecard.hcsTopicId,
      hcsSequence: env.scorecard.hcsSequence,
    });

    const statsMatch =
      recomputed.verdict === env.scorecard.verdict &&
      recomputed.overallTop1Rate === env.scorecard.overallTop1Rate &&
      recomputed.overallMeanLogprob === env.scorecard.overallMeanLogprob &&
      recomputed.evidenceSha256 === env.scorecard.evidenceSha256;

    const ed25519Valid = verifyScorecardEd25519(
      env.scorecard,
      env.ed25519Signature,
      env.ed25519PublicKeyPem,
    );
    const eip712Valid = await verifyScorecardEip712(
      env.eip712Attestation,
      env.eip712Signature,
      env.eip712Signer,
    );
    const aip3Claims = verifyStapledScorecard(
      env.scorecard,
      env.ed25519Signature,
      env.ed25519PublicKeyPem,
      bundle.providerEns,
      bundle.claimedModelId,
      nowSec,
    );

    checks.push({
      providerEns: bundle.providerEns,
      capabilityProbePassed: env.scorecard.capabilityProbePassed,
      verdict: env.scorecard.verdict,
      recomputedTop1Rate: recomputed.overallTop1Rate,
      recomputedMeanLogprob: recomputed.overallMeanLogprob,
      statsMatch,
      ed25519Valid,
      eip712Valid,
      aip3Claims: { ...aip3Claims },
    });
  }

  const allPassed =
    checks.length === 3 &&
    checks.every((c) => c.statsMatch && c.ed25519Valid && c.eip712Valid) &&
    checks[0].verdict === "CONSISTENT" &&
    checks[1].verdict === "QUANT_DRIFT" &&
    checks[1].capabilityProbePassed === true &&
    checks[2].verdict === "MODEL_SWAP";

  return {
    durationMs: Date.now() - t0,
    allPassed,
    checks,
  };
}

const isCli =
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].endsWith("replay.js");

if (isCli) {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log("Usage: node packages/core/dist/replay.js [--mode replay]");
    process.exit(0);
  }
  const res = await runDeterministicReplay();
  console.log("=== ASSAY DETERMINISTIC REPLAY VERIFICATION ===");
  for (const c of res.checks) {
    console.log(
      `- ${c.providerEns}: verdict=${c.verdict} | capProbe=${c.capabilityProbePassed} | top1=${c.recomputedTop1Rate} | meanLp=${c.recomputedMeanLogprob} | ed25519=${c.ed25519Valid} | eip712=${c.eip712Valid}`,
    );
  }
  console.log(`Completed in ${res.durationMs}ms | allPassed=${res.allPassed}`);
  if (!res.allPassed) process.exit(1);
}
