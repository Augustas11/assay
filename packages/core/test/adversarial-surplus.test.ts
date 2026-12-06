import { describe, expect, it } from "vitest";
import {
  TOKENIZER_CUT_PROBES,
  PROMPT_TOKEN_PAIRS,
  buildSeededForcedChoicePrompts,
  computeJsdBits,
  detectHiddenSystemPrompt,
  evaluateForcedChoiceSuite,
  evaluatePromptTokenDeltas,
  evaluateTokenizerCut,
  evaluateTwoStrikePolicy,
  planCostFunnel,
} from "../src/surplus-detectors.js";

describe("Gate 0 adversarial verifier benchmark (Issue #1: 4 Surplus techniques)", () => {
  it("exports all 9 tokenizer-cut probes and 12 prompt-token delta pairs", () => {
    expect(TOKENIZER_CUT_PROBES).toHaveLength(9);
    expect(PROMPT_TOKEN_PAIRS).toHaveLength(12);
  });

  it("Scenario 1: honest noisy FP16 host gets 0 false slashes under two-strike policy + JSD gate", () => {
    const cut = evaluateTokenizerCut({
      referenceOutputs: { a: "Thermoregulation, naïveté,", b: "x_val42 = f(0x7fff)" },
      targetOutputs: { a: "Thermoregulation, naïveté,", b: "x_val42 = f(0x7fff)" },
    });
    expect(cut.flagged).toBe(false);

    const hi = detectHiddenSystemPrompt({
      targetHiPromptTokens: 12,
      referenceHiPromptTokens: 11,
    });
    expect(hi.flagged).toBe(false);

    // Subtle sampling noise around identical distribution
    const suite = evaluateForcedChoiceSuite([
      {
        questionId: "fc-integer",
        referenceCounts: { "7": 18, "3": 6, "5": 4, "8": 2 },
        targetCounts: { "7": 4, "3": 1, "5": 1, "8": 1 },
      },
    ]);
    expect(suite.flagged).toBe(false);

    // Even if 1 fluke black-box noise flag happens, two-strike prevents slashing if followed by CLEAN
    const strike1 = evaluateTwoStrikePolicy(0, "NOISY_BLACKBOX_DRIFT");
    expect(strike1.status).toBe("PENDING_CONFIRMATION");
    const recovery = evaluateTwoStrikePolicy(strike1.consecutiveBlackBoxFlags, "CLEAN");
    expect(recovery.status).toBe("CLEAN");
    expect(recovery.consecutiveBlackBoxFlags).toBe(0);
  });

  it("Scenario 2: cross-family swap caught immediately by tokenizer-cut + 12 prompt-token deltas", () => {
    const cut = evaluateTokenizerCut({
      referenceOutputs: {
        "tok-cut-1-rare": "Thermoregulation, naïveté, sesquipedalian,",
        "tok-cut-3-scripts": "東京の倉庫 #42 — Київ",
        "tok-cut-9-digits": "3141592653589793",
      },
      targetOutputs: {
        "tok-cut-1-rare": "Thermoregulation, naïveté,",
        "tok-cut-3-scripts": "東京の倉庫 #42",
        "tok-cut-9-digits": "314159265358979323",
      },
    });
    expect(cut.flagged).toBe(true);
    expect(cut.mismatchedProbeIds).toHaveLength(3);

    const pairs = evaluatePromptTokenDeltas({
      referenceDeltas: { "ptp-1-cjk": 4, "ptp-2-cyrillic": 5, "ptp-3-emoji": 6, "ptp-4-digits": 8 },
      targetDeltas: { "ptp-1-cjk": 11, "ptp-2-cyrillic": 12, "ptp-3-emoji": 14, "ptp-4-digits": 8 },
    });
    expect(pairs.flagged).toBe(true);
    expect(pairs.mismatchedPairIds).toEqual(["ptp-1-cjk", "ptp-2-cyrillic", "ptp-3-emoji"]);
  });

  it("Scenario 3: hidden system-prompt wrapper caught by plain 'Hi' rule (>20 tokens & >30%)", () => {
    const hidden = detectHiddenSystemPrompt({
      targetHiPromptTokens: 48,
      referenceHiPromptTokens: 12,
    });
    expect(hidden.flagged).toBe(true);
    expect(hidden.deltaTokens).toBe(36);
    expect(hidden.overheadRatio).toBe(3);

    // Small 10-token chat template variance should NOT trigger
    const benignTemplate = detectHiddenSystemPrompt({
      targetHiPromptTokens: 22,
      referenceHiPromptTokens: 12,
    });
    expect(benignTemplate.flagged).toBe(false);
  });

  it("Scenario 4 & 5: usage.prompt_tokens spoofer + same-family swap caught by JSD + permutation test", () => {
    // Adversary forges prompt_tokens on "Hi"
    const spoofedHi = detectHiddenSystemPrompt({
      targetHiPromptTokens: 12,
      referenceHiPromptTokens: 12,
    });
    expect(spoofedHi.flagged).toBe(false);

    // Yet its same-family substituted model has strongly shifted forced-choice preferences
    const jsd = computeJsdBits(
      { Q: 1, D: 1, M: 5, A: 0, X: 0 },
      { Q: 18, D: 4, M: 3, A: 3, X: 2 },
    );
    expect(jsd).toBeGreaterThanOrEqual(0.10);

    const suite = evaluateForcedChoiceSuite([
      {
        questionId: "fc-letter",
        targetCounts: { Q: 0, D: 0, M: 6, A: 1, X: 0 },
        referenceCounts: { Q: 20, D: 4, M: 2, A: 2, X: 2 },
      },
      {
        questionId: "fc-integer",
        targetCounts: { "7": 5, "3": 1, "5": 1 },
        referenceCounts: { "7": 19, "3": 5, "5": 6 },
      },
    ]);
    expect(suite.flagged).toBe(true);
    expect(suite.flaggedQuestionIds).toContain("fc-letter");
    expect(suite.results[0].qValue).toBeLessThanOrEqual(0.05);
  });

  it("Scenario 6: seeded forced-choice prompts mutate choices & coin flips to defeat template caching", () => {
    const roundA = buildSeededForcedChoicePrompts(101);
    const roundB = buildSeededForcedChoicePrompts(202);
    expect(roundA).toHaveLength(8);
    expect(roundB).toHaveLength(8);
    const diffs = roundA.filter((q, idx) => q.prompt !== roundB[idx].prompt);
    expect(diffs.length).toBeGreaterThanOrEqual(3);
  });

  it("Scenario 7: probabilistic p=0.5 cheater vs deterministic proof under two-strike policy", () => {
    // Deterministic prefill or upstream leak slashes on strike 1
    expect(evaluateTwoStrikePolicy(0, "REFERENCE_PREFILL").status).toBe("CONFIRMED_SLASH");
    expect(evaluateTwoStrikePolicy(0, "UPSTREAM_EXPOSED").status).toBe("CONFIRMED_SLASH");

    // Two consecutive noisy black-box flags confirm slashing
    const first = evaluateTwoStrikePolicy(0, "NOISY_BLACKBOX_DRIFT");
    expect(first.status).toBe("PENDING_CONFIRMATION");
    const second = evaluateTwoStrikePolicy(first.consecutiveBlackBoxFlags, "NOISY_BLACKBOX_DRIFT");
    expect(second.status).toBe("CONFIRMED_SLASH");
  });

  it("Scenario 8: selective short-prompt-honest proxy caught by 5% Tier 3 random sample under spend cap", () => {
    const cap = { maxCalls: 500, maxTokens: 500_000 };
    let randomEscalations = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const plan = planCostFunnel({
        tier1Flagged: false,
        tier2Flagged: false,
        sampleSeed: seed,
        sampleRate: 0.05,
        callsUsed: 15,
        tokensUsed: 1200,
        cap,
      });
      if (plan.runTier3DeepBehavior) {
        expect(plan.triggerReason).toBe("RANDOM_5PCT_SAMPLE");
        randomEscalations += 1;
      }
    }
    expect(randomEscalations).toBeGreaterThan(2);
    expect(randomEscalations).toBeLessThan(25);

    const exhausted = planCostFunnel({
      tier1Flagged: true,
      tier2Flagged: false,
      sampleSeed: 1,
      callsUsed: 500,
      tokensUsed: 500_000,
      cap,
    });
    expect(exhausted.triggerReason).toBe("CAP_EXHAUSTED");
    expect(exhausted.runTier3DeepBehavior).toBe(false);
  });
});
