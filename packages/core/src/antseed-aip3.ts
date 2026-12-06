import { randomInt } from "node:crypto";
import {
  CONTRAST_LIVE_PROBES,
  evaluateContrastBinomialTest,
  type ContrastBinomialResult,
  type ContrastProbeCategory,
  type ProbeProfile,
} from "./contrast-probes.js";
import {
  buildEip712Attestation,
  canonicalizeJson,
  deriveEd25519PublicKeyPem,
  generateEd25519Keypair,
  sha256Hex,
  signScorecardEd25519,
  signScorecardEip712,
} from "./crypto.js";
import { DEMO_CALIBRATION } from "./fixtures.js";
import { scoreEvidenceBundle, verifyStapledScorecard } from "./stats.js";
import type {
  Aip3VerificationClaims,
  AssayEip712Attestation,
  AssayScorecard,
  AuditVerdict,
  EvidenceBundle,
  SampleTrace,
  TokenLogprob,
} from "./types.js";

/** AntSeed AIP-3 verdict taxonomy for pluggable model verifiers. */
export type Aip3Verdict = "SAME" | "DIFF" | "UNDETERMINED";

/** How Assay anchored the live audit verdict. */
export type LiveVerificationMode =
  | "REFERENCE_PREFILL"
  | "REFERENCE_DIFFERENTIAL"
  | "UNANCHORED_PREFLIGHT";

/** Comparison between claimed model ID and vendor-returned `payload.model`. */
export type ModelIdBindingStatus =
  | "MATCH"
  | "VARIANT_MISMATCH"
  | "UNDERSPECIFIED"
  | "MISSING";

/** Parity between target reasoning traces and reference reasoning traces. */
export type ReasoningParityStatus =
  | "MATCH"
  | "PARTIAL_MISMATCH"
  | "MISSING_ON_TARGET"
  | "EXTRA_ON_TARGET"
  | "UNKNOWN";

/** Cached reference probe outputs so multi-seller audits reuse one reference baseline. */
export interface ReferenceDifferentialCache {
  version: 1;
  modelId: string;
  referenceEndpoint: string;
  createdAt: number;
  probeProfile?: ProbeProfile;
  auditSeed?: number;
  probes: Array<{
    sampleId: string;
    response: string;
    pass2Response?: string;
    reasoningPresent: boolean;
    capabilityProbePassed: boolean;
    maxTokens?: number;
    promptTokens?: number;
    completionTokens?: number;
  }>;
  referenceSelfAgreement?: number;
  selfHammingRate?: number;
  selfDisagreementUpper99?: number;
  calibratedConsistentThreshold?: number;
  calibratedSwapThreshold?: number;
}

/** Per-probe summary exposed in `diagnostics.probeSummaries`. */
export interface LiveProbeSampleSummary {
  sampleId: string;
  capabilityPassed: boolean;
  observedModel?: string;
  reasoningPresent: boolean;
  truncated?: boolean;
  promptTokens?: number;
  completionTokens?: number;
  latencyMs?: number;
  peerId?: string;
  responseHeaders?: Record<string, string>;
  failed?: boolean;
  error?: string;
  targetPreview: string;
  referencePreview?: string;
  agreementScore?: number;
}

/** Summary of hidden wrapper injection / billed prompt-token bloat detection. */
export interface PromptBloatReport {
  detected: boolean;
  measuredProbes: number;
  medianTargetPromptTokens?: number;
  maxTargetPromptTokens?: number;
  medianReferencePromptTokens?: number;
  promptTokenRatio?: number;
  medianTargetLatencyMs?: number;
  reason?: string;
}

/** Rich diagnostic breakdown accompanying every live audit result. */
export interface LiveProbeDiagnostics {
  verificationMode: LiveVerificationMode;
  probeProfile?: ProbeProfile;
  observedModels: string[];
  observedPeerIds?: string[];
  observedServices?: string[];
  modelIdStatus: ModelIdBindingStatus;
  targetReasoningTraces: number;
  referenceReasoningTraces?: number;
  reasoningParity?: ReasoningParityStatus;
  referenceAgreementRate?: number;
  exactMatchRate?: number;
  referenceSelfAgreement?: number;
  calibratedConsistentThreshold?: number;
  calibratedSwapThreshold?: number;
  contrastStats?: ContrastBinomialResult;
  promptBloat?: PromptBloatReport;
  selfReportedLogprobsIgnored: boolean;
  auditSeed?: number;
  probeIds?: string[];
  failedProbes?: Array<{ sampleId: string; error: string }>;
  probeSummaries: LiveProbeSampleSummary[];
  findings: string[];
}

/** Context passed by an AIP-3 buyer node or CLI into a live verifier run. */
export interface Aip3VerifierContext {
  modelId: string;
  sellerEndpoint: string;
  providerEns?: string;
  epoch?: number;
  apiKey?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxTokens?: number;
  referenceEndpoint?: string;
  referenceModelId?: string;
  referenceApiKey?: string;
  referenceHeaders?: Record<string, string>;
  referenceMode?: "auto" | "differential" | "prefill";
  referenceCache?: ReferenceDifferentialCache;
  calibrateReference?: boolean;
  probeProfile?: ProbeProfile;
  probes?: readonly LiveProbePrompt[];
  auditSeed?: number;
  concurrency?: number;
  maxRetries?: number;
  signingPrivateKeyPem?: string;
  eip712PrivateKey?: `0x${string}`;
  eip712ChainId?: number;
  eip712VerifyingContract?: `0x${string}`;
  hcsTopicId?: string;
  hcsSequence?: number;
}

/** Side-by-side verdict comparison between behavioral checks and Assay purity scoring. */
export interface KbfVsAssayComparison {
  kbfVerdict: Aip3Verdict;
  assayVerdict: Aip3Verdict;
  assayPurityVerdict: AuditVerdict;
  divergent: boolean;
  explanation: string;
}

/** Result returned by Assay's live AIP-3 verifier audit. */
export interface Aip3AuditResult {
  verifierId: "assay-prefill-verifier";
  verdict: Aip3Verdict;
  latencyMs: number;
  logprobsSupported: boolean;
  scorecard: AssayScorecard;
  scorecardSha256: `0x${string}`;
  ed25519Signature: string;
  ed25519PublicKeyPem: string;
  eip712Attestation?: AssayEip712Attestation;
  eip712Signature?: `0x${string}`;
  eip712Signer?: `0x${string}`;
  eip712Domain?: { chainId: number; verifyingContract: `0x${string}` };
  claims: Aip3VerificationClaims;
  comparison: KbfVsAssayComparison;
  diagnostics: LiveProbeDiagnostics;
  referenceCache?: ReferenceDifferentialCache;
}

export const MIN_REFERENCE_SELF_AGREEMENT = 0.55;
export const MIN_DIFFERENTIAL_PROBES = 8;
export const MIN_OPEN_ENDED_DIFFERENTIAL_PROBES = 6;

export interface LiveProbePrompt {
  id: string;
  prompt: string;
  expectedSubstrings: string[];
  /** Whether to include in open-ended differential text-agreement scoring (default true). */
  includeInDifferential?: boolean;
  /** Comparison mode: text_agreement (default) or contrast_exact (binomial p-value). */
  comparisonMode?: "text_agreement" | "contrast_exact";
  contrastCategory?: ContrastProbeCategory;
}

export const DEFAULT_LIVE_PROBES: readonly LiveProbePrompt[] = [
  {
    id: "arith-gcd",
    prompt: "Compute gcd(84, 30) and reply concisely with the integer result.",
    expectedSubstrings: ["6"],
    includeInDifferential: false,
  },
  {
    id: "code-binary-search",
    prompt:
      "In Python, what time complexity is binary search on a sorted list? Answer briefly.",
    expectedSubstrings: ["O(log n)", "log"],
    includeInDifferential: false,
  },
  {
    id: "reasoning-bitshift",
    prompt: "What is 13 << 2 in binary arithmetic? Reply with the decimal number.",
    expectedSubstrings: ["52"],
    includeInDifferential: false,
  },
  {
    id: "struct-hash-chaining",
    prompt:
      "Explain in two concise sentences how a hash table resolves collisions using separate chaining.",
    expectedSubstrings: ["bucket", "chain", "linked", "list"],
    includeInDifferential: true,
  },
  {
    id: "sys-tcp-handshake",
    prompt:
      "Explain the TCP three-way handshake in two concise sentences, covering SYN, SYN-ACK, and ACK.",
    expectedSubstrings: ["SYN", "ACK"],
    includeInDifferential: true,
  },
  {
    id: "db-mvcc-isolation",
    prompt:
      "Explain in two concise sentences how MVCC (multi-version concurrency control) avoids read-write locks in databases.",
    expectedSubstrings: ["version", "snapshot", "read", "write"],
    includeInDifferential: true,
  },
  {
    id: "sec-tls-forward-secrecy",
    prompt:
      "Explain in two concise sentences why ephemeral Diffie-Hellman (ECDHE) provides forward secrecy in TLS.",
    expectedSubstrings: ["ephemeral", "key", "session", "compromise"],
    includeInDifferential: true,
  },
  {
    id: "dist-raft-quorum",
    prompt:
      "Explain in two concise sentences why Raft requires a strict majority quorum before committing a log entry.",
    expectedSubstrings: ["majority", "quorum", "leader", "commit"],
    includeInDifferential: true,
  },
  {
    id: "comp-ssa-form",
    prompt:
      "Explain in two concise sentences how Static Single Assignment (SSA) form and phi nodes simplify compiler dataflow analysis.",
    expectedSubstrings: ["single", "assigned", "phi", "variable"],
    includeInDifferential: true,
  },
];

function calibrateDifferentialThresholds(referenceSelfAgreement?: number): {
  consistentThreshold: number;
  swapThreshold: number;
} {
  if (typeof referenceSelfAgreement !== "number") {
    return { consistentThreshold: 0.9, swapThreshold: 0.6 };
  }
  const consistentThreshold = Number(
    Math.min(0.92, Math.max(0.6, referenceSelfAgreement * 0.9)).toFixed(4),
  );
  const swapThreshold = Number(
    Math.min(0.6, Math.max(0.35, referenceSelfAgreement * 0.6)).toFixed(4),
  );
  return { consistentThreshold, swapThreshold };
}

interface OpenAiChatResponse {
  model?: string;
  error?: { message?: string; type?: string; code?: string | number } | string;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
    };
    logprobs?: { content?: unknown[] | null } | null;
  }>;
}

export interface OpenAiCompletionResponse {
  model?: string;
  error?: { message?: string; type?: string; code?: string | number } | string;
  choices?: Array<{
    text?: string;
    logprobs?: {
      tokens?: string[];
      token_logprobs?: Array<number | null>;
      top_logprobs?: Array<Record<string, number> | null>;
      text_offset?: number[];
    } | null;
  }>;
}

interface EndpointProbeOutcome {
  probe: LiveProbePrompt;
  observedModel?: string;
  response: string;
  reasoningPresent: boolean;
  truncated?: boolean;
  promptTokens?: number;
  completionTokens?: number;
  latencyMs?: number;
  responseHeaders?: Record<string, string>;
  capabilityProbePassed: boolean;
  hasLogprobs: boolean;
  rejectedParamHint?: "seed" | "logprobs";
}

interface FetchContextMeta {
  label: string;
  url: string;
  probeId: string;
  phase: string;
  timeoutMs: number;
}

/** Map Assay's purity classification to the AntSeed AIP-3 verdict union. */
export function mapAssayToAip3Verdict(verdict: AuditVerdict): Aip3Verdict {
  switch (verdict) {
    case "CONSISTENT":
      return "SAME";
    case "QUANT_DRIFT":
    case "MODEL_SWAP":
      return "DIFF";
    default:
      return "UNDETERMINED";
  }
}

/** Compare behavioral Knowledge Boundary Fingerprinting (KBF) against Assay's verdict. */
export function compareWithKbfAuditor(
  scorecard: AssayScorecard,
  diagnostics?: LiveProbeDiagnostics,
): KbfVsAssayComparison {
  const kbfVerdict: Aip3Verdict = scorecard.capabilityProbePassed
    ? "SAME"
    : "DIFF";
  const assayVerdict = mapAssayToAip3Verdict(scorecard.verdict);

  if (assayVerdict === "UNDETERMINED") {
    let explanation: string;
    if (diagnostics?.verificationMode === "REFERENCE_PREFILL") {
      explanation =
        diagnostics.findings[0] ??
        "Reference prefill returned zero logprob tokens; failing closed as UNDETERMINED.";
    } else if (diagnostics?.selfReportedLogprobsIgnored) {
      explanation =
        "Target exposed self-reported logprobs, which are unforgeable only when scored against a reference model; supply a reference endpoint to verify FP16 purity.";
    } else {
      explanation =
        "No trusted reference endpoint or reference prefill logprobs provided; Assay failed closed rather than trusting unanchored target outputs.";
    }
    return {
      kbfVerdict,
      assayVerdict,
      assayPurityVerdict: scorecard.verdict,
      divergent: true,
      explanation,
    };
  }

  const divergent = kbfVerdict !== assayVerdict;
  if (divergent && kbfVerdict === "SAME" && assayVerdict === "DIFF") {
    const detail =
      diagnostics?.modelIdStatus === "VARIANT_MISMATCH"
        ? `response model ID mismatch caught (${diagnostics.observedModels.join(", ") || "unknown"})`
        : diagnostics?.verificationMode === "REFERENCE_DIFFERENTIAL"
          ? `reference agreement ${(Number(diagnostics.referenceAgreementRate ?? 0) * 100).toFixed(1)}% diverged from supplied reference (${scorecard.verdict})`
          : `silent ${scorecard.verdict} caught by reference token logprobs`;
    return {
      kbfVerdict,
      assayVerdict,
      assayPurityVerdict: scorecard.verdict,
      divergent: true,
      explanation: `KBF behavioral checks passed (${kbfVerdict}), missing ${detail}.`,
    };
  }

  if (diagnostics?.verificationMode === "REFERENCE_DIFFERENTIAL") {
    return {
      kbfVerdict,
      assayVerdict,
      assayPurityVerdict: scorecard.verdict,
      divergent,
      explanation: divergent
        ? `Behavioral check (${kbfVerdict}) diverged from reference differential verdict (${assayVerdict}).`
        : `Capability check and reference differential comparison agreed on ${assayVerdict} (${scorecard.verdict}, agreement ${(Number(diagnostics.referenceAgreementRate ?? 0) * 100).toFixed(1)}%).`,
    };
  }

  return {
    kbfVerdict,
    assayVerdict,
    assayPurityVerdict: scorecard.verdict,
    divergent,
    explanation: divergent
      ? `Behavioral check (${kbfVerdict}) diverged from Assay verifier verdict (${assayVerdict}).`
      : `Capability check and Assay verifier agreed on ${assayVerdict} (${scorecard.verdict}).`,
  };
}

function normalizeChatCompletionsUrl(rawEndpoint: string): string {
  const trimmed = rawEndpoint.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/v1/chat/completions")) return trimmed;
  if (trimmed.endsWith("/v1/completions")) {
    return `${trimmed.slice(0, -"/v1/completions".length)}/v1/chat/completions`;
  }
  if (trimmed.endsWith("/v1")) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

function normalizeCompletionsUrl(rawEndpoint: string): string {
  const trimmed = rawEndpoint.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/v1/completions")) return trimmed;
  if (trimmed.endsWith("/v1/chat/completions")) {
    return `${trimmed.slice(0, -"/v1/chat/completions".length)}/v1/completions`;
  }
  if (trimmed.endsWith("/v1")) return `${trimmed}/completions`;
  return `${trimmed}/v1/completions`;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesExpectedSubstring(
  response: string,
  expectedSubstrings: string[],
): boolean {
  if (expectedSubstrings.length === 0) return true;
  const lowerResp = response.toLowerCase();
  return expectedSubstrings.some((needle) => {
    if (/^\d+$/.test(needle)) {
      const re = new RegExp(`(?:^|[^\\d])${escapeRegExp(needle)}(?:[^\\d]|$)`);
      return re.test(lowerResp);
    }
    return lowerResp.includes(needle.toLowerCase());
  });
}

function tokenizeModelSlug(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const withoutVendor = trimmed.includes("/")
    ? trimmed.slice(trimmed.lastIndexOf("/") + 1)
    : trimmed;
  return withoutVendor
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Compare claimed model ID against the vendor-returned `payload.model`. */
export function checkModelIdBinding(
  claimedModelId: string,
  observedModel?: string,
): ModelIdBindingStatus {
  const claimedTokens = tokenizeModelSlug(claimedModelId);
  const observedTokens = tokenizeModelSlug(observedModel ?? "");
  if (observedTokens.length === 0) return "MISSING";
  if (claimedTokens.join("-") === observedTokens.join("-")) return "MATCH";

  const claimedSet = new Set(claimedTokens);
  const observedSet = new Set(observedTokens);
  const extraObserved = observedTokens.filter((tok) => !claimedSet.has(tok));
  if (extraObserved.length > 0) return "VARIANT_MISMATCH";

  const missingClaimed = claimedTokens.filter((tok) => !observedSet.has(tok));
  if (missingClaimed.length > 0) return "UNDERSPECIFIED";

  return "MATCH";
}

function extractContentAndReasoning(message?: {
  content?: string | null;
  reasoning_content?: string | null;
  reasoning?: string | null;
}): { response: string; reasoningPresent: boolean; usedReasoningFallback: boolean } {
  const rawContent = message?.content ?? "";
  const thinkMatches = Array.from(
    rawContent.matchAll(/<think>([\s\S]*?)<\/think>/gi),
    (m) => m[1].trim(),
  ).filter(Boolean);
  let cleanContent = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, "");

  // Handle bare closing </think> when reasoning starts without an opening <think> tag.
  const bareCloseIdx = cleanContent.search(/<\/think>/i);
  if (bareCloseIdx !== -1) {
    const head = cleanContent.slice(0, bareCloseIdx).trim();
    if (head) thinkMatches.push(head);
    cleanContent = cleanContent.slice(bareCloseIdx + "</think>".length);
  }

  // Handle truncated reasoning blocks where <think> opened before closing </think>.
  const danglingIdx = cleanContent.search(/<think>/i);
  if (danglingIdx !== -1) {
    const tail = cleanContent.slice(danglingIdx + "<think>".length).trim();
    if (tail) thinkMatches.push(tail);
    cleanContent = cleanContent.slice(0, danglingIdx);
  }
  cleanContent = cleanContent.trim();

  const fieldReasoning = [message?.reasoning_content, message?.reasoning]
    .map((s) => (typeof s === "string" ? s.trim() : ""))
    .filter(Boolean);
  const combinedReasoning = [...fieldReasoning, ...thinkMatches].join("\n").trim();

  return {
    response: cleanContent || combinedReasoning,
    reasoningPresent: combinedReasoning.length > 0,
    usedReasoningFallback: !cleanContent && combinedReasoning.length > 0,
  };
}

function formatApiErrorDetail(errField: unknown): string {
  if (typeof errField === "string") return errField;
  if (errField && typeof errField === "object") {
    const e = errField as { message?: string; code?: string | number; type?: string };
    return e.message ?? e.code?.toString() ?? e.type ?? JSON.stringify(errField);
  }
  return String(errField);
}

const MAX_ERROR_BODY_CHARS = 512;

function formatHttpErrorBody(rawBody: string, maxChars = MAX_ERROR_BODY_CHARS): string {
  const trimmed = rawBody.trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const detail = parsed.error ?? parsed.message ?? parsed.detail;
    if (detail !== undefined) {
      return formatApiErrorDetail(detail).slice(0, maxChars);
    }
  } catch {
    // Non-JSON error body
  }
  return trimmed.slice(0, maxChars);
}

const SAFE_RESPONSE_IDENTITY_HEADERS = [
  "x-antseed-peer-id",
  "x-antseed-service",
  "x-antseed-provider",
  "x-antseed-request-id",
  "x-provider",
  "x-seller-id",
] as const;

function sanitizeHeaders(headers?: Record<string, string>): Record<string, string> {
  if (!headers) return {};
  const out: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(headers)) {
    const key = rawKey.trim();
    if (!key || /[\r\n:]/.test(key)) {
      throw new Error(`Invalid HTTP header name '${rawKey}'`);
    }
    if (typeof rawVal !== "string" || /[\r\n]/.test(rawVal)) {
      throw new Error(`Invalid HTTP header value for '${key}'`);
    }
    out[key] = rawVal;
  }
  return out;
}

function buildRequestHeaders(
  apiKey?: string,
  customHeaders?: Record<string, string>,
): Record<string, string> {
  const cleaned = sanitizeHeaders(customHeaders);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...cleaned,
  };
  const hasAuthHeader = Object.keys(cleaned).some((k) => k.toLowerCase() === "authorization");
  if (apiKey && !hasAuthHeader) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

function extractIdentityResponseHeaders(res: Response): Record<string, string> | undefined {
  const captured: Record<string, string> = {};
  for (const name of SAFE_RESPONSE_IDENTITY_HEADERS) {
    const val = res.headers.get(name)?.trim();
    if (val) {
      captured[name] = val;
    }
  }
  return Object.keys(captured).length > 0 ? captured : undefined;
}

function isRetryableNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "TimeoutError" || err.name === "AbortError") return true;
  const code =
    (err as { cause?: { code?: string }; code?: string }).cause?.code ??
    (err as { code?: string }).code;
  return (
    code === "ECONNRESET" ||
    code === "EPIPE" ||
    code === "ETIMEDOUT" ||
    code === "UND_ERR_SOCKET" ||
    code === "UND_ERR_CONNECT_TIMEOUT" ||
    code === "EAI_AGAIN"
  );
}

const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);

function wrapNetworkError(err: unknown, meta: FetchContextMeta): Error {
  if (err instanceof Error) {
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return new Error(
        `${meta.label} endpoint (${meta.url}) timed out after ${meta.timeoutMs}ms on probe '${meta.probeId}' (${meta.phase})`,
      );
    }
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    const causeDetail = cause?.code ?? cause?.message;
    return new Error(
      `${meta.label} endpoint (${meta.url}) network error on probe '${meta.probeId}' (${meta.phase}): ${causeDetail ?? err.message}`,
    );
  }
  return new Error(
    `${meta.label} endpoint (${meta.url}) failed on probe '${meta.probeId}' (${meta.phase}): ${String(err)}`,
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryDelayMs(res: Response, attempt: number): number {
  const retryAfter = res.headers.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(5_000, Math.ceil(seconds * 1000));
    }
  }
  return Math.min(5_000, 500 * 2 ** attempt);
}

const MAX_HTTP_RESPONSE_BYTES = 1_048_576;

async function readResponseTextWithCap(
  res: Response,
  maxBytes = MAX_HTTP_RESPONSE_BYTES,
): Promise<string> {
  if (!res.body) {
    const txt = await res.text();
    if (Buffer.byteLength(txt, "utf8") > maxBytes) {
      throw new Error(`Response body exceeds ${maxBytes} byte cap`);
    }
    return txt;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`Response body exceeds ${maxBytes} byte cap`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}

async function fetchWithRetry(
  url: string,
  buildInit: () => RequestInit,
  maxRetries: number,
  meta: FetchContextMeta,
): Promise<Response> {
  let attempt = 0;
  while (true) {
    let res: Response;
    try {
      res = await fetch(url, {
        ...buildInit(),
        redirect: "manual",
        signal: AbortSignal.timeout(meta.timeoutMs),
      });
    } catch (err) {
      if (isRetryableNetworkError(err) && attempt < maxRetries) {
        const delayMs = Math.min(5_000, 500 * 2 ** attempt);
        attempt += 1;
        await sleep(delayMs);
        continue;
      }
      throw wrapNetworkError(err, meta);
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      throw new Error(
        `${meta.label} endpoint (${meta.url}) probe '${meta.probeId}' returned HTTP ${res.status}: Redirects are disallowed for security`,
      );
    }
    if (RETRYABLE_HTTP_STATUSES.has(res.status) && attempt < maxRetries) {
      await res.body?.cancel().catch(() => {});
      const delayMs = parseRetryDelayMs(res, attempt);
      attempt += 1;
      await sleep(delayMs);
      continue;
    }
    return res;
  }
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const limit = Math.max(1, Math.floor(concurrency));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (true) {
      const idx = nextIndex;
      nextIndex += 1;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => runWorker()),
  );
  return results;
}

async function fetchChatProbe(
  url: string,
  modelId: string,
  probe: LiveProbePrompt,
  options: {
    apiKey?: string;
    headers?: Record<string, string>;
    timeoutMs: number;
    maxRetries: number;
    requestSeed: boolean;
    seed: number;
    maxTokens: number;
    label: string;
    phase: string;
  },
): Promise<EndpointProbeOutcome> {
  const headers = buildRequestHeaders(options.apiKey, options.headers);

  const basePayload: Record<string, unknown> = {
    model: modelId,
    messages: [{ role: "user", content: probe.prompt }],
    temperature: 0,
    max_tokens: options.maxTokens,
  };

  const firstPayload: Record<string, unknown> = options.requestSeed
    ? { ...basePayload, seed: options.seed }
    : basePayload;

  const probeStartedAt = Date.now();
  const meta: FetchContextMeta = {
    label: options.label,
    url,
    probeId: probe.id,
    phase: options.phase,
    timeoutMs: options.timeoutMs,
  };

  let res = await fetchWithRetry(
    url,
    () => ({
      method: "POST",
      headers,
      body: JSON.stringify(firstPayload),
    }),
    options.maxRetries,
    meta,
  );

  let rejectedParamHint: "seed" | "logprobs" | undefined;
  if (
    !res.ok &&
    options.requestSeed &&
    (res.status === 400 || res.status === 422)
  ) {
    const errText = await readResponseTextWithCap(res).catch(() => "");
    const lowerErr = errText.toLowerCase();
    rejectedParamHint =
      lowerErr.includes("logprob") && !lowerErr.includes("seed")
        ? "logprobs"
        : "seed";
    res = await fetchWithRetry(
      url,
      () => ({
        method: "POST",
        headers,
        body: JSON.stringify(basePayload),
      }),
      options.maxRetries,
      meta,
    );
  }

  const responseHeaders = extractIdentityResponseHeaders(res);
  const contentType = res.headers.get("content-type") ?? "";
  const rawBody = await readResponseTextWithCap(res);
  if (!res.ok) {
    const formattedErr = formatHttpErrorBody(rawBody);
    throw new Error(
      `${options.label} endpoint (${url}) probe '${probe.id}' returned HTTP ${res.status}${formattedErr ? `: ${formattedErr}` : ""}`,
    );
  }

  let payload: OpenAiChatResponse;
  try {
    payload = JSON.parse(rawBody) as OpenAiChatResponse;
  } catch {
    throw new Error(
      `${options.label} endpoint (${url}) probe '${probe.id}' returned non-JSON HTTP ${res.status} (${contentType || "unknown"}): ${rawBody.slice(0, MAX_ERROR_BODY_CHARS)}`,
    );
  }

  if (payload.error) {
    throw new Error(
      `${options.label} endpoint (${url}) probe '${probe.id}' returned HTTP ${res.status} API error: ${formatApiErrorDetail(payload.error).slice(0, MAX_ERROR_BODY_CHARS)}`,
    );
  }

  if (!Array.isArray(payload.choices) || payload.choices.length === 0) {
    throw new Error(
      `${options.label} endpoint (${url}) probe '${probe.id}' returned empty choices array (HTTP ${res.status})`,
    );
  }

  const choice = payload.choices[0];
  const { response, reasoningPresent, usedReasoningFallback } = extractContentAndReasoning(choice?.message);
  if (!response) {
    throw new Error(
      `${options.label} endpoint (${url}) probe '${probe.id}' returned an empty completion`,
    );
  }

  const truncated = choice?.finish_reason === "length" || usedReasoningFallback;
  const promptTokens =
    typeof payload.usage?.prompt_tokens === "number" &&
    Number.isFinite(payload.usage.prompt_tokens) &&
    payload.usage.prompt_tokens >= 0
      ? payload.usage.prompt_tokens
      : undefined;
  const completionTokens =
    typeof payload.usage?.completion_tokens === "number" &&
    Number.isFinite(payload.usage.completion_tokens) &&
    payload.usage.completion_tokens >= 0
      ? payload.usage.completion_tokens
      : undefined;
  const latencyMs = Math.max(1, Date.now() - probeStartedAt);
  const capabilityProbePassed =
    matchesExpectedSubstring(response, probe.expectedSubstrings) &&
    !hasPaddingOrPromptCopy(probe.prompt, response);
  const rawContentLogprobs = choice?.logprobs?.content;
  const hasLogprobs =
    Array.isArray(rawContentLogprobs) && rawContentLogprobs.length > 0;

  return {
    probe,
    observedModel: payload.model?.trim() || undefined,
    response,
    reasoningPresent,
    ...(truncated ? { truncated: true } : {}),
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
    latencyMs,
    ...(responseHeaders ? { responseHeaders } : {}),
    capabilityProbePassed,
    hasLogprobs,
    rejectedParamHint,
  };
}

const MAX_PREFILL_TOKENS_PER_PROBE = 64;

function hasPaddingOrPromptCopy(prompt: string, response: string): boolean {
  const normPrompt = prompt.trim().replace(/\s+/g, " ").toLowerCase();
  const normResp = response.trim().replace(/\s+/g, " ").toLowerCase();
  if (
    normPrompt.length >= 24 &&
    normResp.includes(normPrompt.slice(0, Math.ceil(normPrompt.length * 0.6)))
  ) {
    return true;
  }
  const words = normResp.split(" ").filter(Boolean);
  if (words.length >= 24) {
    const fourGrams = new Set<string>();
    const total = words.length - 3;
    for (let i = 0; i < total; i++) {
      fourGrams.add(`${words[i]} ${words[i + 1]} ${words[i + 2]} ${words[i + 3]}`);
    }
    if (fourGrams.size / total < 0.5) {
      return true;
    }
  }
  return false;
}

function round4Parity(val: number): number {
  if (val === 0) return 0;
  const scaled = Math.floor(Math.abs(val) * 10_000 + 0.5) / 10_000;
  const signed = val < 0 ? -scaled : scaled;
  return signed === 0 ? 0 : signed;
}

function compareCodePoints(a: string, b: string): number {
  let ia = 0;
  let ib = 0;
  while (ia < a.length && ib < b.length) {
    const cpa = a.codePointAt(ia)!;
    const cpb = b.codePointAt(ib)!;
    if (cpa !== cpb) return cpa - cpb;
    ia += cpa > 0xffff ? 2 : 1;
    ib += cpb > 0xffff ? 2 : 1;
  }
  return a.length - b.length;
}

export function parseCompletionEchoLogprobs(
  payload: OpenAiCompletionResponse,
  promptPrefixLength: number,
): TokenLogprob[] | null {
  const lp = payload?.choices?.[0]?.logprobs;
  if (!lp || typeof lp !== "object" || !Array.isArray(lp.tokens) || lp.tokens.length === 0) {
    return null;
  }

  const tokens = lp.tokens;
  const tokenLogprobs = Array.isArray(lp.token_logprobs) ? lp.token_logprobs : [];
  const topLogprobs = Array.isArray(lp.top_logprobs) ? lp.top_logprobs : [];
  const offsets = lp.text_offset;
  if (!Array.isArray(offsets) || offsets.length < tokens.length) {
    return null;
  }

  const parsed: TokenLogprob[] = [];
  for (let i = 0; i < tokens.length && parsed.length < MAX_PREFILL_TOKENS_PER_PROBE; i++) {
    const offset = offsets[i];
    if (typeof offset !== "number" || !Number.isFinite(offset) || offset < promptPrefixLength) {
      continue;
    }
    const chosenLogprob = tokenLogprobs[i];
    if (typeof chosenLogprob !== "number" || !Number.isFinite(chosenLogprob)) {
      continue;
    }

    const rawTok = tokens[i];
    const token = typeof rawTok === "string" ? rawTok : rawTok == null ? "" : String(rawTok);
    const topDict = topLogprobs[i];
    const sortedTop: Array<[string, number]> =
      topDict && typeof topDict === "object" && !Array.isArray(topDict)
        ? Object.entries(topDict)
            .filter(
              (entry): entry is [string, number] =>
                typeof entry[1] === "number" && Number.isFinite(entry[1]),
            )
            .sort((a, b) => {
              if (b[1] !== a[1]) return b[1] - a[1];
              return compareCodePoints(a[0], b[0]);
            })
        : [];
    const top0 = sortedTop[0];
    const top1 = sortedTop[1];
    const top1Token = top0 ? top0[0] : token;
    const top1Logprob = top0 ? top0[1] : chosenLogprob;
    const top1Match = sortedTop.length > 0 ? top1Token === token : chosenLogprob > -0.25;

    let margin = 0;
    if (top1Match && top1) {
      margin = round4Parity(chosenLogprob - top1[1]);
    } else if (!top1Match) {
      margin = round4Parity(chosenLogprob - top1Logprob);
    }

    parsed.push({
      position: parsed.length,
      token,
      chosenLogprob: round4Parity(chosenLogprob),
      top1Token,
      top1Logprob: round4Parity(top1Logprob),
      top1Match,
      margin,
    });
  }

  return parsed.length > 0 ? parsed : null;
}

async function scoreCompletionPrefillOnReference(
  completionsUrl: string,
  refModelId: string,
  probeId: string,
  prompt: string,
  targetResponse: string,
  options: { apiKey?: string; headers?: Record<string, string>; timeoutMs: number; maxRetries: number },
): Promise<{ tokens: TokenLogprob[] | null; failureReason?: string }> {
  if (!targetResponse.trim()) {
    return { tokens: null, failureReason: "Target response was empty." };
  }

  const headers = buildRequestHeaders(options.apiKey, options.headers);

  const promptPrefix = `User: ${prompt}\nAssistant: `;
  const fullPrompt = `${promptPrefix}${targetResponse}`;

  const res = await fetchWithRetry(
    completionsUrl,
    () => ({
      method: "POST",
      headers,
      body: JSON.stringify({
        model: refModelId,
        prompt: fullPrompt,
        max_tokens: 0,
        echo: true,
        logprobs: 5,
      }),
    }),
    options.maxRetries,
    {
      label: "Reference",
      url: completionsUrl,
      probeId,
      phase: "prefill",
      timeoutMs: options.timeoutMs,
    },
  );

  if (!res.ok) {
    const errBody = await readResponseTextWithCap(res).catch(() => "");
    const formatted = formatHttpErrorBody(errBody);
    return {
      tokens: null,
      failureReason: `Reference /v1/completions returned HTTP ${res.status}${formatted ? `: ${formatted}` : ""}`,
    };
  }

  let rawBody: string;
  try {
    rawBody = await readResponseTextWithCap(res);
  } catch (err) {
    return {
      tokens: null,
      failureReason: err instanceof Error ? err.message : "Reference /v1/completions response exceeded cap",
    };
  }
  let payload: OpenAiCompletionResponse;
  try {
    payload = JSON.parse(rawBody) as OpenAiCompletionResponse;
  } catch {
    return {
      tokens: null,
      failureReason: `Reference /v1/completions returned non-JSON HTTP ${res.status}`,
    };
  }

  if (payload.error) {
    return {
      tokens: null,
      failureReason: `Reference /v1/completions API error: ${formatApiErrorDetail(payload.error).slice(0, MAX_ERROR_BODY_CHARS)}`,
    };
  }

  const tokens = parseCompletionEchoLogprobs(payload, promptPrefix.length);
  if (!tokens) {
    return {
      tokens: null,
      failureReason: "Reference /v1/completions omitted echo token_logprobs.",
    };
  }
  return { tokens };
}

function tokenizeAgreement(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9_]+|[^\s\w]/g) ?? [];
}

function computeMultisetDice(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;

  const countsA = new Map<string, number>();
  for (const item of a) {
    countsA.set(item, (countsA.get(item) ?? 0) + 1);
  }
  let intersection = 0;
  for (const item of b) {
    const count = countsA.get(item) ?? 0;
    if (count > 0) {
      intersection += 1;
      countsA.set(item, count - 1);
    }
  }
  return (2 * intersection) / (a.length + b.length);
}

/** Measure normalized prefix + n-gram agreement between reference and target outputs. */
export function computeTextAgreement(refText: string, targetText: string): number {
  const normRef = refText.trim().replace(/\s+/g, " ");
  const normTarget = targetText.trim().replace(/\s+/g, " ");
  if (!normRef && !normTarget) return 1;
  if (!normRef || !normTarget) return 0;
  if (normRef.toLowerCase() === normTarget.toLowerCase()) return 1;

  const refTokens = tokenizeAgreement(normRef);
  const targetTokens = tokenizeAgreement(normTarget);
  if (refTokens.length === 0 || targetTokens.length === 0) return 0;

  let commonPrefix = 0;
  const minLen = Math.min(refTokens.length, targetTokens.length);
  while (
    commonPrefix < minLen &&
    refTokens[commonPrefix] === targetTokens[commonPrefix]
  ) {
    commonPrefix += 1;
  }
  const prefixAgreement = commonPrefix / Math.max(refTokens.length, targetTokens.length);

  let ngramDice: number;
  if (refTokens.length >= 2 && targetTokens.length >= 2) {
    const refBigrams = refTokens
      .slice(0, -1)
      .map((t, i) => `${t}\u0000${refTokens[i + 1]}`);
    const targetBigrams = targetTokens
      .slice(0, -1)
      .map((t, i) => `${t}\u0000${targetTokens[i + 1]}`);
    ngramDice = computeMultisetDice(refBigrams, targetBigrams);
  } else {
    ngramDice = computeMultisetDice(refTokens, targetTokens);
  }

  return Number((0.35 * prefixAgreement + 0.65 * ngramDice).toFixed(6));
}

function summarizeModelIdStatus(
  claimedModelId: string,
  observedModels: string[],
): ModelIdBindingStatus {
  if (observedModels.length === 0) return "MISSING";
  const statuses = observedModels.map((m) => checkModelIdBinding(claimedModelId, m));
  if (statuses.includes("VARIANT_MISMATCH")) return "VARIANT_MISMATCH";
  if (statuses.includes("UNDERSPECIFIED")) return "UNDERSPECIFIED";
  if (statuses.includes("MATCH")) return "MATCH";
  return "MISSING";
}

function previewText(text: string): string {
  const cleaned = text.trim().replace(/\s+/g, " ");
  return cleaned.length > 96 ? `${cleaned.slice(0, 93)}...` : cleaned;
}

function buildDiagnosticsFindings(params: {
  verificationMode: LiveVerificationMode;
  modelIdStatus: ModelIdBindingStatus;
  observedModels: string[];
  claimedModelId: string;
  capabilityPassed: boolean;
  selfReportedLogprobsIgnored: boolean;
  rejectedParamHint?: "seed" | "logprobs";
  prefillFailureReason?: string;
  usedReferenceCache?: boolean;
  reasoningParity?: ReasoningParityStatus;
  targetReasoningTraces: number;
  referenceReasoningTraces?: number;
  probeCount: number;
  referenceAgreementRate?: number;
  referenceSelfAgreement?: number;
  calibratedConsistentThreshold?: number;
  calibratedSwapThreshold?: number;
  contrastStats?: ContrastBinomialResult;
  promptBloat?: PromptBloatReport;
  verdict: AuditVerdict;
}): string[] {
  const findings: string[] = [];

  if (params.modelIdStatus === "VARIANT_MISMATCH") {
    findings.push(
      `Model ID mismatch: claimed '${params.claimedModelId}' but endpoint returned '${params.observedModels.join(", ")}'.`,
    );
  } else if (params.modelIdStatus === "UNDERSPECIFIED") {
    findings.push(
      `Response returned generic model slug '${params.observedModels.join(", ")}' without full variant qualifiers.`,
    );
  } else if (params.modelIdStatus === "MISSING") {
    findings.push("Endpoint omitted the top-level response 'model' field.");
  }

  if (!params.capabilityPassed) {
    findings.push("Target failed one or more deterministic capability checks.");
  }

  if (params.rejectedParamHint === "seed") {
    findings.push(
      "Target endpoint rejected optional 'seed' parameter (HTTP 400/422); automatically retried with plain chat completion.",
    );
  } else if (params.rejectedParamHint === "logprobs") {
    findings.push(
      "Target endpoint rejected logprobs parameter (HTTP 400/422); automatically retried with plain chat completion.",
    );
  }

  if (params.prefillFailureReason) {
    findings.push(params.prefillFailureReason);
  }

  if (params.usedReferenceCache) {
    findings.push("Scored against cached reference differential baseline.");
  }

  if (params.selfReportedLogprobsIgnored) {
    findings.push(
      "Seller-reported greedy logprobs were ignored as standalone proof (under temperature=0 a surrogate always matches its own top-1 token).",
    );
  }

  if (params.reasoningParity === "MISSING_ON_TARGET") {
    findings.push(
      "Reference returned reasoning traces ('reasoning_content'/'reasoning'/'<think>'), while target omitted reasoning.",
    );
  } else if (params.reasoningParity === "EXTRA_ON_TARGET") {
    findings.push(
      "Target emitted reasoning traces while reference did not.",
    );
  } else if (params.reasoningParity === "PARTIAL_MISMATCH") {
    findings.push(
      `Partial reasoning parity mismatch: target returned reasoning on ${params.targetReasoningTraces}/${params.probeCount} probes vs reference ${params.referenceReasoningTraces ?? 0}/${params.probeCount}.`,
    );
  }

  if (
    params.verificationMode === "REFERENCE_DIFFERENTIAL" &&
    typeof params.referenceAgreementRate === "number"
  ) {
    findings.push(
      `Reference differential text agreement: ${(params.referenceAgreementRate * 100).toFixed(1)}%.`,
    );
    if (
      typeof params.referenceSelfAgreement === "number" &&
      typeof params.calibratedConsistentThreshold === "number" &&
      typeof params.calibratedSwapThreshold === "number"
    ) {
      findings.push(
        `Reference self-consistency: ${(params.referenceSelfAgreement * 100).toFixed(1)}% (calibrated consistent>=${(params.calibratedConsistentThreshold * 100).toFixed(1)}%, swap<${(params.calibratedSwapThreshold * 100).toFixed(1)}%).`,
      );
    }
    if (
      typeof params.referenceSelfAgreement === "number" &&
      params.referenceSelfAgreement < MIN_REFERENCE_SELF_AGREEMENT
    ) {
      findings.push(
        `Reference deployment self-consistency (${(params.referenceSelfAgreement * 100).toFixed(1)}%) fell below minimum ${(MIN_REFERENCE_SELF_AGREEMENT * 100).toFixed(1)}% floor; refusing to endorse consistency from an unstable baseline.`,
      );
    }
    if (
      (params.verdict === "QUANT_DRIFT" || params.verdict === "MODEL_SWAP") &&
      params.modelIdStatus !== "VARIANT_MISMATCH"
    ) {
      findings.push(
        "Output divergence reflects different quantization, fine-tune, or upstream weights relative to the supplied reference deployment.",
      );
    }
  }

  if (params.contrastStats && params.contrastStats.comparedProbes > 0) {
    const cs = params.contrastStats;
    const pText = cs.binomialPValue < 0.0001
      ? cs.binomialPValue.toExponential(2)
      : cs.binomialPValue.toFixed(4);
    const selfPart =
      typeof cs.selfHammingCount === "number" &&
      typeof cs.selfDisagreementUpper99 === "number"
        ? ` vs ref Clopper-Pearson 99% upper bound ${(cs.selfDisagreementUpper99 * 100).toFixed(1)}% (selfHamming=${cs.selfHammingCount}/${cs.comparedProbes})`
        : ` vs uncalibrated null floor ${(cs.nullDisagreementP0 * 100).toFixed(1)}%`;
    findings.push(
      `Contrast binomial test: ${cs.targetHammingCount}/${cs.comparedProbes} disagreements (${(cs.targetHammingRate * 100).toFixed(1)}%)${selfPart}, exact binomial p=${pText} -> ${cs.verdict}.`,
    );
  }

  if (params.promptBloat?.detected && params.promptBloat.reason) {
    findings.push(params.promptBloat.reason);
  }

  if (
    params.verificationMode === "UNANCHORED_PREFLIGHT" &&
    params.modelIdStatus !== "VARIANT_MISMATCH" &&
    params.capabilityPassed
  ) {
    findings.push(
      "Provide --reference-url or --reference-cache to anchor prefill logprobs or plain-text differential scoring.",
    );
  }

  return findings;
}

function stripModelOrgPrefix(modelId: string): string {
  const trimmed = modelId.trim().toLowerCase();
  const slashIdx = trimmed.lastIndexOf("/");
  return slashIdx !== -1 ? trimmed.slice(slashIdx + 1) : trimmed;
}

function referenceModelMatches(
  cacheModelId: string,
  targetModelId: string,
  referenceModelId?: string,
): boolean {
  const normCache = cacheModelId.trim().toLowerCase();
  const normTarget = targetModelId.trim().toLowerCase();
  if (normCache === normTarget) return true;
  if (referenceModelId && normCache === referenceModelId.trim().toLowerCase()) {
    return true;
  }
  const cacheBase = stripModelOrgPrefix(normCache);
  const targetBase = stripModelOrgPrefix(normTarget);
  return cacheBase.length > 0 && cacheBase === targetBase;
}

function normalizeExactText(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

function computeReasoningParityStatus(
  targetTraces: number,
  refTraces: number,
): ReasoningParityStatus {
  if (targetTraces === refTraces) return "MATCH";
  if (refTraces > 0 && targetTraces === 0) return "MISSING_ON_TARGET";
  if (refTraces === 0 && targetTraces > 0) return "EXTRA_ON_TARGET";
  return "PARTIAL_MISMATCH";
}

function selectDifferentialIndices(
  probes: readonly LiveProbePrompt[],
  refResponses: readonly string[],
): { activeIndices: number[]; autoExcludedCount: number } {
  const activeIndices: number[] = [];
  let autoExcludedCount = 0;
  for (let idx = 0; idx < probes.length; idx++) {
    const probe = probes[idx];
    const flag = probe.includeInDifferential;
    if (flag === false) continue;
    if (
      probe.comparisonMode !== "contrast_exact" &&
      flag === undefined &&
      tokenizeAgreement(refResponses[idx] ?? "").length < 4
    ) {
      autoExcludedCount += 1;
      continue;
    }
    activeIndices.push(idx);
  }
  if (activeIndices.length > 0 || autoExcludedCount > 0) {
    return { activeIndices, autoExcludedCount };
  }
  return { activeIndices: probes.map((_, idx) => idx), autoExcludedCount: 0 };
}

function computeMedianNumber(values: readonly number[]): number | undefined {
  const finite = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (finite.length === 0) return undefined;
  finite.sort((a, b) => a - b);
  const mid = Math.floor(finite.length / 2);
  return finite.length % 2 === 0
    ? Number(((finite[mid - 1] + finite[mid]) / 2).toFixed(2))
    : Number(finite[mid].toFixed(2));
}

function computePromptBloatReport(params: {
  probes: readonly LiveProbePrompt[];
  targetOutcomes: readonly EndpointProbeOutcome[];
  referencePromptTokens?: readonly (number | undefined)[];
}): PromptBloatReport {
  const targetTokens = params.targetOutcomes
    .map((o) => o.promptTokens)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const targetLatencies = params.targetOutcomes
    .map((o) => o.latencyMs)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const refTokens = (params.referencePromptTokens ?? []).filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );

  const medianTargetPromptTokens = computeMedianNumber(targetTokens);
  const maxTargetPromptTokens =
    targetTokens.length > 0 ? Math.max(...targetTokens) : undefined;
  const medianReferencePromptTokens = computeMedianNumber(refTokens);
  const medianTargetLatencyMs = computeMedianNumber(targetLatencies);

  let promptTokenRatio: number | undefined;
  let detected = false;
  let reason: string | undefined;

  if (
    medianTargetPromptTokens !== undefined &&
    medianReferencePromptTokens !== undefined &&
    medianReferencePromptTokens > 0
  ) {
    promptTokenRatio = Number(
      (medianTargetPromptTokens / medianReferencePromptTokens).toFixed(2),
    );
    if (
      medianTargetPromptTokens - medianReferencePromptTokens >= 250 &&
      promptTokenRatio >= 3.0
    ) {
      detected = true;
      reason = `Hidden prompt-bloat / wrapper injection detected: target billed median ${medianTargetPromptTokens} prompt_tokens vs reference ${medianReferencePromptTokens} (${promptTokenRatio}x${medianTargetLatencyMs ? `; median latency ${medianTargetLatencyMs}ms` : ""}).`;
    }
  } else if (medianTargetPromptTokens !== undefined) {
    const promptCharMed =
      computeMedianNumber(params.probes.map((p) => p.prompt.length)) ?? 80;
    const expectedCeiling = Math.max(300, Math.ceil(promptCharMed / 2) * 6);
    if (medianTargetPromptTokens >= expectedCeiling) {
      detected = true;
      reason = `Hidden prompt-bloat detected: target billed median ${medianTargetPromptTokens} prompt_tokens on short ~${Math.round(promptCharMed / 4)}-token probes (exceeds unanchored floor ${expectedCeiling}${medianTargetLatencyMs ? `; median latency ${medianTargetLatencyMs}ms` : ""}).`;
    }
  }

  return {
    detected,
    measuredProbes: targetTokens.length,
    ...(medianTargetPromptTokens !== undefined ? { medianTargetPromptTokens } : {}),
    ...(maxTargetPromptTokens !== undefined ? { maxTargetPromptTokens } : {}),
    ...(medianReferencePromptTokens !== undefined ? { medianReferencePromptTokens } : {}),
    ...(promptTokenRatio !== undefined ? { promptTokenRatio } : {}),
    ...(medianTargetLatencyMs !== undefined ? { medianTargetLatencyMs } : {}),
    ...(reason ? { reason } : {}),
  };
}

const VERDICT_SEVERITY: Record<AuditVerdict, number> = {
  MODEL_SWAP: 3,
  QUANT_DRIFT: 2,
  INSUFFICIENT_SAMPLES: 1,
  CONSISTENT: 0,
};

function mergeAuditVerdicts(a: AuditVerdict, b: AuditVerdict): AuditVerdict {
  return VERDICT_SEVERITY[a] >= VERDICT_SEVERITY[b] ? a : b;
}

type SellerSlotResult =
  | { ok: true; idx: number; outcome: EndpointProbeOutcome }
  | { ok: false; idx: number; probe: LiveProbePrompt; error: string };

interface RefBaselineEntry {
  response: string;
  pass2Response?: string;
  reasoningPresent: boolean;
  capabilityProbePassed: boolean;
  promptTokens?: number;
}

function evaluateDifferentialComparison(params: {
  probes: readonly LiveProbePrompt[];
  targetSlots: readonly SellerSlotResult[];
  probeSummaries: LiveProbeSampleSummary[];
  refEntries: readonly RefBaselineEntry[];
  activeIndices: readonly number[];
  modelIdStatus: ModelIdBindingStatus;
  targetCapabilityPassed: boolean;
  referenceSelfAgreement?: number;
  cachedSelfHammingRate?: number;
  cachedSelfDisagreementUpper99?: number;
  calibratedConsistentThreshold: number;
  calibratedSwapThreshold: number;
  hasFailedProbes: boolean;
}): {
  referenceReasoningTraces: number;
  comparedTargetReasoningTraces: number;
  reasoningParity: ReasoningParityStatus;
  referenceAgreementRate: number;
  exactMatchRate: number;
  contrastStats?: ContrastBinomialResult;
  verdictOverride: AuditVerdict;
} {
  const succeededSlots = params.targetSlots.filter(
    (s): s is Extract<SellerSlotResult, { ok: true }> => s.ok,
  );
  const comparedTargetReasoningTraces = succeededSlots.filter(
    (s) => s.outcome.reasoningPresent,
  ).length;
  const referenceReasoningTraces = succeededSlots.filter(
    (s) => params.refEntries[s.idx]?.reasoningPresent,
  ).length;
  const reasoningParity = computeReasoningParityStatus(
    comparedTargetReasoningTraces,
    referenceReasoningTraces,
  );

  const agreementsByIdx = new Map<number, number>();
  for (let idx = 0; idx < params.probes.length; idx++) {
    const refEntry = params.refEntries[idx];
    params.probeSummaries[idx].referencePreview = previewText(refEntry.response);
    const slot = params.targetSlots[idx];
    if (!slot.ok) continue;
    const s1 = computeTextAgreement(refEntry.response, slot.outcome.response);
    const s2 = refEntry.pass2Response
      ? computeTextAgreement(refEntry.pass2Response, slot.outcome.response)
      : 0;
    const score = Math.max(s1, s2);
    params.probeSummaries[idx].agreementScore = score;
    agreementsByIdx.set(idx, score);
  }

  const targetActiveIndices = params.activeIndices.filter((idx) => params.targetSlots[idx]?.ok);
  const openEndedIndices = targetActiveIndices.filter(
    (idx) => params.probes[idx].comparisonMode !== "contrast_exact",
  );
  const contrastIndices = targetActiveIndices.filter(
    (idx) => params.probes[idx].comparisonMode === "contrast_exact",
  );

  let contrastStats: ContrastBinomialResult | undefined;
  if (contrastIndices.length > 0) {
    const contrastPass1 = contrastIndices.map((idx) => params.refEntries[idx].response);
    const allContrastHavePass2 = contrastIndices.every(
      (idx) => typeof params.refEntries[idx].pass2Response === "string",
    );
    const contrastPass2 = allContrastHavePass2
      ? contrastIndices.map((idx) => params.refEntries[idx].pass2Response!)
      : undefined;
    const contrastTarget = contrastIndices.map((idx) => {
      const slot = params.targetSlots[idx];
      return slot.ok ? slot.outcome.response : "";
    });
    contrastStats = evaluateContrastBinomialTest({
      refPass1: contrastPass1,
      refPass2: contrastPass2,
      targetResponses: contrastTarget,
      cachedSelfHammingRate: params.cachedSelfHammingRate,
      cachedSelfDisagreementUpper99: params.cachedSelfDisagreementUpper99,
    });
  }

  const rateIndices =
    openEndedIndices.length > 0 ? openEndedIndices : targetActiveIndices;
  const diffAgreements = rateIndices.map((idx) => agreementsByIdx.get(idx) ?? 0);
  const exactCount = rateIndices.filter((idx) => {
    const slot = params.targetSlots[idx];
    if (!slot.ok) return false;
    const a = normalizeExactText(slot.outcome.response);
    if (!a) return false;
    const b1 = normalizeExactText(params.refEntries[idx].response);
    const b2 = normalizeExactText(params.refEntries[idx].pass2Response ?? "");
    return a === b1 || (b2.length > 0 && a === b2);
  }).length;

  const referenceAgreementRate =
    openEndedIndices.length === 0 && contrastStats
      ? Number((1 - contrastStats.targetHammingRate).toFixed(6))
      : diffAgreements.length > 0
        ? Number((diffAgreements.reduce((sum, s) => sum + s, 0) / diffAgreements.length).toFixed(6))
        : 0;
  const exactMatchRate =
    openEndedIndices.length === 0 && contrastStats
      ? Number((1 - contrastStats.targetHammingRate).toFixed(6))
      : rateIndices.length > 0
        ? Number((exactCount / rateIndices.length).toFixed(6))
        : 0;

  const refCapPassed = params.refEntries.every((p) => p.capabilityProbePassed);
  let verdictOverride: AuditVerdict;

  if (
    params.modelIdStatus === "VARIANT_MISMATCH" ||
    (refCapPassed && !params.targetCapabilityPassed) ||
    !params.targetCapabilityPassed
  ) {
    verdictOverride = "MODEL_SWAP";
  } else if (openEndedIndices.length === 0 && contrastStats) {
    verdictOverride =
      params.hasFailedProbes && contrastStats.verdict === "CONSISTENT"
        ? "INSUFFICIENT_SAMPLES"
        : contrastStats.verdict;
  } else {
    const openEndedActiveCount = params.activeIndices.filter(
      (idx) => params.probes[idx].comparisonMode !== "contrast_exact",
    ).length;
    let classicVerdict: AuditVerdict;
    if (
      params.probes.length < MIN_DIFFERENTIAL_PROBES ||
      openEndedActiveCount < MIN_OPEN_ENDED_DIFFERENTIAL_PROBES ||
      openEndedIndices.length === 0
    ) {
      classicVerdict = "INSUFFICIENT_SAMPLES";
    } else if (
      typeof params.referenceSelfAgreement === "number" &&
      params.referenceSelfAgreement < MIN_REFERENCE_SELF_AGREEMENT
    ) {
      classicVerdict = "INSUFFICIENT_SAMPLES";
    } else if (referenceAgreementRate < params.calibratedSwapThreshold) {
      classicVerdict = "MODEL_SWAP";
    } else if (params.hasFailedProbes) {
      classicVerdict =
        referenceAgreementRate < params.calibratedConsistentThreshold ||
        reasoningParity === "MISSING_ON_TARGET"
          ? "QUANT_DRIFT"
          : "INSUFFICIENT_SAMPLES";
    } else if (referenceAgreementRate < params.calibratedConsistentThreshold) {
      classicVerdict = "QUANT_DRIFT";
    } else if (reasoningParity === "MISSING_ON_TARGET") {
      classicVerdict = "QUANT_DRIFT";
    } else {
      classicVerdict = "CONSISTENT";
    }

    verdictOverride = contrastStats
      ? mergeAuditVerdicts(classicVerdict, contrastStats.verdict)
      : classicVerdict;
  }

  return {
    referenceReasoningTraces,
    comparedTargetReasoningTraces,
    reasoningParity,
    referenceAgreementRate,
    exactMatchRate,
    ...(contrastStats ? { contrastStats } : {}),
    verdictOverride,
  };
}

/**
 * Probe any live AntSeed or OpenAI-compatible endpoint sequentially, verify response
 * metadata & capability correctness, optionally anchor against a trusted reference
 * endpoint (teacher-forced prefill, differential agreement, or cached reference), and sign a scorecard.
 */
export async function probeOpenAiCompatibleEndpoint(
  ctx: Aip3VerifierContext,
): Promise<Aip3AuditResult> {
  const startedAt = Date.now();
  const windowStart = Math.floor(startedAt / 1000);
  const sellerUrl = normalizeChatCompletionsUrl(ctx.sellerEndpoint);
  const providerEns =
    ctx.providerEns?.trim() || "live-seller.providers.assay.eth";
  const timeoutMs = ctx.timeoutMs ?? 30_000;
  const concurrency = ctx.concurrency ?? 1;
  const maxRetries = ctx.maxRetries ?? 3;
  const sellerHeaders = sanitizeHeaders(ctx.headers);
  const referenceHeaders = sanitizeHeaders(ctx.referenceHeaders);
  const probeProfile: ProbeProfile =
    ctx.probeProfile ??
    ctx.referenceCache?.probeProfile ??
    (ctx.probes?.some((p) => p.comparisonMode === "contrast_exact")
      ? ctx.probes.some((p) => p.comparisonMode !== "contrast_exact")
        ? "deep"
        : "contrast"
      : "fast");
  const activeProbes: readonly LiveProbePrompt[] =
    ctx.probes && ctx.probes.length > 0
      ? ctx.probes
      : probeProfile === "contrast"
        ? CONTRAST_LIVE_PROBES
        : probeProfile === "deep"
          ? [...DEFAULT_LIVE_PROBES, ...CONTRAST_LIVE_PROBES]
          : DEFAULT_LIVE_PROBES;
  const auditSeed =
    typeof ctx.auditSeed === "number" && Number.isInteger(ctx.auditSeed)
      ? ctx.auditSeed
      : randomInt(1, 2_147_483_647);
  const probeIds = activeProbes.map((p) => p.id);

  let matchedCached: ReferenceDifferentialCache["probes"] | undefined;
  if (ctx.referenceCache) {
    if (
      !referenceModelMatches(
        ctx.referenceCache.modelId,
        ctx.modelId,
        ctx.referenceModelId,
      )
    ) {
      throw new Error(
        `Reference cache modelId '${ctx.referenceCache.modelId}' does not match target modelId '${ctx.modelId}'`,
      );
    }
    const cachedById = new Map(
      ctx.referenceCache.probes.map((p) => [p.sampleId, p]),
    );
    matchedCached = activeProbes.map((probe) => {
      const entry = cachedById.get(probe.id);
      if (!entry) {
        throw new Error(`Reference cache is missing probe '${probe.id}'`);
      }
      return entry;
    });
  }

  const baseMaxTokens =
    typeof ctx.maxTokens === "number" && Number.isInteger(ctx.maxTokens)
      ? Math.min(16_384, Math.max(64, ctx.maxTokens))
      : probeProfile === "contrast"
        ? 512
        : 1536;
  const probeMaxTokensList = activeProbes.map((_probe, idx) => {
    const cachedMax = matchedCached?.[idx]?.maxTokens;
    return typeof cachedMax === "number" && Number.isInteger(cachedMax) && cachedMax > 0
      ? cachedMax
      : baseMaxTokens + ((Math.abs(auditSeed) + idx * 37) % 512);
  });

  let rejectedParamHint: "seed" | "logprobs" | undefined;
  let disableOptionalParams = false;
  const targetSlots = await runWithConcurrency<LiveProbePrompt, SellerSlotResult>(
    activeProbes,
    concurrency,
    async (probe, idx) => {
      try {
        const outcome = await fetchChatProbe(sellerUrl, ctx.modelId, probe, {
          apiKey: ctx.apiKey,
          headers: sellerHeaders,
          timeoutMs,
          maxRetries,
          requestSeed: !disableOptionalParams,
          seed: auditSeed + idx,
          maxTokens: probeMaxTokensList[idx],
          label: "Seller",
          phase: "target-chat",
        });
        if (outcome.rejectedParamHint) {
          rejectedParamHint = outcome.rejectedParamHint;
          disableOptionalParams = true;
        }
        return { ok: true, idx, outcome };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, idx, probe, error: message };
      }
    },
  );

  const succeededSlots = targetSlots.filter(
    (slot): slot is Extract<SellerSlotResult, { ok: true }> => slot.ok,
  );
  const failedSlots = targetSlots.filter(
    (slot): slot is Extract<SellerSlotResult, { ok: false }> => !slot.ok,
  );
  if (succeededSlots.length === 0) {
    throw new Error(failedSlots[0]?.error ?? "All seller probes failed");
  }

  const failedProbes = failedSlots.map((slot) => ({
    sampleId: slot.probe.id,
    error: slot.error,
  }));
  const targetOutcomes = succeededSlots.map((slot) => slot.outcome);
  const truncatedProbeIds = new Set<string>(
    targetOutcomes.filter((o) => o.truncated).map((o) => o.probe.id),
  );

  const logprobsSupported = targetOutcomes.some((o) => o.hasLogprobs);
  const observedModels = Array.from(
    new Set(
      targetOutcomes
        .map((o) => o.observedModel)
        .filter((m): m is string => Boolean(m)),
    ),
  );
  const observedPeerIds = Array.from(
    new Set(
      targetOutcomes
        .map((o) => o.responseHeaders?.["x-antseed-peer-id"])
        .filter((v): v is string => Boolean(v)),
    ),
  );
  const observedServices = Array.from(
    new Set(
      targetOutcomes
        .map((o) => o.responseHeaders?.["x-antseed-service"])
        .filter((v): v is string => Boolean(v)),
    ),
  );
  const modelIdStatus = summarizeModelIdStatus(ctx.modelId, observedModels);
  let targetReasoningTraces = targetOutcomes.filter(
    (o) => o.reasoningPresent,
  ).length;
  const targetCapabilityPassed = targetOutcomes.every(
    (o) => o.capabilityProbePassed,
  );

  let verificationMode: LiveVerificationMode = "UNANCHORED_PREFLIGHT";
  let referenceReasoningTraces: number | undefined;
  let reasoningParity: ReasoningParityStatus | undefined;
  let referenceAgreementRate: number | undefined;
  let exactMatchRate: number | undefined;
  let referenceSelfAgreement: number | undefined;
  let calibratedConsistentThreshold: number | undefined;
  let calibratedSwapThreshold: number | undefined;
  let contrastStats: ContrastBinomialResult | undefined;
  let referencePromptTokens: Array<number | undefined> | undefined;
  let prefillFailureReason: string | undefined;
  let usedReferenceCache = false;
  let builtReferenceCache: ReferenceDifferentialCache | undefined;
  let referenceHashSha256: string | undefined;
  let autoExcludedShortProbes = 0;
  let openEndedDifferentialCount = activeProbes.filter(
    (p) => p.includeInDifferential !== false && p.comparisonMode !== "contrast_exact",
  ).length;

  const probeSummaries: LiveProbeSampleSummary[] = targetSlots.map((slot) => {
    if (!slot.ok) {
      return {
        sampleId: slot.probe.id,
        capabilityPassed: false,
        reasoningPresent: false,
        failed: true,
        error: slot.error,
        targetPreview: "",
      };
    }
    const o = slot.outcome;
    const peerId = o.responseHeaders?.["x-antseed-peer-id"];
    return {
      sampleId: o.probe.id,
      capabilityPassed: o.capabilityProbePassed,
      observedModel: o.observedModel,
      reasoningPresent: o.reasoningPresent,
      ...(o.truncated ? { truncated: true } : {}),
      ...(o.promptTokens !== undefined ? { promptTokens: o.promptTokens } : {}),
      ...(o.completionTokens !== undefined ? { completionTokens: o.completionTokens } : {}),
      ...(o.latencyMs !== undefined ? { latencyMs: o.latencyMs } : {}),
      ...(peerId ? { peerId } : {}),
      ...(o.responseHeaders ? { responseHeaders: o.responseHeaders } : {}),
      targetPreview: previewText(o.response),
    };
  });

  let samples: SampleTrace[] = targetOutcomes.map((o) => ({
    sampleId: o.probe.id,
    samplingClass: "greedy",
    prompt: o.probe.prompt,
    response: o.response,
    capabilityProbePassed: o.capabilityProbePassed,
    tokens: [],
  }));

  let differentialVerdictOverride: AuditVerdict | null = null;
  let referenceMinTokens = 6;

  if (ctx.referenceCache && matchedCached) {
    usedReferenceCache = true;
    verificationMode = "REFERENCE_DIFFERENTIAL";
    referenceHashSha256 = sha256Hex(canonicalizeJson(ctx.referenceCache));

    const selection = selectDifferentialIndices(
      activeProbes,
      matchedCached.map((p) => p.response),
    );
    const activeIndices = selection.activeIndices;
    autoExcludedShortProbes = selection.autoExcludedCount;
    openEndedDifferentialCount = activeIndices.length;

    const allHavePass2 = matchedCached.every(
      (p) => typeof p.pass2Response === "string",
    );
    const someHavePass2 = matchedCached.some(
      (p) => typeof p.pass2Response === "string",
    );
    if (someHavePass2 && !allHavePass2) {
      throw new Error(
        "Reference cache has partial pass2Response entries; provide pass2Response on all probes or omit pass2Response",
      );
    }
    if (allHavePass2) {
      const selfScores = activeIndices.map((idx) =>
        computeTextAgreement(
          matchedCached![idx].response,
          matchedCached![idx].pass2Response!,
        ),
      );
      referenceSelfAgreement =
        selfScores.length > 0
          ? Number(
              (
                selfScores.reduce((sum, score) => sum + score, 0) /
                selfScores.length
              ).toFixed(6),
            )
          : 1;
    } else if (
      typeof ctx.referenceCache.referenceSelfAgreement === "number" &&
      Number.isFinite(ctx.referenceCache.referenceSelfAgreement) &&
      ctx.referenceCache.referenceSelfAgreement >= 0 &&
      ctx.referenceCache.referenceSelfAgreement <= 1
    ) {
      referenceSelfAgreement = ctx.referenceCache.referenceSelfAgreement;
    } else {
      throw new Error(
        "Reference cache must include pass2Response on probes or finite referenceSelfAgreement in [0, 1]",
      );
    }

    referencePromptTokens = matchedCached.map((p) => p.promptTokens);

    // Recompute thresholds from measured referenceSelfAgreement rather than trusting cached threshold values.
    const defaultThresholds = calibrateDifferentialThresholds(referenceSelfAgreement);
    calibratedConsistentThreshold = defaultThresholds.consistentThreshold;
    calibratedSwapThreshold = defaultThresholds.swapThreshold;

    const evaluated = evaluateDifferentialComparison({
      probes: activeProbes,
      targetSlots,
      probeSummaries,
      refEntries: matchedCached,
      activeIndices,
      modelIdStatus,
      targetCapabilityPassed,
      referenceSelfAgreement,
      cachedSelfHammingRate: ctx.referenceCache.selfHammingRate,
      cachedSelfDisagreementUpper99: ctx.referenceCache.selfDisagreementUpper99,
      calibratedConsistentThreshold,
      calibratedSwapThreshold,
      hasFailedProbes: failedProbes.length > 0,
    });
    referenceReasoningTraces = evaluated.referenceReasoningTraces;
    targetReasoningTraces = evaluated.comparedTargetReasoningTraces;
    reasoningParity = evaluated.reasoningParity;
    referenceAgreementRate = evaluated.referenceAgreementRate;
    exactMatchRate = evaluated.exactMatchRate;
    contrastStats = evaluated.contrastStats;
    differentialVerdictOverride = evaluated.verdictOverride;
    referenceMinTokens = 0;
  } else if (ctx.referenceEndpoint?.trim()) {
    const refEndpoint = ctx.referenceEndpoint.trim();
    const refModelId = ctx.referenceModelId?.trim() || ctx.modelId;
    const trimmedRef = refEndpoint.replace(/\/+$/, "");
    const requestedMode = ctx.referenceMode ?? "auto";

    const tryPrefill =
      requestedMode === "prefill" ||
      (requestedMode === "auto" &&
        !trimmedRef.endsWith("/v1/chat/completions"));
    let prefillTokensBySample: Array<TokenLogprob[] | null> | null = null;

    if (tryPrefill) {
      const refCompletionsUrl = normalizeCompletionsUrl(refEndpoint);
      const firstResult = await scoreCompletionPrefillOnReference(
        refCompletionsUrl,
        refModelId,
        targetOutcomes[0].probe.id,
        targetOutcomes[0].probe.prompt,
        targetOutcomes[0].response,
        {
          apiKey: ctx.referenceApiKey,
          headers: referenceHeaders,
          timeoutMs,
          maxRetries,
        },
      );

      if (firstResult.tokens && firstResult.tokens.length > 0) {
        const restResults = await runWithConcurrency(
          targetOutcomes.slice(1),
          concurrency,
          (o) =>
            scoreCompletionPrefillOnReference(
              refCompletionsUrl,
              refModelId,
              o.probe.id,
              o.probe.prompt,
              o.response,
              {
                apiKey: ctx.referenceApiKey,
                headers: referenceHeaders,
                timeoutMs,
                maxRetries,
              },
            ),
        );
        const allTokens = [firstResult.tokens, ...restResults.map((r) => r.tokens)];
        const allSucceeded = allTokens.every(
          (list) => Array.isArray(list) && list.length > 0,
        );
        if (allSucceeded) {
          prefillTokensBySample = allTokens;
          verificationMode = "REFERENCE_PREFILL";
          samples = targetOutcomes.map((o, idx) => ({
            sampleId: o.probe.id,
            samplingClass: "greedy",
            prompt: o.probe.prompt,
            response: o.response,
            capabilityProbePassed: o.capabilityProbePassed,
            tokens: prefillTokensBySample?.[idx] ?? [],
          }));
        } else if (requestedMode === "prefill") {
          verificationMode = "REFERENCE_PREFILL";
          prefillFailureReason =
            restResults.find((r) => r.failureReason)?.failureReason ??
            "One or more reference prefill probes failed or lacked text_offset.";
        }
      } else if (requestedMode === "prefill") {
        verificationMode = "REFERENCE_PREFILL";
        prefillFailureReason =
          firstResult.failureReason ??
          "Reference prefill returned zero logprob tokens.";
      }
    }

    if (
      verificationMode !== "REFERENCE_PREFILL" &&
      requestedMode !== "prefill"
    ) {
      verificationMode = "REFERENCE_DIFFERENTIAL";
      const refChatUrl = normalizeChatCompletionsUrl(refEndpoint);
      let refDisableOptionalParams = false;
      const refOutcomes = await runWithConcurrency(
        activeProbes,
        concurrency,
        async (probe, idx) => {
          const outcome = await fetchChatProbe(refChatUrl, refModelId, probe, {
            apiKey: ctx.referenceApiKey,
            headers: referenceHeaders,
            timeoutMs,
            maxRetries,
            requestSeed: !refDisableOptionalParams,
            seed: auditSeed + idx,
            maxTokens: probeMaxTokensList[idx],
            label: "Reference",
            phase: "reference-pass-1",
          });
          if (outcome.rejectedParamHint) {
            refDisableOptionalParams = true;
          }
          return outcome;
        },
      );
      for (const o of refOutcomes) {
        if (o.truncated) truncatedProbeIds.add(o.probe.id);
      }

      const selection = selectDifferentialIndices(
        activeProbes,
        refOutcomes.map((o) => o.response),
      );
      const activeIndices = selection.activeIndices;
      autoExcludedShortProbes = selection.autoExcludedCount;
      openEndedDifferentialCount = activeIndices.length;

      const calibrate = ctx.calibrateReference !== false;
      let refOutcomes2: EndpointProbeOutcome[] | undefined;
      if (calibrate) {
        refOutcomes2 = await runWithConcurrency(
          activeProbes,
          concurrency,
          async (probe, idx) => {
            const outcome = await fetchChatProbe(refChatUrl, refModelId, probe, {
              apiKey: ctx.referenceApiKey,
              headers: referenceHeaders,
              timeoutMs,
              maxRetries,
              requestSeed: !refDisableOptionalParams,
              seed: ((Math.abs(auditSeed) + 1_000_003 + idx) % 2_147_483_647) || 1,
              maxTokens: probeMaxTokensList[idx],
              label: "Reference",
              phase: "reference-calibration-pass-2",
            });
            if (outcome.rejectedParamHint) {
              refDisableOptionalParams = true;
            }
            return outcome;
          },
        );
        for (const o of refOutcomes2) {
          if (o.truncated) truncatedProbeIds.add(o.probe.id);
        }
        const selfScores = activeIndices.map((idx) =>
          computeTextAgreement(
            refOutcomes[idx].response,
            refOutcomes2![idx].response,
          ),
        );
        referenceSelfAgreement =
          selfScores.length > 0
            ? Number(
                (
                  selfScores.reduce((sum, score) => sum + score, 0) /
                  selfScores.length
                ).toFixed(6),
              )
            : 1;
        const calibrated = calibrateDifferentialThresholds(
          referenceSelfAgreement,
        );
        calibratedConsistentThreshold = calibrated.consistentThreshold;
        calibratedSwapThreshold = calibrated.swapThreshold;
      } else {
        const uncalibrated = calibrateDifferentialThresholds();
        calibratedConsistentThreshold = uncalibrated.consistentThreshold;
        calibratedSwapThreshold = uncalibrated.swapThreshold;
      }

      const refEntries: RefBaselineEntry[] = refOutcomes.map((o, idx) => ({
        response: o.response,
        ...(refOutcomes2 ? { pass2Response: refOutcomes2[idx].response } : {}),
        reasoningPresent: o.reasoningPresent,
        capabilityProbePassed: o.capabilityProbePassed,
        promptTokens: o.promptTokens,
      }));
      referencePromptTokens = refOutcomes.map((o) => o.promptTokens);

      const evaluated = evaluateDifferentialComparison({
        probes: activeProbes,
        targetSlots,
        probeSummaries,
        refEntries,
        activeIndices,
        modelIdStatus,
        targetCapabilityPassed,
        referenceSelfAgreement,
        calibratedConsistentThreshold,
        calibratedSwapThreshold,
        hasFailedProbes: failedProbes.length > 0,
      });
      referenceReasoningTraces = evaluated.referenceReasoningTraces;
      targetReasoningTraces = evaluated.comparedTargetReasoningTraces;
      reasoningParity = evaluated.reasoningParity;
      referenceAgreementRate = evaluated.referenceAgreementRate;
      exactMatchRate = evaluated.exactMatchRate;
      contrastStats = evaluated.contrastStats;
      differentialVerdictOverride = evaluated.verdictOverride;
      referenceMinTokens = 0;

      builtReferenceCache = {
        version: 1,
        modelId: refModelId,
        referenceEndpoint: refChatUrl,
        createdAt: Math.floor(Date.now() / 1000),
        ...(probeProfile !== "fast" ? { probeProfile } : {}),
        auditSeed,
        probes: refOutcomes.map((o, idx) => ({
          sampleId: o.probe.id,
          response: o.response,
          ...(refOutcomes2 ? { pass2Response: refOutcomes2[idx].response } : {}),
          reasoningPresent: o.reasoningPresent,
          capabilityProbePassed: o.capabilityProbePassed,
          maxTokens: probeMaxTokensList[idx],
          ...(o.promptTokens !== undefined ? { promptTokens: o.promptTokens } : {}),
          ...(o.completionTokens !== undefined ? { completionTokens: o.completionTokens } : {}),
        })),
        referenceSelfAgreement,
        ...(contrastStats?.selfHammingRate !== undefined
          ? { selfHammingRate: contrastStats.selfHammingRate }
          : {}),
        ...(contrastStats?.selfDisagreementUpper99 !== undefined
          ? { selfDisagreementUpper99: contrastStats.selfDisagreementUpper99 }
          : {}),
        calibratedConsistentThreshold,
        calibratedSwapThreshold,
      };
    }
    referenceHashSha256 = sha256Hex(
      builtReferenceCache
        ? canonicalizeJson(builtReferenceCache)
        : `${refModelId}@${refEndpoint}`,
    );
  }

  const promptBloat = computePromptBloatReport({
    probes: activeProbes,
    targetOutcomes,
    referencePromptTokens,
  });

  const windowEnd = Math.floor(Date.now() / 1000);
  const bundle: EvidenceBundle = {
    providerEns,
    claimedModelId: ctx.modelId,
    claimedArtifactSha256: sha256Hex(ctx.modelId),
    actualSimulationMode: "FP16_HONEST",
    windowStart,
    windowEnd,
    calibration: {
      greedy: { ...DEMO_CALIBRATION.greedy, minTokens: referenceMinTokens },
      sampled: DEMO_CALIBRATION.sampled,
    },
    samples,
  };

  let scorecard = scoreEvidenceBundle(bundle, {
    auditorId: "assay-prefill-verifier.auditors.assay.eth",
    hcsTopicId: ctx.hcsTopicId ?? "unanchored-local",
    hcsSequence: ctx.hcsSequence ?? 0,
    verificationMode,
    referenceHashSha256,
    referenceAgreementRate,
    referenceSelfAgreement,
    ...(probeProfile !== "fast" ? { probeProfile } : {}),
    ...(contrastStats ? { binomialPValue: contrastStats.binomialPValue } : {}),
    ...(contrastStats?.selfDisagreementUpper99 !== undefined
      ? { selfDisagreementUpper99: contrastStats.selfDisagreementUpper99 }
      : {}),
    ...(contrastStats ? { targetDisagreementRate: contrastStats.targetHammingRate } : {}),
    ...(promptBloat.detected ? { promptBloatDetected: true } : {}),
    auditSeed,
    probeIds,
  });

  if (differentialVerdictOverride) {
    scorecard = { ...scorecard, verdict: differentialVerdictOverride };
  } else if (modelIdStatus === "VARIANT_MISMATCH") {
    scorecard = { ...scorecard, verdict: "MODEL_SWAP" };
  }
  if (failedProbes.length > 0 && scorecard.verdict === "CONSISTENT") {
    scorecard = { ...scorecard, verdict: "INSUFFICIENT_SAMPLES" };
  }

  const findings = buildDiagnosticsFindings({
    verificationMode,
    modelIdStatus,
    observedModels,
    claimedModelId: ctx.modelId,
    capabilityPassed: targetCapabilityPassed,
    selfReportedLogprobsIgnored: logprobsSupported,
    rejectedParamHint,
    prefillFailureReason,
    usedReferenceCache,
    reasoningParity,
    targetReasoningTraces,
    referenceReasoningTraces,
    probeCount: targetOutcomes.length,
    referenceAgreementRate,
    referenceSelfAgreement,
    calibratedConsistentThreshold,
    calibratedSwapThreshold,
    contrastStats,
    promptBloat,
    verdict: scorecard.verdict,
  });
  if (failedProbes.length > 0) {
    findings.push(
      `${failedProbes.length}/${activeProbes.length} probe(s) failed (${failedProbes.map((f) => f.sampleId).join(", ")}); partial results preserved and CONSISTENT withheld.`,
    );
  }
  if (autoExcludedShortProbes > 0) {
    findings.push(
      `Auto-excluded ${autoExcludedShortProbes} short fixed-answer probe(s) (<4 reference tokens) from differential text-agreement averaging.`,
    );
  }
  if (truncatedProbeIds.size > 0) {
    const truncatedList = Array.from(truncatedProbeIds);
    findings.push(
      `${truncatedList.length} probe response(s) hit token limit or returned only reasoning tokens (${truncatedList.slice(0, 5).join(", ")}); consider increasing --max-tokens.`,
    );
  }
  if (observedPeerIds.length > 1) {
    findings.push(
      `Warning: ${observedPeerIds.length} distinct x-antseed-peer-id headers answered within a single audit (${observedPeerIds.join(", ")}).`,
    );
  }
  if (
    verificationMode === "REFERENCE_DIFFERENTIAL" &&
    (activeProbes.length < MIN_DIFFERENTIAL_PROBES ||
      openEndedDifferentialCount < MIN_OPEN_ENDED_DIFFERENTIAL_PROBES)
  ) {
    findings.push(
      `Differential audit requires at least ${MIN_DIFFERENTIAL_PROBES} total probes and ${MIN_OPEN_ENDED_DIFFERENTIAL_PROBES} open-ended probes; marked INSUFFICIENT_SAMPLES.`,
    );
  }

  const diagnostics: LiveProbeDiagnostics = {
    verificationMode,
    ...(probeProfile !== "fast" ? { probeProfile } : {}),
    observedModels,
    ...(observedPeerIds.length > 0 ? { observedPeerIds } : {}),
    ...(observedServices.length > 0 ? { observedServices } : {}),
    modelIdStatus,
    targetReasoningTraces,
    referenceReasoningTraces,
    reasoningParity,
    referenceAgreementRate,
    exactMatchRate,
    referenceSelfAgreement,
    calibratedConsistentThreshold,
    calibratedSwapThreshold,
    ...(contrastStats ? { contrastStats } : {}),
    ...(promptBloat.measuredProbes > 0 || promptBloat.detected ? { promptBloat } : {}),
    selfReportedLogprobsIgnored: logprobsSupported,
    auditSeed,
    probeIds,
    ...(failedProbes.length > 0 ? { failedProbes } : {}),
    probeSummaries,
    findings,
  };

  const privateKeyPem = ctx.signingPrivateKeyPem?.trim()
    ? ctx.signingPrivateKeyPem.trim()
    : generateEd25519Keypair().privateKeyPem;
  const publicKeyPem = deriveEd25519PublicKeyPem(privateKeyPem);

  const { scorecardSha256, signatureHex } = signScorecardEd25519(
    scorecard,
    privateKeyPem,
  );
  const claims = verifyStapledScorecard(
    scorecard,
    signatureHex,
    publicKeyPem,
    providerEns,
    ctx.modelId,
    windowEnd,
  );

  let eip712Attestation: AssayEip712Attestation | undefined;
  let eip712Signature: `0x${string}` | undefined;
  let eip712Signer: `0x${string}` | undefined;
  let eip712Domain: { chainId: number; verifyingContract: `0x${string}` } | undefined;
  if (ctx.eip712PrivateKey) {
    const chainId = ctx.eip712ChainId ?? 11155111;
    const verifyingContract =
      ctx.eip712VerifyingContract ?? "0x000000000000000000000000000000000000a55a";
    eip712Attestation = buildEip712Attestation(scorecard, scorecardSha256);
    const signed = await signScorecardEip712(
      eip712Attestation,
      ctx.eip712PrivateKey,
      chainId,
      verifyingContract,
    );
    eip712Signature = signed.signature;
    eip712Signer = signed.signer;
    eip712Domain = { chainId, verifyingContract };
  }

  const comparison = compareWithKbfAuditor(scorecard, diagnostics);

  return {
    verifierId: "assay-prefill-verifier",
    verdict: mapAssayToAip3Verdict(scorecard.verdict),
    latencyMs: Math.max(1, Date.now() - startedAt),
    logprobsSupported,
    scorecard,
    scorecardSha256,
    ed25519Signature: signatureHex,
    ed25519PublicKeyPem: publicKeyPem,
    ...(eip712Attestation
      ? { eip712Attestation, eip712Signature, eip712Signer, eip712Domain }
      : {}),
    claims,
    comparison,
    diagnostics,
    ...(builtReferenceCache ? { referenceCache: builtReferenceCache } : {}),
  };
}

/** Factory matching AntSeed AIP-3 pluggable verifier lifecycle (`id` + `runAudit`). */
export function createAssayAip3Verifier() {
  return {
    id: "assay-prefill-verifier" as const,
    runAudit: probeOpenAiCompatibleEndpoint,
  };
}
