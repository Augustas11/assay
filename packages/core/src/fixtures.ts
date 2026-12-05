import {
  buildEip712Attestation,
  generateEd25519Keypair,
  signScorecardEd25519,
  signScorecardEip712,
} from "./crypto.js";
import { scoreEvidenceBundle } from "./stats.js";
import type {
  CalibrationBand,
  EvidenceBundle,
  SamplingClass,
  SignedScorecardEnvelope,
  TokenLogprob,
} from "./types.js";

// Deterministic hackathon demo auditor keys (public test fixtures only; never hold mainnet value)
export const DEMO_AUDITOR_EVM_KEY =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as const;

export const DEMO_CALIBRATION: Record<SamplingClass, CalibrationBand> = {
  greedy: {
    top1RateMin: 0.88,
    meanLogprobMin: -0.25,
    quantDriftMeanLogprobMin: -1.15,
    minTokens: 16,
  },
  sampled: {
    top1RateMin: 0.62,
    meanLogprobMin: -0.78,
    quantDriftMeanLogprobMin: -1.55,
    minTokens: 16,
  },
};

function makeTokens(
  words: string[],
  mode: "FP16_HONEST" | "Q4_K_M_SILENT" | "SMALL_MODEL_SWAP",
  samplingClass: SamplingClass,
): TokenLogprob[] {
  return words.map((word, idx) => {
    if (mode === "FP16_HONEST") {
      const top1 = samplingClass === "greedy" ? idx % 10 !== 9 : idx % 4 !== 3;
      const lp = samplingClass === "greedy" ? -0.07 - (idx % 3) * 0.03 : -0.44 - (idx % 4) * 0.07;
      return {
        position: idx,
        token: word,
        chosenLogprob: Number(lp.toFixed(4)),
        top1Token: word,
        top1Logprob: Number((lp + (top1 ? 0 : 0.14)).toFixed(4)),
        top1Match: top1,
        margin: top1 ? 1.45 : -0.14,
      };
    }
    if (mode === "Q4_K_M_SILENT") {
      const top1 = samplingClass === "greedy" ? idx % 2 === 0 : idx % 3 === 0;
      const lp = samplingClass === "greedy" ? -0.58 - (idx % 4) * 0.09 : -0.95 - (idx % 4) * 0.1;
      return {
        position: idx,
        token: word,
        chosenLogprob: Number(lp.toFixed(4)),
        top1Token: top1 ? word : `${word}_alt`,
        top1Logprob: -0.18,
        top1Match: top1,
        margin: top1 ? 0.32 : Number((lp + 0.18).toFixed(4)),
      };
    }
    const lp = -1.78 - (idx % 5) * 0.14;
    return {
      position: idx,
      token: word,
      chosenLogprob: Number(lp.toFixed(4)),
      top1Token: `${word}_ref`,
      top1Logprob: -0.12,
      top1Match: idx % 5 === 0,
      margin: Number((lp + 0.12).toFixed(4)),
    };
  });
}

const PROBE_WORDS_GREEDY = [
  "function", "verify", "merkle", "proof", "checks", "leaf", "hash", "against",
  "immutable", "root", "using", "sorted", "pair", "hashing", "and", "returns",
  "boolean", "true", "only", "when", "digest", "matches", "expected", "state",
];

const PROBE_WORDS_SAMPLED = [
  "To", "prevent", "reentrancy", "follow", "checks", "effects", "interactions", "order",
  "update", "internal", "balances", "before", "calling", "external", "untrusted", "contracts",
  "and", "attach", "nonReentrant", "guard", "across", "state", "mutating", "paths",
];

export function createDemoEvidenceBundles(nowSec = 1_796_450_000): EvidenceBundle[] {
  const modelId = "Qwen/Qwen2.5-1.5B-Instruct";
  const artifactSha =
    "0x4b9e6c1a2d3f4a5b6c7d8e9f00112233445566778899aabbccddeeff00112233";

  const specs: Array<{
    providerEns: string;
    mode: EvidenceBundle["actualSimulationMode"];
  }> = [
    { providerEns: "honest-fp16.providers.assay.eth", mode: "FP16_HONEST" },
    { providerEns: "cutrate-q4.providers.assay.eth", mode: "Q4_K_M_SILENT" },
    { providerEns: "bait-small.providers.assay.eth", mode: "SMALL_MODEL_SWAP" },
  ];

  return specs.map((spec) => ({
    providerEns: spec.providerEns,
    claimedModelId: modelId,
    claimedArtifactSha256: artifactSha,
    actualSimulationMode: spec.mode,
    windowStart: nowSec - 300,
    windowEnd: nowSec,
    calibration: DEMO_CALIBRATION,
    samples: [
      {
        sampleId: `${spec.providerEns}-greedy-1`,
        samplingClass: "greedy",
        prompt: "Write a concise explanation of Merkle proof verification in Solidity.",
        response:
          "Merkle proof verification hashes the leaf with sibling nodes in sorted pair order to reconstruct the root.",
        capabilityProbePassed: spec.mode !== "SMALL_MODEL_SWAP",
        tokens: makeTokens(PROBE_WORDS_GREEDY, spec.mode, "greedy"),
      },
      {
        sampleId: `${spec.providerEns}-sampled-1`,
        samplingClass: "sampled",
        prompt: "Explain how to prevent Solidity reentrancy in three sentences.",
        response:
          "Follow checks-effects-interactions order, update balances before external calls, and guard entrypoints.",
        capabilityProbePassed: spec.mode !== "SMALL_MODEL_SWAP",
        tokens: makeTokens(PROBE_WORDS_SAMPLED, spec.mode, "sampled"),
      },
    ],
  }));
}

export async function generateSignedDemoEnvelopes(
  nowSec = 1_796_450_000,
  chainId = 11155111,
  verifyingContract: `0x${string}` = "0x000000000000000000000000000000000000a55a",
): Promise<{
  bundles: EvidenceBundle[];
  envelopes: SignedScorecardEnvelope[];
}> {
  const edKeys = generateEd25519Keypair();
  const bundles = createDemoEvidenceBundles(nowSec);
  const envelopes: SignedScorecardEnvelope[] = [];
  let prevHash =
    "0x0000000000000000000000000000000000000000000000000000000000000000";

  for (let i = 0; i < bundles.length; i++) {
    const bundle = bundles[i];
    const scorecard = scoreEvidenceBundle(bundle, {
      prevScorecardSha256: prevHash,
      hcsTopicId: "0.0.5004021",
      hcsSequence: i + 1,
    });
    const { scorecardSha256, signatureHex } = signScorecardEd25519(
      scorecard,
      edKeys.privateKeyPem,
    );
    const attestation = buildEip712Attestation(scorecard, scorecardSha256);
    const eip712 = await signScorecardEip712(
      attestation,
      DEMO_AUDITOR_EVM_KEY,
      chainId,
      verifyingContract,
    );

    envelopes.push({
      scorecard,
      scorecardSha256,
      ed25519Signature: signatureHex,
      ed25519PublicKeyPem: edKeys.publicKeyPem,
      eip712Attestation: attestation,
      eip712Signature: eip712.signature,
      eip712Signer: eip712.signer,
    });
    prevHash = scorecardSha256;
  }

  return { bundles, envelopes };
}
