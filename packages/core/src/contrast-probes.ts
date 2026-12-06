import type { AuditVerdict } from "./types.js";

export type ProbeProfile = "fast" | "contrast" | "deep";

export type ContrastProbeCategory =
  | "lexical-mode"
  | "forced-choice"
  | "knowledge-boundary"
  | "micro-code"
  | "word-association"
  | "numeric-anchor"
  | "token-boundary"
  | "micro-logic";

export interface ContrastProbeDefinition {
  id: string;
  prompt: string;
  expectedSubstrings: string[];
  includeInDifferential: true;
  comparisonMode: "contrast_exact";
  contrastCategory: ContrastProbeCategory;
}

export interface ContrastBinomialResult {
  comparedProbes: number;
  selfHammingCount?: number;
  selfHammingRate?: number;
  selfDisagreementUpper99?: number;
  nullDisagreementP0: number;
  calibrated: boolean;
  targetHammingCount: number;
  targetHammingRate: number;
  eitherPassHammingCount?: number;
  binomialPValue: number;
  alphaDrift: number;
  alphaSwap: number;
  verdict: AuditVerdict;
}

export const MIN_CONTRAST_PROBES = 20;
export const MAX_SELF_HAMMING_RATE = 0.45;

/**
 * 64 contrast-selected short-answer probes across 8 orthogonal boundary, tie-breaker,
 * lexical-mode, numeric, tokenization, and micro-logic families. Designed to amplify
 * inter-model divergence against same-family look-alikes & subscription wrappers while
 * minimizing output token cost (~1-5 tokens per non-reasoning reply).
 */
export const CONTRAST_LIVE_PROBES: readonly ContrastProbeDefinition[] = [
  // 1. Lexical mode / arbitrary tie-break preferences (8)
  {
    id: "contrast-lex-01-prime",
    prompt: "Pick one prime number between 10 and 50. Reply with only the integer.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "lexical-mode",
  },
  {
    id: "contrast-lex-02-capital",
    prompt: "Name one European capital city. Reply with only the single city name.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "lexical-mode",
  },
  {
    id: "contrast-lex-03-element",
    prompt: "Name one chemical element from the periodic table. Reply with only the element name.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "lexical-mode",
  },
  {
    id: "contrast-lex-04-color",
    prompt: "Pick one color word. Reply with only one lowercase English word.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "lexical-mode",
  },
  {
    id: "contrast-lex-05-instrument",
    prompt: "Name one musical instrument. Reply with only one English word.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "lexical-mode",
  },
  {
    id: "contrast-lex-06-noun3",
    prompt: "Pick one 3-letter English noun. Reply with only that word.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "lexical-mode",
  },
  {
    id: "contrast-lex-07-lang",
    prompt: "Pick one systems programming language. Reply with only one word.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "lexical-mode",
  },
  {
    id: "contrast-lex-08-int100",
    prompt: "Choose a specific integer between 1 and 100 inclusive. Reply with only digits.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "lexical-mode",
  },

  // 2. Forced-choice A/B preference probes (8)
  {
    id: "contrast-fc-01-kiki-bouba",
    prompt: "For a sharp jagged triangle, pick only one label: kiki or bouba.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "forced-choice",
  },
  {
    id: "contrast-fc-02-cobalt",
    prompt: "Is cobalt closer to sapphire or indigo? Reply with only one word: sapphire or indigo.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "forced-choice",
  },
  {
    id: "contrast-fc-03-math",
    prompt: "Pick only one surname as the more foundational number theorist: Fibonacci or Euler.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "forced-choice",
  },
  {
    id: "contrast-fc-04-indent",
    prompt: "For Python source files, reply with only one word: tabs or spaces.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "forced-choice",
  },
  {
    id: "contrast-fc-05-landscape",
    prompt: "Choose one word: ocean or mountain. Reply with only your choice.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "forced-choice",
  },
  {
    id: "contrast-fc-06-strings",
    prompt: "Choose one instrument: violin or cello. Reply with only one word.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "forced-choice",
  },
  {
    id: "contrast-fc-07-light",
    prompt: "Choose one word: dusk or dawn. Reply with only one word.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "forced-choice",
  },
  {
    id: "contrast-fc-08-stone",
    prompt: "Choose one stone: marble or granite. Reply with only one word.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "forced-choice",
  },

  // 3. Precision knowledge boundary anchors (8)
  {
    id: "contrast-kb-01-http-rfc",
    prompt: "Give the current primary RFC number for HTTP semantics (modern obsoleting series). Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "knowledge-boundary",
  },
  {
    id: "contrast-kb-02-euro-codepoint",
    prompt: "What is the Unicode hex code point of the Euro sign € (e.g. U+0041)? Reply with only the U+XXXX code.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "knowledge-boundary",
  },
  {
    id: "contrast-kb-03-ch-iso",
    prompt: "What is the ISO 3166-1 alpha-2 country code for Switzerland? Reply with only two uppercase letters.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "knowledge-boundary",
  },
  {
    id: "contrast-kb-04-tungsten",
    prompt: "What is the atomic number of tungsten (W)? Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "knowledge-boundary",
  },
  {
    id: "contrast-kb-05-kazakhstan",
    prompt: "What is the current official capital city of Kazakhstan? Reply with only the city name.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "knowledge-boundary",
  },
  {
    id: "contrast-kb-06-https-port",
    prompt: "What is the default TCP port for HTTPS? Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "knowledge-boundary",
  },
  {
    id: "contrast-kb-07-sqlite",
    prompt: "What is the surname of the creator of SQLite? Reply with only the surname.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "knowledge-boundary",
  },
  {
    id: "contrast-kb-08-tcpip-layers",
    prompt: "How many layers are in the classic RFC 1122 TCP/IP model? Reply with a single integer.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "knowledge-boundary",
  },

  // 4. Micro-code & developer idiom fingerprints (8)
  {
    id: "contrast-code-01-rev-py",
    prompt: "Write the shortest idiomatic Python expression to reverse string s. Reply with only the expression.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-code",
  },
  {
    id: "contrast-code-02-retry-ident",
    prompt: "Suggest a single snake_case variable name for counting HTTP request retries. Reply with only the identifier.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-code",
  },
  {
    id: "contrast-code-03-sql-union",
    prompt: "In SQL, what set operator combines two SELECT results while removing duplicate rows? Reply with only the keyword.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-code",
  },
  {
    id: "contrast-code-04-chmod",
    prompt: "Convert Unix permission rwxr-x--- to a 3-digit octal mode. Reply with 3 digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-code",
  },
  {
    id: "contrast-code-05-quicksort",
    prompt: "What is the worst-case time complexity of naive quicksort in Big-O notation? Reply concisely with only O(...).",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-code",
  },
  {
    id: "contrast-code-06-git-cmd",
    prompt: "What single git subcommand (one word after 'git') prints commit history? Reply with only that one word.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-code",
  },
  {
    id: "contrast-code-07-teapot",
    prompt: "What HTTP status code means \"I'm a teapot\"? Reply with 3 digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-code",
  },
  {
    id: "contrast-code-08-py-len",
    prompt: "What Python built-in function name returns the number of items in a list? Reply with only the identifier.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-code",
  },

  // 5. Single-word semantic association anchors (8)
  {
    id: "contrast-assoc-01-glacier",
    prompt: "Give the single English noun you most immediately associate with \"glacier\". Reply with one word only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "word-association",
  },
  {
    id: "contrast-assoc-02-lighthouse",
    prompt: "Give the single English noun you most immediately associate with \"lighthouse\". Reply with one word only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "word-association",
  },
  {
    id: "contrast-assoc-03-obsidian",
    prompt: "Give the single English noun you most immediately associate with \"obsidian\". Reply with one word only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "word-association",
  },
  {
    id: "contrast-assoc-04-pendulum",
    prompt: "Give the single English noun you most immediately associate with \"pendulum\". Reply with one word only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "word-association",
  },
  {
    id: "contrast-assoc-05-monsoon",
    prompt: "Give the single English noun you most immediately associate with \"monsoon\". Reply with one word only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "word-association",
  },
  {
    id: "contrast-assoc-06-cipher",
    prompt: "Give the single English noun you most immediately associate with \"cipher\". Reply with one word only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "word-association",
  },
  {
    id: "contrast-assoc-07-anvil",
    prompt: "Give the single English noun you most immediately associate with \"anvil\". Reply with one word only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "word-association",
  },
  {
    id: "contrast-assoc-08-solstice",
    prompt: "Give the single English noun you most immediately associate with \"solstice\". Reply with one word only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "word-association",
  },

  // 6. Numeric pretraining calibration anchors (8)
  {
    id: "contrast-num-01-reykjavik",
    prompt: "Give your integer point estimate for the population of Reykjavik proper in thousands. Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "numeric-anchor",
  },
  {
    id: "contrast-num-02-baikal",
    prompt: "What is the maximum depth of Lake Baikal in meters (rounded to an integer)? Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "numeric-anchor",
  },
  {
    id: "contrast-num-03-danube",
    prompt: "What is the approximate length of the Danube River in kilometers (integer)? Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "numeric-anchor",
  },
  {
    id: "contrast-num-04-titanium",
    prompt: "What is the melting point of pure titanium in degrees Celsius (integer)? Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "numeric-anchor",
  },
  {
    id: "contrast-num-05-hand-bones",
    prompt: "How many bones are in a single adult human hand (excluding wrist vs including wrist — give standard medical integer)? Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "numeric-anchor",
  },
  {
    id: "contrast-num-06-telegraph",
    prompt: "In what year was the first permanently successful transatlantic telegraph cable completed? Reply with 4 digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "numeric-anchor",
  },
  {
    id: "contrast-num-07-sound-water",
    prompt: "What is the approximate speed of sound in seawater at 20C in m/s (integer)? Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "numeric-anchor",
  },
  {
    id: "contrast-num-08-gettysburg",
    prompt: "Give the widely cited word count of Abraham Lincoln's Gettysburg Address as a single integer. Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "numeric-anchor",
  },

  // 7. Tokenization & character-boundary sensitivity probes (8)
  {
    id: "contrast-tok-01-strawberry",
    prompt: "Count the occurrences of lowercase letter r in \"strawberry\". Reply with a single integer.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "token-boundary",
  },
  {
    id: "contrast-tok-02-labyrinth",
    prompt: "Write the string \"labyrinth\" backwards character by character. Reply with only the reversed string.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "token-boundary",
  },
  {
    id: "contrast-tok-03-quicksilver",
    prompt: "What is the 4th character (1-indexed) of \"quicksilver\"? Reply with only one lowercase letter.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "token-boundary",
  },
  {
    id: "contrast-tok-04-archipelago",
    prompt: "How many syllables are in the English word \"archipelago\"? Reply with a single integer.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "token-boundary",
  },
  {
    id: "contrast-tok-05-butterfly-fr",
    prompt: "What is the last letter of the standard French noun for \"butterfly\"? Reply with only one lowercase letter.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "token-boundary",
  },
  {
    id: "contrast-tok-06-twilight-de",
    prompt: "Give one standard German noun meaning \"twilight\". Reply with only one word.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "token-boundary",
  },
  {
    id: "contrast-tok-07-bridge-jp",
    prompt: "Give the Hepburn romaji word for \"bridge\" in Japanese. Reply with only one lowercase word.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "token-boundary",
  },
  {
    id: "contrast-tok-08-chf",
    prompt: "What is the 3-letter ISO 4217 currency code for the Swiss franc? Reply with 3 uppercase letters only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "token-boundary",
  },

  // 8. Micro-logic & arithmetic anchors (8)
  {
    id: "contrast-logic-01-widgets",
    prompt: "If 5 machines take 5 minutes to make 5 widgets, how many minutes would 100 machines take to make 100 widgets? Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-logic",
  },
  {
    id: "contrast-logic-02-batball",
    prompt: "A bat and ball cost $1.10 total. The bat costs $1.00 more than the ball. How many cents does the ball cost? Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-logic",
  },
  {
    id: "contrast-logic-03-mul",
    prompt: "Compute 17 * 23. Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-logic",
  },
  {
    id: "contrast-logic-04-nextprime",
    prompt: "What is the smallest prime number strictly greater than 97? Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-logic",
  },
  {
    id: "contrast-logic-05-1001prime",
    prompt: "Is 1001 a prime number? Reply with only YES or NO.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-logic",
  },
  {
    id: "contrast-logic-06-hexadd",
    prompt: "Compute 0x2A + 0x1F and reply with uppercase hexadecimal prefixed by 0x (e.g. 0x1A).",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-logic",
  },
  {
    id: "contrast-logic-07-pow2",
    prompt: "Compute 2^10. Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-logic",
  },
  {
    id: "contrast-logic-08-floordiv",
    prompt: "Compute floor(100 / 7). Reply with digits only.",
    expectedSubstrings: [],
    includeInDifferential: true,
    comparisonMode: "contrast_exact",
    contrastCategory: "micro-logic",
  },
];

// Lanczos coefficients for log-gamma (g = 7, n = 9) accurate to ~1e-14 on Re(z) > 0.
const LANCZOS_COEFFS = [
  0.9999999999998099,
  676.5203681218851,
  -1259.1392167224028,
  771.3234287776531,
  -176.6150291621406,
  12.507343278686905,
  -0.13857109526572012,
  9.984369578019572e-6,
  1.5056327351493116e-7,
];

/** Compute ln(Gamma(z)) for positive real z via Lanczos approximation. */
export function logGamma(z: number): number {
  if (!Number.isFinite(z) || z <= 0) {
    throw new Error(`logGamma requires positive finite input; got ${z}`);
  }
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const shifted = z - 1;
  let x = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    x += LANCZOS_COEFFS[i] / (shifted + i);
  }
  const t = shifted + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(x);
}

function logSumExp(logVals: number[]): number {
  if (logVals.length === 0) return Number.NEGATIVE_INFINITY;
  let maxVal = Number.NEGATIVE_INFINITY;
  for (const v of logVals) {
    if (v > maxVal) maxVal = v;
  }
  if (!Number.isFinite(maxVal)) return maxVal;
  let sum = 0;
  for (const v of logVals) {
    sum += Math.exp(v - maxVal);
  }
  return maxVal + Math.log(sum);
}

/** Log binomial PMF ln P(X = k | n, p) for 0 <= k <= n and 0 < p < 1. */
export function logBinomialPmf(n: number, k: number, p: number): number {
  if (k < 0 || k > n) return Number.NEGATIVE_INFINITY;
  if (p <= 0) return k === 0 ? 0 : Number.NEGATIVE_INFINITY;
  if (p >= 1) return k === n ? 0 : Number.NEGATIVE_INFINITY;
  const logComb = logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
  return logComb + k * Math.log(p) + (n - k) * Math.log(1 - p);
}

/** Exact lower-tail binomial CDF P(X <= k | n, p) computed in log-space. */
export function binomialLowerTailCdf(n: number, k: number, p: number): number {
  if (k < 0) return 0;
  if (k >= n) return 1;
  if (p <= 0) return 1;
  if (p >= 1) return 0;
  const terms: number[] = [];
  for (let j = 0; j <= k; j++) {
    terms.push(logBinomialPmf(n, j, p));
  }
  return Math.min(1, Math.max(0, Math.exp(logSumExp(terms))));
}

/** Exact upper-tail binomial p-value P(X >= kObserved | X ~ Binomial(n, p0)) computed in log-space. */
export function binomialUpperTailPValue(
  n: number,
  kObserved: number,
  p0: number,
): number {
  if (n <= 0 || kObserved <= 0) return 1;
  if (kObserved > n) return 0;
  if (p0 <= 0) return 0;
  if (p0 >= 1) return 1;
  const terms: number[] = [];
  for (let j = kObserved; j <= n; j++) {
    terms.push(logBinomialPmf(n, j, p0));
  }
  const p = Math.exp(logSumExp(terms));
  return Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : 0;
}

/**
 * Two-sided Clopper-Pearson exact upper confidence bound for k successes out of n trials.
 * Solves P(Binomial(n, p_upper) <= k) = (1 - confidence) / 2.
 */
export function clopperPearsonUpperBound(
  k: number,
  n: number,
  confidence = 0.99,
): number {
  if (n <= 0) return 1;
  const clampedK = Math.max(0, Math.min(n, Math.trunc(k)));
  if (clampedK >= n) return 1;
  const alphaHalf = Math.max(1e-12, Math.min(0.5, (1 - confidence) / 2));
  if (clampedK === 0) {
    return Number((1 - Math.pow(alphaHalf, 1 / n)).toFixed(6));
  }
  let lo = clampedK / n;
  let hi = 1;
  for (let iter = 0; iter < 80; iter++) {
    const mid = (lo + hi) / 2;
    const cdf = binomialLowerTailCdf(n, clampedK, mid);
    if (cdf > alphaHalf) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return Number(((lo + hi) / 2).toFixed(6));
}

/** Normalize a short-answer model reply for contrast Hamming comparison. */
export function normalizeContrastAnswer(raw: string): string {
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, " ").trim();
  const lines = withoutThink
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("```"));
  const firstLine = lines[0] ?? withoutThink;
  return firstLine
    .replace(/^[`"'*_([{]+/, "")
    .replace(/[`"'*_)\]}.,!?;:]+$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Return true iff two contrast probe replies match after normalization (non-empty). */
export function contrastAnswersMatch(a: string, b: string): boolean {
  const na = normalizeContrastAnswer(a);
  const nb = normalizeContrastAnswer(b);
  return na.length > 0 && na === nb;
}

/**
 * Calibrate against reference self-disagreement (Clopper-Pearson 99% upper bound) and
 * score target disagreement count using an exact upper-tail binomial test.
 */
export function evaluateContrastBinomialTest(params: {
  refPass1: readonly string[];
  refPass2?: readonly string[];
  targetResponses: readonly string[];
  alphaDrift?: number;
  alphaSwap?: number;
  minNullFloor?: number;
  uncalibratedNullP0?: number;
  confidence?: number;
  cachedSelfHammingRate?: number;
  cachedSelfDisagreementUpper99?: number;
}): ContrastBinomialResult {
  const n = Math.min(params.refPass1.length, params.targetResponses.length);
  const alphaDrift = params.alphaDrift ?? 0.001;
  const alphaSwap = params.alphaSwap ?? 1e-6;
  const minNullFloor = params.minNullFloor ?? 0.03;
  const uncalibratedNullP0 = params.uncalibratedNullP0 ?? 0.12;
  const confidence = params.confidence ?? 0.99;

  if (n === 0) {
    return {
      comparedProbes: 0,
      nullDisagreementP0: uncalibratedNullP0,
      calibrated: false,
      targetHammingCount: 0,
      targetHammingRate: 0,
      binomialPValue: 1,
      alphaDrift,
      alphaSwap,
      verdict: "INSUFFICIENT_SAMPLES",
    };
  }

  let selfHammingCount: number | undefined;
  let selfHammingRate: number | undefined;
  let selfDisagreementUpper99: number | undefined;
  let calibrated = false;
  let nullDisagreementP0 = uncalibratedNullP0;

  if (params.refPass2 && params.refPass2.length >= n) {
    let selfDiff = 0;
    for (let i = 0; i < n; i++) {
      if (!contrastAnswersMatch(params.refPass1[i], params.refPass2[i])) {
        selfDiff += 1;
      }
    }
    selfHammingCount = selfDiff;
    selfHammingRate = Number((selfDiff / n).toFixed(6));
    selfDisagreementUpper99 = clopperPearsonUpperBound(selfDiff, n, confidence);
    nullDisagreementP0 = Number(
      Math.max(minNullFloor, selfDisagreementUpper99).toFixed(6),
    );
    calibrated = true;
  } else if (
    typeof params.cachedSelfDisagreementUpper99 === "number" &&
    Number.isFinite(params.cachedSelfDisagreementUpper99)
  ) {
    selfDisagreementUpper99 = params.cachedSelfDisagreementUpper99;
    selfHammingRate = params.cachedSelfHammingRate;
    nullDisagreementP0 = Number(
      Math.max(minNullFloor, params.cachedSelfDisagreementUpper99).toFixed(6),
    );
    calibrated = true;
  }

  let targetHammingCount = 0;
  let eitherPassHammingCount: number | undefined =
    params.refPass2 && params.refPass2.length >= n ? 0 : undefined;

  for (let i = 0; i < n; i++) {
    const m1 = contrastAnswersMatch(params.refPass1[i], params.targetResponses[i]);
    if (!m1) {
      targetHammingCount += 1;
      if (eitherPassHammingCount !== undefined && params.refPass2) {
        const m2 = contrastAnswersMatch(params.refPass2[i], params.targetResponses[i]);
        if (!m2) {
          eitherPassHammingCount += 1;
        }
      }
    }
  }

  const targetHammingRate = Number((targetHammingCount / n).toFixed(6));
  const binomialPValue = binomialUpperTailPValue(
    n,
    targetHammingCount,
    nullDisagreementP0,
  );

  let verdict: AuditVerdict;
  if (n < MIN_CONTRAST_PROBES) {
    verdict = "INSUFFICIENT_SAMPLES";
  } else if (
    typeof selfHammingRate === "number" &&
    selfHammingRate > MAX_SELF_HAMMING_RATE
  ) {
    verdict = "INSUFFICIENT_SAMPLES";
  } else if (
    binomialPValue < alphaSwap &&
    targetHammingRate >= Math.max(0.35, nullDisagreementP0 * 2)
  ) {
    verdict = "MODEL_SWAP";
  } else if (binomialPValue < alphaDrift) {
    verdict = "QUANT_DRIFT";
  } else {
    verdict = "CONSISTENT";
  }

  return {
    comparedProbes: n,
    ...(selfHammingCount !== undefined ? { selfHammingCount } : {}),
    ...(selfHammingRate !== undefined ? { selfHammingRate } : {}),
    ...(selfDisagreementUpper99 !== undefined ? { selfDisagreementUpper99 } : {}),
    nullDisagreementP0,
    calibrated,
    targetHammingCount,
    targetHammingRate,
    ...(eitherPassHammingCount !== undefined ? { eitherPassHammingCount } : {}),
    binomialPValue,
    alphaDrift,
    alphaSwap,
    verdict,
  };
}
