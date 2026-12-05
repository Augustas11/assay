import { describe, expect, it } from "vitest";
import {
  buildViralReceiptCard,
  canonicalizeJson,
  createDemoEvidenceBundles,
  generateSignedDemoEnvelopes,
  scoreEvidenceBundle,
  verifyScorecardEd25519,
  verifyScorecardEip712,
  verifyStapledScorecard,
} from "../src/index.js";
import { runDeterministicReplay } from "../src/replay.js";

describe("@assay/core", () => {
  it("produces deterministic JCS hashes and valid Ed25519 + EIP-712 signatures", async () => {
    const { envelopes } = await generateSignedDemoEnvelopes(1_796_450_000);
    expect(envelopes).toHaveLength(3);

    const honest = envelopes[0];
    expect(canonicalizeJson({ b: 2, a: 1 })).toBe('{"a":1,"b":2}');
    expect(
      verifyScorecardEd25519(
        honest.scorecard,
        honest.ed25519Signature,
        honest.ed25519PublicKeyPem,
      ),
    ).toBe(true);
    expect(
      await verifyScorecardEip712(
        honest.eip712Attestation,
        honest.eip712Signature,
        honest.eip712Signer,
      ),
    ).toBe(true);

    // Tamper check
    const tampered = { ...honest.scorecard, overallTop1Rate: 0.99 };
    expect(
      verifyScorecardEd25519(
        tampered,
        honest.ed25519Signature,
        honest.ed25519PublicKeyPem,
      ),
    ).toBe(false);

    // Non-128-hex trailing garbage rejected strictly (P3)
    expect(
      verifyScorecardEd25519(
        honest.scorecard,
        `${honest.ed25519Signature}zz`,
        honest.ed25519PublicKeyPem,
      ),
    ).toBe(false);

    // Future-dated windowEnd beyond 300s clock skew fails audit.fresh (P2-10)
    const futureCard = {
      ...honest.scorecard,
      windowEnd: honest.scorecard.windowStart + 10_000,
    };
    const futureClaims = verifyStapledScorecard(
      futureCard,
      honest.ed25519Signature,
      honest.ed25519PublicKeyPem,
      futureCard.providerEns,
      futureCard.claimedModelId,
      honest.scorecard.windowStart + 100,
    );
    expect(futureClaims["audit.fresh"]).toBe(false);
  });

  it("catches silent Q4_K_M quantization even when capability probes pass 100%", async () => {
    const { envelopes } = await generateSignedDemoEnvelopes(1_796_450_000);
    const honest = envelopes[0];
    const quantCheater = envelopes[1];
    const smallSwap = envelopes[2];

    expect(honest.scorecard.verdict).toBe("CONSISTENT");
    expect(quantCheater.scorecard.capabilityProbePassed).toBe(true);
    expect(quantCheater.scorecard.verdict).toBe("QUANT_DRIFT");
    expect(smallSwap.scorecard.verdict).toBe("MODEL_SWAP");

    const claims = verifyStapledScorecard(
      quantCheater.scorecard,
      quantCheater.ed25519Signature,
      quantCheater.ed25519PublicKeyPem,
      quantCheater.scorecard.providerEns,
      quantCheater.scorecard.claimedModelId,
      1_796_450_100,
    );
    expect(claims["audit.signature"]).toBe(true);
    expect(claims["audit.binding"]).toBe(true);
    expect(claims["audit.fresh"]).toBe(true);
    expect(claims["audit.consistent"]).toBe(false);

    const card = buildViralReceiptCard(
      quantCheater.scorecard,
      "https://hashscan.io/testnet/topic/0.0.5004021",
    );
    expect(card.postText).toContain("QUANT_DRIFT");
    expect(card.postText).toContain("PASS (100% trivia/coding)");

    const simCard = buildViralReceiptCard(
      quantCheater.scorecard,
      "https://hashscan.io/testnet/topic/0.0.5004021",
      { simulated: true },
    );
    expect(simCard.headline).toContain("[SIMULATED DEMO FIXTURE]");
    expect(simCard.postText).toContain("[SIMULATED DEMO FIXTURE");
    expect(simCard.postText).not.toContain("Proof:");
    expect(simCard.postText).not.toContain("froze payout");
    expect(simCard.hcsProofUrl).toBe("");
  });

  it("completes full deterministic replay verification in under 5 seconds", async () => {
    const res = await runDeterministicReplay();
    expect(res.allPassed).toBe(true);
    expect(res.durationMs).toBeLessThan(5000);
  });

  it("never awards CONSISTENT when any capability probe fails, even with passing logprobs", () => {
    const bundles = createDemoEvidenceBundles();
    const honest = bundles[0];
    expect(scoreEvidenceBundle(honest).verdict).toBe("CONSISTENT");

    const tamperedSamples = honest.samples.map((sample, idx) =>
      idx === 0 ? { ...sample, capabilityProbePassed: false } : sample,
    );
    const scorecard = scoreEvidenceBundle({
      ...honest,
      samples: tamperedSamples,
    });
    expect(scorecard.capabilityProbePassed).toBe(false);
    expect(scorecard.overallTop1Rate).toBeGreaterThan(0.8);
    expect(scorecard.verdict).toBe("MODEL_SWAP");
  });
});
