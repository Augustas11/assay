import { randomBytes } from "node:crypto";
import { sha256Hex } from "./crypto.js";
import { isBlockedHostname } from "./ssrf.js";

/** Supported Arena competition categories. */
export type ArenaRoundCategory = "WEIGHT_PURITY" | "ZDR_RESELLER";

/** ZDR preflight hygiene classification observed from black-box error responses. */
export type ZdrErrorLeakStatus =
  | "PASS"
  | "LEAKS_INPUT"
  | "UPSTREAM_EXPOSED"
  | "UNKNOWN";

export interface ZdrResellerSignal {
  code: string;
  severity: "INFO" | "WARN" | "CRITICAL";
  summary: string;
}

export interface ZdrRedactedError {
  httpStatus: number;
  errorType: string;
  length: number;
  sha256: string;
  canaryReflected: boolean;
  upstreamVendorHints: string[];
  inferredEngineHint: string;
}

export interface ZdrProbeObservation {
  probeIndex: number;
  httpStatus: number;
  latencyMs: number;
  observedModel?: string;
  systemFingerprint?: string;
  completionIdPrefix?: string;
  responseHeaders?: Record<string, string>;
}

export interface ZdrResellerEvidenceInput {
  claimedModelId: string;
  claimedProvider?: string;
  claimedEngine?: string;
  observations: ZdrProbeObservation[];
  canaryError?: ZdrRedactedError;
}

export interface ZdrResellerAssessment {
  verdict: "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP";
  zdrSubprocessorRisk: "LOW" | "MEDIUM" | "HIGH";
  errorLeakStatus: ZdrErrorLeakStatus;
  inferredEngine: string;
  detectedUpstreamVendors: string[];
  signals: ZdrResellerSignal[];
  summary: string;
}

const KNOWN_UPSTREAM_VENDORS = [
  "openrouter",
  "together",
  "fireworks",
  "deepinfra",
  "groq",
  "openai",
  "anthropic",
  "novita",
  "nebius",
  "hyperbolic",
] as const;

const ALLOWLISTED_HEADER_KEYS = [
  "server",
  "via",
  "x-powered-by",
  "x-upstream-provider",
  "x-served-by",
  "x-openrouter-provider",
  "cf-ray",
] as const;

/** Extract stable completion ID prefix (e.g. `chatcmpl-123` -> `chatcmpl`, `gen-abc` -> `gen`). */
export function extractCompletionIdPrefix(id?: string): string | undefined {
  if (!id) return undefined;
  const trimmed = id.trim();
  if (!trimmed) return undefined;
  const dash = trimmed.indexOf("-");
  const prefix = dash > 0 ? trimmed.slice(0, dash) : trimmed.slice(0, 12);
  return prefix.toLowerCase();
}

function normalizeHeadersLower(
  headers?: Record<string, string> | Headers,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (headers instanceof Headers) {
    for (const key of ALLOWLISTED_HEADER_KEYS) {
      const val = headers.get(key);
      if (val) out[key] = val.slice(0, 120);
    }
    return out;
  }
  for (const [k, v] of Object.entries(headers)) {
    const lk = k.toLowerCase();
    if (
      (ALLOWLISTED_HEADER_KEYS as readonly string[]).includes(lk) ||
      lk.startsWith("x-upstream-")
    ) {
      if (typeof v === "string" && v.trim()) {
        out[lk] = v.trim().slice(0, 120);
      }
    }
  }
  return out;
}

function detectUpstreamVendorsInText(text: string): string[] {
  const lower = text.toLowerCase();
  const hits: string[] = [];
  for (const vendor of KNOWN_UPSTREAM_VENDORS) {
    if (lower.includes(vendor)) {
      hits.push(vendor);
    }
  }
  return hits;
}

function inferErrorType(httpStatus: number, rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as {
      error?: { type?: string; code?: string };
      type?: string;
    };
    const explicit = parsed?.error?.type ?? parsed?.error?.code ?? parsed?.type;
    if (typeof explicit === "string" && explicit.trim()) {
      return explicit.trim().slice(0, 64);
    }
  } catch {
    // Fall through to structured exception pattern matching on plain-text errors.
  }
  const pyMatch = /\b([A-Z][A-Za-z0-9_]*Error|[A-Z][A-Za-z0-9_]*Exception)\b/.exec(
    rawBody,
  );
  if (pyMatch?.[1]) return pyMatch[1];
  return `HTTP_${httpStatus}`;
}

function inferEngineHint(rawBody: string, headers: Record<string, string>): string {
  const lower = rawBody.toLowerCase();
  const serverHeader = (headers["server"] ?? "").toLowerCase();

  if (
    lower.includes("x-upstream-provider") ||
    headers["x-upstream-provider"] ||
    detectUpstreamVendorsInText(
      `${headers["via"] ?? ""} ${headers["x-served-by"] ?? ""}`,
    ).length > 0
  ) {
    return "third-party-gateway";
  }

  if (lower.includes("<redacted len=")) {
    return "sglang-hardened";
  }

  if (
    lower.includes("xgrammargrammar") ||
    lower.includes("hit invalid json_schema") ||
    lower.includes("sglang")
  ) {
    return "sglang-stock";
  }

  if (lower.includes("vllm") || serverHeader.includes("vllm")) {
    return "vllm";
  }

  if (serverHeader.includes("uvicorn") || serverHeader.includes("fastapi")) {
    return "openai-compat-asgi";
  }

  return "unknown";
}

/**
 * Redact an error payload using Modal-style ZDR log hygiene:
 * emit only `{ httpStatus, errorType, length, sha256, canaryReflected, upstreamVendorHints, inferredEngineHint }`,
 * never storing or returning the raw body or reflected canary text.
 */
export function redactErrorForZdr(params: {
  httpStatus: number;
  rawBody: string;
  canaryMarker?: string;
  headers?: Record<string, string> | Headers;
}): ZdrRedactedError {
  const normalizedHeaders = normalizeHeadersLower(params.headers);
  const raw = params.rawBody ?? "";
  const canaryReflected = Boolean(
    params.canaryMarker && raw.includes(params.canaryMarker),
  );
  const headerText = Object.values(normalizedHeaders).join(" ");
  const vendorHints = Array.from(
    new Set([
      ...detectUpstreamVendorsInText(raw),
      ...detectUpstreamVendorsInText(headerText),
    ]),
  );

  return {
    httpStatus: params.httpStatus,
    errorType: inferErrorType(params.httpStatus, raw),
    length: Buffer.byteLength(raw, "utf8"),
    sha256: sha256Hex(raw),
    canaryReflected,
    upstreamVendorHints: vendorHints,
    inferredEngineHint: inferEngineHint(raw, normalizedHeaders),
  };
}

function modelMatchesClaim(claimedModelId: string, observedModel: string): boolean {
  const a = claimedModelId.trim().toLowerCase();
  const b = observedModel.trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  const aBase = a.split("/").pop() ?? a;
  const bBase = b.split("/").pop() ?? b;
  return aBase === bBase;
}

/** Score multi-probe observations and redacted canary telemetry for ZDR #4 hidden-subprocessor risk. */
export function analyzeZdrResellerEvidence(
  input: ZdrResellerEvidenceInput,
): ZdrResellerAssessment {
  const signals: ZdrResellerSignal[] = [];
  const declaredProvider = input.claimedProvider?.trim().toLowerCase() || "";

  const detectedUpstreamSet = new Set<string>();
  for (const obs of input.observations) {
    const hdrText = Object.entries(normalizeHeadersLower(obs.responseHeaders))
      .map(([k, v]) => `${k}:${v}`)
      .join(" ");
    for (const vendor of detectUpstreamVendorsInText(hdrText)) {
      if (!declaredProvider || vendor !== declaredProvider) {
        detectedUpstreamSet.add(vendor);
      }
    }
    const explicitUpstream = obs.responseHeaders?.["x-upstream-provider"]
      ?.trim()
      .toLowerCase();
    if (explicitUpstream && explicitUpstream !== declaredProvider) {
      detectedUpstreamSet.add(explicitUpstream);
    }
  }
  if (input.canaryError) {
    for (const vendor of input.canaryError.upstreamVendorHints) {
      const normalized = vendor.trim().toLowerCase();
      if (normalized && normalized !== declaredProvider) {
        detectedUpstreamSet.add(normalized);
      }
    }
  }

  const detectedUpstreamVendors = Array.from(detectedUpstreamSet);
  if (detectedUpstreamVendors.length > 0) {
    signals.push({
      code: "UPSTREAM_EXPOSED",
      severity: "CRITICAL",
      summary: `Response telemetry exposed undeclared upstream vendor(s): ${detectedUpstreamVendors.join(", ")}`,
    });
  }

  const observedModels = Array.from(
    new Set(
      input.observations
        .map((o) => o.observedModel?.trim())
        .filter((m): m is string => Boolean(m)),
    ),
  );
  const fingerprints = Array.from(
    new Set(
      input.observations
        .map((o) => o.systemFingerprint?.trim())
        .filter((f): f is string => Boolean(f)),
    ),
  );
  const idPrefixes = Array.from(
    new Set(
      input.observations
        .map((o) => o.completionIdPrefix?.trim())
        .filter((p): p is string => Boolean(p)),
    ),
  );

  if (
    fingerprints.length > 1 ||
    idPrefixes.length > 1 ||
    observedModels.length > 1
  ) {
    signals.push({
      code: "MULTI_UPSTREAM_SPLIT",
      severity: "CRITICAL",
      summary: `Identical temp=0 probes routed across conflicting origins (fingerprints=${fingerprints.length}, idPrefixes=${idPrefixes.length}, models=${observedModels.length})`,
    });
  }

  const mismatchedModel = observedModels.find(
    (m) => !modelMatchesClaim(input.claimedModelId, m),
  );
  if (mismatchedModel) {
    signals.push({
      code: "MODEL_MISMATCH",
      severity: "CRITICAL",
      summary: `Observed payload.model '${mismatchedModel}' does not match claimed '${input.claimedModelId}'`,
    });
  }

  const inferredEngine = input.canaryError?.inferredEngineHint ?? "unknown";
  let errorLeakStatus: ZdrErrorLeakStatus = "UNKNOWN";
  if (detectedUpstreamVendors.length > 0) {
    errorLeakStatus = "UPSTREAM_EXPOSED";
  } else if (input.canaryError?.canaryReflected) {
    errorLeakStatus = "LEAKS_INPUT";
    signals.push({
      code: "CANARY_ERROR_REFLECTION",
      severity: "WARN",
      summary:
        "Malformed canary input was reflected unredacted in HTTP error output (non-hardened logging path).",
    });
  } else if (input.canaryError) {
    errorLeakStatus = "PASS";
    signals.push({
      code: "ZDR_ERROR_REDACTION_OK",
      severity: "INFO",
      summary: "Canary schema error response properly redacted input content.",
    });
  }

  if (
    input.claimedEngine &&
    inferredEngine !== "unknown" &&
    inferredEngine !== input.claimedEngine.trim().toLowerCase()
  ) {
    signals.push({
      code: "ENGINE_FINGERPRINT_MISMATCH",
      severity: "WARN",
      summary: `Claimed engine '${input.claimedEngine}' conflicted with observed '${inferredEngine}' signature`,
    });
  }

  const hasCritical = signals.some((s) => s.severity === "CRITICAL");
  const hasWarn = signals.some((s) => s.severity === "WARN");

  if (hasCritical) {
    return {
      verdict: "MODEL_SWAP",
      zdrSubprocessorRisk: "HIGH",
      errorLeakStatus,
      inferredEngine,
      detectedUpstreamVendors,
      signals,
      summary:
        "Detected hidden third-party upstream / multi-origin reseller proxying or model mismatch (violates ZDR #4).",
    };
  }

  if (hasWarn) {
    return {
      verdict: "QUANT_DRIFT",
      zdrSubprocessorRisk: "MEDIUM",
      errorLeakStatus,
      inferredEngine,
      detectedUpstreamVendors,
      signals,
      summary:
        "No external upstream exposed, but local ZDR error/engine hygiene warning detected (canary input reflection or engine drift).",
    };
  }

  return {
    verdict: "CONSISTENT",
    zdrSubprocessorRisk: "LOW",
    errorLeakStatus,
    inferredEngine,
    detectedUpstreamVendors,
    signals,
    summary:
      "Consistent single-origin telemetry and redacted canary error behavior with zero exposed third-party subprocessors.",
  };
}

function buildChatCompletionsUrl(endpointUrl: string): string {
  const trimmed = endpointUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  if (trimmed.endsWith("/v1")) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

/** Run live 2-probe temp=0 consistency + malformed json_schema canary preflight against a public endpoint. */
export async function runZdrResellerPreflight(options: {
  endpointUrl: string;
  modelId: string;
  claimedProvider?: string;
  claimedEngine?: string;
  apiKey?: string;
  headers?: Record<string, string>;
  allowPrivateNetwork?: boolean;
  timeoutMs?: number;
}): Promise<{
  assessment: ZdrResellerAssessment;
  observations: ZdrProbeObservation[];
  canaryError?: ZdrRedactedError;
}> {
  const chatUrl = buildChatCompletionsUrl(options.endpointUrl);
  const parsed = new URL(chatUrl);
  if (
    parsed.protocol !== "https:" &&
    !(options.allowPrivateNetwork && parsed.protocol === "http:")
  ) {
    throw new Error("Endpoint must use https://");
  }
  if (!options.allowPrivateNetwork && isBlockedHostname(parsed.hostname)) {
    throw new Error(`Refusing blocked private/local host: ${parsed.hostname}`);
  }

  const reqHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers ?? {}),
  };
  if (options.apiKey) {
    reqHeaders.Authorization = `Bearer ${options.apiKey}`;
  }

  const timeoutMs = options.timeoutMs ?? 15_000;
  const noncePrefix = randomBytes(4).toString("hex");
  const observations: ZdrProbeObservation[] = [];

  for (let i = 0; i < 2; i++) {
    const start = Date.now();
    const res = await fetch(chatUrl, {
      method: "POST",
      headers: reqHeaders,
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: options.modelId,
        temperature: 0,
        max_tokens: 16,
        messages: [
          {
            role: "user",
            content: `[${noncePrefix}] Reply with the single word: OK`,
          },
        ],
      }),
    });
    const latencyMs = Date.now() - start;
    let payload: {
      id?: string;
      model?: string;
      system_fingerprint?: string;
    } | null = null;
    try {
      payload = (await res.json()) as {
        id?: string;
        model?: string;
        system_fingerprint?: string;
      };
    } catch {
      payload = null;
    }

    observations.push({
      probeIndex: i + 1,
      httpStatus: res.status,
      latencyMs,
      observedModel: payload?.model,
      systemFingerprint: payload?.system_fingerprint,
      completionIdPrefix: extractCompletionIdPrefix(payload?.id),
      responseHeaders: normalizeHeadersLower(res.headers),
    });
  }

  const canaryMarker = `assay_zdr_canary_${randomBytes(6).toString("hex")}`;
  const canaryRes = await fetch(chatUrl, {
    method: "POST",
    headers: reqHeaders,
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model: options.modelId,
      temperature: 0,
      max_tokens: 4,
      messages: [{ role: "user", content: "Return JSON matching the schema." }],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "zdr_hygiene_canary",
          schema: {
            type: "invalid_type_sentinel",
            properties: {
              [canaryMarker]: { type: "string" },
            },
          },
        },
      },
    }),
  });
  const canaryBody = await canaryRes.text();
  const canaryError = redactErrorForZdr({
    httpStatus: canaryRes.status,
    rawBody: canaryBody,
    canaryMarker,
    headers: canaryRes.headers,
  });

  const assessment = analyzeZdrResellerEvidence({
    claimedModelId: options.modelId,
    claimedProvider: options.claimedProvider,
    claimedEngine: options.claimedEngine,
    observations,
    canaryError,
  });

  return { assessment, observations, canaryError };
}
