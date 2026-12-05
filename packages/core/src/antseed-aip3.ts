import {
  generateEd25519Keypair,
  sha256Hex,
  signScorecardEd25519,
} from "./crypto.js";
import { DEMO_CALIBRATION } from "./fixtures.js";
import { scoreEvidenceBundle, verifyStapledScorecard } from "./stats.js";
import type {
  Aip3VerificationClaims,
  AssayScorecard,
  AuditVerdict,
  EvidenceBundle,
  SampleTrace,
  TokenLogprob,
} from "./types.js";

/** AntSeed AIP-3 verdict taxonomy for pluggable model verifiers. */
export type Aip3Verdict = "SAME" | "DIFF" | "UNDETERMINED";

/** Context passed by an AIP-3 buyer node into a pluggable verifier run. */
export interface Aip3VerifierContext {
  modelId: string;
  sellerEndpoint: string;
  providerEns?: string;
  epoch?: number;
  apiKey?: string;
  timeoutMs?: number;
}

/** Side-by-side verdict comparison between AntSeed KBF behavioral checks and Assay prefill logprobs. */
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
  claims: Aip3VerificationClaims;
  comparison: KbfVsAssayComparison;
}

export interface LiveProbePrompt {
  id: string;
  prompt: string;
  expectedSubstrings: string[];
}

export const DEFAULT_LIVE_PROBES: readonly LiveProbePrompt[] = [
  {
    id: "arith-gcd",
    prompt: "Compute gcd(84, 30) and reply concisely with the integer result.",
    expectedSubstrings: ["6"],
  },
  {
    id: "code-binary-search",
    prompt: "In Python, what time complexity is binary search on a sorted list? Answer briefly.",
    expectedSubstrings: ["O(log n)", "log"],
  },
  {
    id: "reasoning-bitshift",
    prompt: "What is 13 << 2 in binary arithmetic? Reply with the decimal number.",
    expectedSubstrings: ["52"],
  },
];

interface OpenAiTopLogprob {
  token?: string;
  logprob?: number;
}

interface OpenAiTokenLogprob {
  token?: string;
  logprob?: number;
  top_logprobs?: OpenAiTopLogprob[];
}

interface OpenAiChatResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
    };
    logprobs?: { content?: OpenAiTokenLogprob[] | null } | null;
  }>;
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

/** Compare behavioral Knowledge Boundary Fingerprinting (KBF) against Assay's logprob purity verdict. */
export function compareWithKbfAuditor(
  scorecard: AssayScorecard,
): KbfVsAssayComparison {
  const kbfVerdict: Aip3Verdict = scorecard.capabilityProbePassed
    ? "SAME"
    : "DIFF";
  const assayVerdict = mapAssayToAip3Verdict(scorecard.verdict);

  if (assayVerdict === "UNDETERMINED") {
    return {
      kbfVerdict,
      assayVerdict,
      assayPurityVerdict: scorecard.verdict,
      divergent: true,
      explanation:
        "Endpoint did not expose sufficient token logprobs for cryptographic purity classification.",
    };
  }

  const divergent = kbfVerdict !== assayVerdict;
  if (divergent && kbfVerdict === "SAME" && assayVerdict === "DIFF") {
    return {
      kbfVerdict,
      assayVerdict,
      assayPurityVerdict: scorecard.verdict,
      divergent: true,
      explanation: `KBF behavioral checks passed (${kbfVerdict}), missing silent ${scorecard.verdict} caught by token logprobs.`,
    };
  }

  return {
    kbfVerdict,
    assayVerdict,
    assayPurityVerdict: scorecard.verdict,
    divergent,
    explanation: divergent
      ? `Behavioral check (${kbfVerdict}) diverged from Assay logprob verdict (${assayVerdict}).`
      : `KBF behavioral check and Assay prefill logprob verifier agreed on ${assayVerdict} (${scorecard.verdict}).`,
  };
}

function normalizeChatCompletionsUrl(rawEndpoint: string): string {
  const trimmed = rawEndpoint.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/v1/chat/completions")) return trimmed;
  if (trimmed.endsWith("/v1")) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

function parseOpenAiLogprobs(items: OpenAiTokenLogprob[]): TokenLogprob[] {
  return items.map((entry, idx) => {
    const token = entry.token ?? "";
    const chosenLogprob =
      typeof entry.logprob === "number" ? entry.logprob : -10;
    const topList = Array.isArray(entry.top_logprobs) ? entry.top_logprobs : [];
    const top0 = topList[0];
    const top1 = topList[1];
    const top1Token = top0?.token ?? token;
    const top1Logprob =
      typeof top0?.logprob === "number" ? top0.logprob : chosenLogprob;
    const top1Match =
      topList.length > 0 ? top1Token === token : chosenLogprob > -0.25;

    let margin = 0;
    if (top1Match && typeof top1?.logprob === "number") {
      margin = Number((chosenLogprob - top1.logprob).toFixed(4));
    } else if (!top1Match) {
      margin = Number((chosenLogprob - top1Logprob).toFixed(4));
    }

    return {
      position: idx,
      token,
      chosenLogprob: Number(chosenLogprob.toFixed(4)),
      top1Token,
      top1Logprob: Number(top1Logprob.toFixed(4)),
      top1Match,
      margin,
    };
  });
}

async function fetchSingleProbe(
  url: string,
  probe: LiveProbePrompt,
  ctx: Aip3VerifierContext,
): Promise<{ trace: SampleTrace; hasLogprobs: boolean }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (ctx.apiKey) {
    headers.Authorization = `Bearer ${ctx.apiKey}`;
  }

  const res = await fetch(url, {
    method: "POST",
    headers,
    signal: AbortSignal.timeout(ctx.timeoutMs ?? 30_000),
    body: JSON.stringify({
      model: ctx.modelId,
      messages: [{ role: "user", content: probe.prompt }],
      temperature: 0,
      max_tokens: 256,
      logprobs: true,
      top_logprobs: 5,
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(
      `Seller endpoint returned HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 160)}` : ""}`,
    );
  }

  const payload = (await res.json()) as OpenAiChatResponse;
  const choice = payload.choices?.[0];
  const response =
    choice?.message?.content?.trim() ||
    choice?.message?.reasoning_content?.trim() ||
    "";
  const lowerResp = response.toLowerCase();
  const capabilityProbePassed = probe.expectedSubstrings.some((needle) =>
    lowerResp.includes(needle.toLowerCase()),
  );

  const rawContentLogprobs = choice?.logprobs?.content;
  const hasLogprobs =
    Array.isArray(rawContentLogprobs) && rawContentLogprobs.length > 0;

  return {
    hasLogprobs,
    trace: {
      sampleId: probe.id,
      samplingClass: "greedy",
      prompt: probe.prompt,
      response,
      capabilityProbePassed,
      tokens: hasLogprobs ? parseOpenAiLogprobs(rawContentLogprobs) : [],
    },
  };
}

/**
 * Probe any live AntSeed or OpenAI-compatible `/v1/chat/completions` seller endpoint,
 * score token logprob purity, sign an Ed25519 JCS scorecard, and compare against KBF.
 */
export async function probeOpenAiCompatibleEndpoint(
  ctx: Aip3VerifierContext,
): Promise<Aip3AuditResult> {
  const startedAt = Date.now();
  const windowStart = Math.floor(startedAt / 1000);
  const url = normalizeChatCompletionsUrl(ctx.sellerEndpoint);
  const providerEns = ctx.providerEns?.trim() || "live-seller.providers.assay.eth";

  const results = await Promise.all(
    DEFAULT_LIVE_PROBES.map((probe) => fetchSingleProbe(url, probe, ctx)),
  );
  const logprobsSupported = results.some((r) => r.hasLogprobs);
  const windowEnd = Math.floor(Date.now() / 1000);

  const bundle: EvidenceBundle = {
    providerEns,
    claimedModelId: ctx.modelId,
    claimedArtifactSha256: sha256Hex(ctx.modelId),
    actualSimulationMode: "FP16_HONEST",
    windowStart,
    windowEnd,
    calibration: {
      greedy: { ...DEMO_CALIBRATION.greedy, minTokens: 6 },
      sampled: DEMO_CALIBRATION.sampled,
    },
    samples: results.map((r) => r.trace),
  };

  const scorecard = scoreEvidenceBundle(bundle, {
    auditorId: "assay-prefill-verifier.auditors.assay.eth",
  });
  const keypair = generateEd25519Keypair();
  const { scorecardSha256, signatureHex } = signScorecardEd25519(
    scorecard,
    keypair.privateKeyPem,
  );
  const claims = verifyStapledScorecard(
    scorecard,
    signatureHex,
    keypair.publicKeyPem,
    providerEns,
    ctx.modelId,
    windowEnd,
  );
  const comparison = compareWithKbfAuditor(scorecard);

  return {
    verifierId: "assay-prefill-verifier",
    verdict: mapAssayToAip3Verdict(scorecard.verdict),
    latencyMs: Math.max(1, Date.now() - startedAt),
    logprobsSupported,
    scorecard,
    scorecardSha256,
    ed25519Signature: signatureHex,
    ed25519PublicKeyPem: keypair.publicKeyPem,
    claims,
    comparison,
  };
}

/** Factory matching AntSeed AIP-3 pluggable verifier lifecycle (`id` + `runAudit`). */
export function createAssayAip3Verifier() {
  return {
    id: "assay-prefill-verifier" as const,
    runAudit: probeOpenAiCompatibleEndpoint,
  };
}
