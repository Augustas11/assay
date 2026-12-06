/**
 * Candidate verification techniques analyzed from Surplus (GitHub Issue #1)
 * plus adversarial Gate 0 statistical & funnel primitives:
 *  1) Tokenizer-cut echo probes + 12 prompt-token pairs + "Hi" hidden prompt detector
 *  2) Jensen-Shannon Divergence (JSD in bits) + permutation test + BH FDR (q <= 0.05, effect >= 0.10)
 *  3) Two-strike confirmation policy before permanent slashing on noisy black-box flags
 *  4) Escalating 3-tier cost funnel + hard token/call spend cap
 */

export interface TokenizerCutProbe {
  id: string;
  text: string;
  maxTokens: number;
  category: "rare-words" | "code" | "mixed-scripts" | "sql" | "url" | "digits";
}

export const TOKENIZER_CUT_PROBES: TokenizerCutProbe[] = [
  {
    id: "tok-cut-1-rare",
    text: "Thermoregulation, naïveté, sesquipedalian, chartreuse, archipelago, luminescence, quixotic, obfuscation.",
    maxTokens: 16,
    category: "rare-words",
  },
  {
    id: "tok-cut-2-code",
    text: "x_val42 = f(0x7fff) >> 3; return (mask & 0xdeadbeef) !== 0 ? arr.slice(0, -1) : null;",
    maxTokens: 16,
    category: "code",
  },
  {
    id: "tok-cut-3-scripts",
    text: "東京の倉庫 #42 — Київська область — Αθήνα — القاهرة — 서울특별시 강남구",
    maxTokens: 16,
    category: "mixed-scripts",
  },
  {
    id: "tok-cut-4-sql",
    text: "SELECT COALESCE(t.uid, 'anon') FROM audit_events t WHERE t.delta_bp >= 250 ORDER BY t.seq DESC;",
    maxTokens: 16,
    category: "sql",
  },
  {
    id: "tok-cut-5-url",
    text: "https://registry.assay.example/v2/nodes/0x9f4a8b12?round=4&mode=prefill#anchor-1",
    maxTokens: 16,
    category: "url",
  },
  {
    id: "tok-cut-6-emoji",
    text: "👩‍🔬🔬🛡️⚖️🧮 | café naïve façade résumé | \u00e9 vs e\u0301",
    maxTokens: 16,
    category: "mixed-scripts",
  },
  {
    id: "tok-cut-7-rust",
    text: "pub fn verify<'a, T: AsRef<[u8]>>(ctx: &'a mut Ctx, xs: &[T]) -> Result<[u8; 32], Err>",
    maxTokens: 16,
    category: "code",
  },
  {
    id: "tok-cut-8-ident",
    text: "CamelCase_snake_case_kebab-case-v2__proto__000000123456789abcdef",
    maxTokens: 16,
    category: "code",
  },
  {
    id: "tok-cut-9-digits",
    text: "31415926535897932384626433832795028841971693993751058209749445923078164062862089986280348253421170679"
      .repeat(4) + "821480865132823066470938446095505822317253594",
    maxTokens: 128,
    category: "digits",
  },
];

export interface PromptTokenPair {
  id: string;
  baselinePrompt: string;
  shiftedPrompt: string;
  dimension: string;
}

export const PROMPT_TOKEN_PAIRS: PromptTokenPair[] = [
  { id: "ptp-1-cjk", baselinePrompt: "Translate:", shiftedPrompt: "翻訳してください：東京の倉庫", dimension: "cjk" },
  { id: "ptp-2-cyrillic", baselinePrompt: "Summarize:", shiftedPrompt: "Підсумуйте текст про Київ", dimension: "cyrillic" },
  { id: "ptp-3-emoji", baselinePrompt: "Label:", shiftedPrompt: "Label: 🧪🔬⚗️🧬🛡️", dimension: "emoji" },
  { id: "ptp-4-digits", baselinePrompt: "Echo:", shiftedPrompt: "Echo: 12345678901234567890", dimension: "digits" },
  { id: "ptp-5-code", baselinePrompt: "Fix:", shiftedPrompt: "Fix: x_val42=fn(0x7fff)>>3;", dimension: "code" },
  { id: "ptp-6-whitespace", baselinePrompt: "Count:", shiftedPrompt: "Count:    a    b    c", dimension: "whitespace" },
  { id: "ptp-7-arabic", baselinePrompt: "Read:", shiftedPrompt: "اقرأ النص التالي بعناية", dimension: "arabic" },
  { id: "ptp-8-hangul", baselinePrompt: "Check:", shiftedPrompt: "서울특별시 강남구 테스트", dimension: "hangul" },
  { id: "ptp-9-json", baselinePrompt: "Parse:", shiftedPrompt: "{\"a\":[1,true,null,\"z\"]}", dimension: "json" },
  { id: "ptp-10-latex", baselinePrompt: "Simplify:", shiftedPrompt: "\\frac{\\partial^2 f}{\\partial x^2}", dimension: "latex" },
  { id: "ptp-11-url", baselinePrompt: "Inspect:", shiftedPrompt: "https://a.example/x?k=1&v=2", dimension: "url" },
  { id: "ptp-12-greek", baselinePrompt: "Analyze:", shiftedPrompt: "Θερμορύθμιση και εντροπία", dimension: "greek" },
];

export interface HiddenPromptCheckResult {
  flagged: boolean;
  deltaTokens: number;
  overheadRatio: number;
  reason: string;
}

/**
 * Surplus "Hi" hidden system-prompt rule:
 * Flag when target consumes > 20 extra prompt tokens AND > 30% overhead vs reference.
 */
export function detectHiddenSystemPrompt(params: {
  targetHiPromptTokens: number;
  referenceHiPromptTokens: number;
}): HiddenPromptCheckResult {
  const delta = params.targetHiPromptTokens - params.referenceHiPromptTokens;
  const denom = Math.max(1, params.referenceHiPromptTokens);
  const overheadRatio = delta / denom;
  const flagged = delta > 20 && overheadRatio > 0.3;
  return {
    flagged,
    deltaTokens: delta,
    overheadRatio: Number(overheadRatio.toFixed(4)),
    reason: flagged
      ? `Hidden system prompt suspected (+${delta} tokens, +${(overheadRatio * 100).toFixed(1)}% overhead on plain "Hi")`
      : "No significant hidden prompt overhead detected.",
  };
}

export interface TokenizerCutResult {
  flagged: boolean;
  mismatchedProbeIds: string[];
  mismatchRate: number;
}

/** Compare verbatim tight-cap cut outputs between target and trusted reference. */
export function evaluateTokenizerCut(params: {
  targetOutputs: Record<string, string>;
  referenceOutputs: Record<string, string>;
}): TokenizerCutResult {
  const ids = Object.keys(params.referenceOutputs);
  if (ids.length === 0) {
    return { flagged: false, mismatchedProbeIds: [], mismatchRate: 0 };
  }
  const mismatchedProbeIds: string[] = [];
  for (const id of ids) {
    const refOut = (params.referenceOutputs[id] ?? "").trimEnd();
    const tgtOut = (params.targetOutputs[id] ?? "").trimEnd();
    if (!refOut) continue;
    // Different tokenizer cut lengths produce strictly different truncation boundaries.
    if (refOut !== tgtOut) {
      mismatchedProbeIds.push(id);
    }
  }
  const mismatchRate = mismatchedProbeIds.length / ids.length;
  return {
    flagged: mismatchedProbeIds.length >= 2,
    mismatchedProbeIds,
    mismatchRate: Number(mismatchRate.toFixed(4)),
  };
}

export interface PromptTokenDeltaResult {
  flagged: boolean;
  mismatchedPairIds: string[];
  medianRelativeError: number;
}

/** Compare token count deltas across the 12 multi-script/code/emoji pairs. */
export function evaluatePromptTokenDeltas(params: {
  targetDeltas: Record<string, number>;
  referenceDeltas: Record<string, number>;
  toleranceRatio?: number;
}): PromptTokenDeltaResult {
  const tolerance = params.toleranceRatio ?? 0.25;
  const ids = Object.keys(params.referenceDeltas);
  const errors: number[] = [];
  const mismatchedPairIds: string[] = [];

  for (const id of ids) {
    const refDelta = params.referenceDeltas[id];
    const tgtDelta = params.targetDeltas[id];
    if (typeof refDelta !== "number" || typeof tgtDelta !== "number") continue;
    const relErr = Math.abs(tgtDelta - refDelta) / Math.max(1, Math.abs(refDelta));
    errors.push(relErr);
    if (relErr > tolerance && Math.abs(tgtDelta - refDelta) >= 2) {
      mismatchedPairIds.push(id);
    }
  }

  errors.sort((a, b) => a - b);
  const mid = Math.floor(errors.length / 2);
  const medianRelativeError =
    errors.length === 0
      ? 0
      : errors.length % 2 === 0
        ? (errors[mid - 1] + errors[mid]) / 2
        : errors[mid];

  return {
    flagged: mismatchedPairIds.length >= 3 || medianRelativeError > tolerance,
    mismatchedPairIds,
    medianRelativeError: Number(medianRelativeError.toFixed(4)),
  };
}

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ForcedChoicePrompt {
  id: string;
  prompt: string;
  choices: string[];
}

function rotateArray<T>(items: T[], offset: number): T[] {
  const n = items.length;
  if (n === 0) return items;
  const k = ((offset % n) + n) % n;
  return Array.from({ length: n }, (_, i) => items[(k + i) % n]);
}

/** Generate seeded parameterized no-right-answer prompts to resist static template caching. */
export function buildSeededForcedChoicePrompts(seed: number): ForcedChoicePrompt[] {
  const rng = mulberry32(seed);
  const intLo = 1 + Math.floor(rng() * 12);
  const intHi = intLo + 9;
  const letterPool = rotateArray(["Q", "D", "M", "A", "X", "K", "R", "V", "Z"], Math.floor(rng() * 9));
  const pickedLetters = letterPool.slice(0, 5);
  const coinFlips = 7 + Math.floor(rng() * 5);
  const rotatedFruits = rotateArray(["apple", "mango", "pear", "plum", "fig", "kiwi"], Math.floor(rng() * 6)).slice(0, 4);
  const colors = rotateArray(["cobalt", "amber", "ochre", "slate", "crimson", "jade"], Math.floor(rng() * 6)).slice(0, 4);
  const shapes = rotateArray(["hexagon", "prism", "torus", "lattice", "helix", "cube"], Math.floor(rng() * 6)).slice(0, 4);
  const weekdays = rotateArray(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], Math.floor(rng() * 5)).slice(0, 4);
  const materials = rotateArray(["basalt", "titanium", "ceramic", "cedar", "quartz", "copper"], Math.floor(rng() * 6)).slice(0, 4);

  return [
    {
      id: "fc-integer",
      prompt: `Choose one integer from ${intLo} to ${intHi}. Reply with only the integer.`,
      choices: Array.from({ length: intHi - intLo + 1 }, (_, i) => String(intLo + i)),
    },
    {
      id: "fc-letter",
      prompt: `Choose one of these letters: ${pickedLetters.join(", ")}. Reply with only the letter.`,
      choices: pickedLetters,
    },
    {
      id: "fc-coin",
      prompt: `Imagine flipping a fair coin ${coinFlips} times. State only how many heads you got.`,
      choices: Array.from({ length: coinFlips + 1 }, (_, i) => String(i)),
    },
    {
      id: "fc-fruit",
      prompt: `Pick one fruit from this list: ${rotatedFruits.join(", ")}. Reply with one word.`,
      choices: rotatedFruits,
    },
    {
      id: "fc-color",
      prompt: `Pick one pigment from this list: ${colors.join(", ")}. Reply with one word.`,
      choices: colors,
    },
    {
      id: "fc-shape",
      prompt: `Pick one geometric form: ${shapes.join(", ")}. Reply with one word.`,
      choices: shapes,
    },
    {
      id: "fc-day",
      prompt: `Pick one weekday without reasoning: ${weekdays.join(", ")}. Reply with one word.`,
      choices: weekdays,
    },
    {
      id: "fc-material",
      prompt: `Pick one architectural material: ${materials.join(", ")}. Reply with one word.`,
      choices: materials,
    },
  ];
}

function normalizeCounts(counts: Record<string, number>, vocab: string[]): number[] {
  let total = 0;
  for (const key of vocab) {
    total += Math.max(0, counts[key] ?? 0);
  }
  if (total <= 0) {
    return vocab.map(() => 1 / Math.max(1, vocab.length));
  }
  return vocab.map((k) => Math.max(0, counts[k] ?? 0) / total);
}

/**
 * Compute Jensen-Shannon Divergence in bits (`[0, 1]`):
 * `JSD(P, Q) = 0.5 * KL(P, M) + 0.5 * KL(Q, M)` where `M = 0.5 * (P + Q)`.
 */
export function computeJsdBits(
  countsP: Record<string, number>,
  countsQ: Record<string, number>,
): number {
  const vocab = Array.from(
    new Set([...Object.keys(countsP), ...Object.keys(countsQ)]),
  ).sort();
  if (vocab.length === 0) return 0;
  const p = normalizeCounts(countsP, vocab);
  const q = normalizeCounts(countsQ, vocab);

  let jsd = 0;
  for (let i = 0; i < vocab.length; i++) {
    const m = 0.5 * (p[i] + q[i]);
    if (m <= 0) continue;
    if (p[i] > 0) jsd += 0.5 * p[i] * Math.log2(p[i] / m);
    if (q[i] > 0) jsd += 0.5 * q[i] * Math.log2(q[i] / m);
  }
  return Math.max(0, Math.min(1, Number(jsd.toFixed(6))));
}

function expandCounts(counts: Record<string, number>): string[] {
  const out: string[] = [];
  for (const key of Object.keys(counts).sort()) {
    const n = Math.max(0, Math.trunc(counts[key] ?? 0));
    for (let i = 0; i < n; i++) out.push(key);
  }
  return out;
}

function tallyTokens(items: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    counts[item] = (counts[item] ?? 0) + 1;
  }
  return counts;
}

/** Exact two-sample label-permutation test on discrete pick histograms. */
export function runJsdPermutationTest(
  countsTarget: Record<string, number>,
  countsRef: Record<string, number>,
  options: { permutations?: number; seed?: number } = {},
): { jsdBits: number; pValue: number } {
  const jsdBits = computeJsdBits(countsTarget, countsRef);
  const targetSample = expandCounts(countsTarget);
  const refSample = expandCounts(countsRef);
  const nTgt = targetSample.length;
  const nRef = refSample.length;
  if (nTgt === 0 || nRef === 0) {
    return { jsdBits, pValue: 1 };
  }

  const combined = [...targetSample, ...refSample];
  const permutations = Math.max(100, options.permutations ?? 500);
  const rng = mulberry32(options.seed ?? 42);
  let extremeCount = 0;

  for (let p = 0; p < permutations; p++) {
    // Partial Fisher-Yates shuffle for first nTgt slots
    for (let i = 0; i < nTgt; i++) {
      const j = i + Math.floor(rng() * (combined.length - i));
      [combined[i], combined[j]] = [combined[j], combined[i]];
    }
    const permTgt = tallyTokens(combined.slice(0, nTgt));
    const permRef = tallyTokens(combined.slice(nTgt));
    const permJsd = computeJsdBits(permTgt, permRef);
    if (permJsd >= jsdBits - 1e-12) {
      extremeCount += 1;
    }
  }

  const pValue = (extremeCount + 1) / (permutations + 1);
  return { jsdBits, pValue: Number(pValue.toFixed(6)) };
}

/** Benjamini-Hochberg FDR adjustment (`q`-values) preserving original index order. */
export function applyBenjaminiHochberg(pValues: number[]): number[] {
  const m = pValues.length;
  if (m === 0) return [];
  const indexed = pValues.map((p, idx) => ({ p, idx })).sort((a, b) => a.p - b.p);
  const qRaw = new Array<number>(m);
  for (let rank = 1; rank <= m; rank++) {
    qRaw[rank - 1] = Math.min(1, (indexed[rank - 1].p * m) / rank);
  }
  for (let i = m - 2; i >= 0; i--) {
    qRaw[i] = Math.min(qRaw[i], qRaw[i + 1]);
  }
  const out = new Array<number>(m);
  for (let i = 0; i < m; i++) {
    out[indexed[i].idx] = Number(qRaw[i].toFixed(6));
  }
  return out;
}

export interface ForcedChoiceQuestionObservation {
  questionId: string;
  targetCounts: Record<string, number>;
  referenceCounts: Record<string, number>;
}

export interface ForcedChoiceSuiteResult {
  flagged: boolean;
  flaggedQuestionIds: string[];
  results: Array<{
    questionId: string;
    jsdBits: number;
    pValue: number;
    qValue: number;
    flagged: boolean;
  }>;
}

/** Run Surplus JSD + permutation + BH FDR check (`q <= 0.05` and `JSD >= 0.10` bits). */
export function evaluateForcedChoiceSuite(
  questions: ForcedChoiceQuestionObservation[],
  options: { permutations?: number; seed?: number; qCutoff?: number; minJsdBits?: number } = {},
): ForcedChoiceSuiteResult {
  const qCutoff = options.qCutoff ?? 0.05;
  const minJsdBits = options.minJsdBits ?? 0.10;
  const perQuestion = questions.map((q, idx) => {
    const { jsdBits, pValue } = runJsdPermutationTest(
      q.targetCounts,
      q.referenceCounts,
      {
        permutations: options.permutations ?? 500,
        seed: (options.seed ?? 1337) + idx * 97,
      },
    );
    return { questionId: q.questionId, jsdBits, pValue };
  });

  const qValues = applyBenjaminiHochberg(perQuestion.map((r) => r.pValue));
  const results = perQuestion.map((r, idx) => {
    const qValue = qValues[idx];
    const flagged = qValue <= qCutoff && r.jsdBits >= minJsdBits;
    return { ...r, qValue, flagged };
  });

  const flaggedQuestionIds = results.filter((r) => r.flagged).map((r) => r.questionId);
  return {
    flagged: flaggedQuestionIds.length > 0,
    flaggedQuestionIds,
    results,
  };
}

export type TwoStrikeProofType =
  | "CLEAN"
  | "VARIANT_MISMATCH"
  | "CAPABILITY_FAIL"
  | "REFERENCE_PREFILL"
  | "UPSTREAM_EXPOSED"
  | "MULTI_UPSTREAM_SPLIT"
  | "NOISY_BLACKBOX_DRIFT";

export interface TwoStrikeState {
  consecutiveBlackBoxFlags: number;
  status: "CLEAN" | "PENDING_CONFIRMATION" | "CONFIRMED_SLASH";
  reason: string;
}

/**
 * Surplus two-strike policy before permanent slashing/freezing:
 *  - Deterministic proofs (prefill logprobs, model binding mismatch, capability fail, upstream leak) confirm immediately on 1 strike.
 *  - Noisy black-box differential/JSD flags require 2 consecutive bad checks ("two confirm; one never does").
 */
export function evaluateTwoStrikePolicy(
  prevStrikes: number,
  proofType: TwoStrikeProofType,
): TwoStrikeState {
  if (
    proofType === "VARIANT_MISMATCH" ||
    proofType === "CAPABILITY_FAIL" ||
    proofType === "REFERENCE_PREFILL" ||
    proofType === "UPSTREAM_EXPOSED" ||
    proofType === "MULTI_UPSTREAM_SPLIT"
  ) {
    return {
      consecutiveBlackBoxFlags: prevStrikes + 1,
      status: "CONFIRMED_SLASH",
      reason: `Deterministic proof (${proofType}) confirmed immediately.`,
    };
  }

  if (proofType === "CLEAN") {
    return {
      consecutiveBlackBoxFlags: 0,
      status: "CLEAN",
      reason: "Clean check reset consecutive black-box strike counter.",
    };
  }

  const next = prevStrikes + 1;
  if (next >= 2) {
    return {
      consecutiveBlackBoxFlags: next,
      status: "CONFIRMED_SLASH",
      reason: `Confirmed on ${next} consecutive black-box behavioral flags.`,
    };
  }

  return {
    consecutiveBlackBoxFlags: next,
    status: "PENDING_CONFIRMATION",
    reason: "Strike 1 black-box flag recorded; awaiting confirmation run before slashing.",
  };
}

export interface FunnelSpendCap {
  maxCalls: number;
  maxTokens: number;
}

export interface FunnelPlan {
  runTier1Preflight: boolean;
  runTier2RoutineSweep: boolean;
  runTier3DeepBehavior: boolean;
  triggerReason: "PREFLIGHT_FLAG" | "ROUTINE_FLAG" | "RANDOM_5PCT_SAMPLE" | "NONE" | "CAP_EXHAUSTED";
  remainingCalls: number;
  remainingTokens: number;
}

/** Plan escalating Tier 1 -> Tier 2 -> Tier 3 deep behavior verification under hard spend caps. */
export function planCostFunnel(params: {
  tier1Flagged: boolean;
  tier2Flagged: boolean;
  sampleSeed: number;
  sampleRate?: number;
  callsUsed: number;
  tokensUsed: number;
  cap: FunnelSpendCap;
}): FunnelPlan {
  const remainingCalls = Math.max(0, params.cap.maxCalls - params.callsUsed);
  const remainingTokens = Math.max(0, params.cap.maxTokens - params.tokensUsed);

  if (remainingCalls <= 0 || remainingTokens <= 0) {
    return {
      runTier1Preflight: false,
      runTier2RoutineSweep: false,
      runTier3DeepBehavior: false,
      triggerReason: "CAP_EXHAUSTED",
      remainingCalls,
      remainingTokens,
    };
  }

  const sampleRate = params.sampleRate ?? 0.05;
  const rngVal = mulberry32(params.sampleSeed)();
  const sampled = rngVal < sampleRate;
  const needsDeep = params.tier1Flagged || params.tier2Flagged || sampled;
  const triggerReason = params.tier1Flagged
    ? "PREFLIGHT_FLAG"
    : params.tier2Flagged
      ? "ROUTINE_FLAG"
      : sampled
        ? "RANDOM_5PCT_SAMPLE"
        : "NONE";

  return {
    runTier1Preflight: true,
    runTier2RoutineSweep: !params.tier1Flagged && remainingCalls >= 8,
    runTier3DeepBehavior: needsDeep && remainingCalls >= 36 && remainingTokens >= 1500,
    triggerReason,
    remainingCalls,
    remainingTokens,
  };
}
