"use client";

import { useState } from "react";
import type { Aip3AuditResult } from "@assay/core";
import { ArrowUpRightIcon, CopyIcon } from "./Icons";

function aip3VerdictClass(verdict: string) {
  if (verdict === "SAME" || verdict === "CONSISTENT" || verdict === "MATCH") {
    return "text-[var(--accent-ink)]";
  }
  if (
    verdict === "DIFF" ||
    verdict === "QUANT_DRIFT" ||
    verdict === "MODEL_SWAP" ||
    verdict === "VARIANT_MISMATCH" ||
    verdict === "MISSING_ON_TARGET"
  ) {
    return "text-[var(--status-danger)]";
  }
  return "text-[var(--status-warn-text)]";
}

function quoteShellArg(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function LiveProbeSection() {
  const [endpointUrl, setEndpointUrl] = useState("");
  const [modelId, setModelId] = useState("Qwen/Qwen2.5-1.5B-Instruct");
  const [providerEns, setProviderEns] = useState("my-host.providers.assay.eth");
  const [apiKey, setApiKey] = useState("");
  const [referenceUrl, setReferenceUrl] = useState("");
  const [referenceModelId, setReferenceModelId] = useState("");
  const [referenceApiKey, setReferenceApiKey] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Aip3AuditResult | null>(null);
  const [copiedCli, setCopiedCli] = useState(false);

  const cliParts = [
    `pnpm run probe -- --url ${quoteShellArg(endpointUrl.trim() || "<provider-url>")}`,
    `--model ${quoteShellArg(modelId.trim() || "Qwen/Qwen2.5-1.5B-Instruct")}`,
  ];
  if (referenceUrl.trim()) {
    cliParts.push(`--reference-url ${quoteShellArg(referenceUrl.trim())}`);
  }
  const cliSnippet = cliParts.join(" ");

  async function handleProbeSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const res = await fetch("/api/probe-live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpointUrl,
          modelId,
          providerEns,
          apiKey: apiKey || undefined,
          referenceUrl: referenceUrl.trim() || undefined,
          referenceModelId: referenceModelId.trim() || undefined,
          referenceApiKey: referenceApiKey.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        result?: Aip3AuditResult;
      };
      if (!res.ok || !data.result) {
        setError(data.error ?? "Failed to probe live endpoint");
        return;
      }
      setResult(data.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    } finally {
      setLoading(false);
    }
  }

  const diagnostics = result?.diagnostics;

  return (
    <section
      id="live-probe"
      className="mx-auto max-w-[1400px] px-4 sm:px-6 py-12 md:py-16 space-y-8"
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <h2 className="font-display text-[34px] sm:text-[48px] font-medium leading-[1.04] tracking-[-0.025em] text-[var(--text-primary)]">
          Probe a live{" "}
          <span className="text-[var(--text-muted)]">model endpoint.</span>
        </h2>
        <p className="text-[16px] text-[var(--text-secondary)] max-w-md">
          Point Assay at any public OpenAI-compatible HTTPS endpoint and verify
          model identity, capability accuracy, and reference-anchored purity.
        </p>
      </div>

      <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
        <form
          onSubmit={(e) => void handleProbeSubmit(e)}
          className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[var(--border-hairline)] p-6 space-y-4 flex flex-col justify-between"
        >
          <div className="space-y-3.5">
            <div>
              <label className="block text-[12px] text-[var(--text-muted)] mb-1.5">
                Public HTTPS model endpoint
              </label>
              <input
                type="url"
                required
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder="https://api.provider.example/v1/chat/completions"
                className="w-full rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[13px] font-mono-tech text-[var(--text-primary)] placeholder:text-[var(--text-placeholder)] focus:border-[var(--accent-border)] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[12px] text-[var(--text-muted)] mb-1.5">
                Claimed model artifact
              </label>
              <input
                type="text"
                required
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                placeholder="Qwen/Qwen2.5-1.5B-Instruct"
                className="w-full rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[13px] font-mono-tech text-[var(--text-primary)] placeholder:text-[var(--text-placeholder)] focus:border-[var(--accent-border)] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[12px] text-[var(--text-muted)] mb-1.5">
                Reference HTTPS endpoint (recommended for purity verification)
              </label>
              <input
                type="url"
                value={referenceUrl}
                onChange={(e) => setReferenceUrl(e.target.value)}
                placeholder="https://reference.provider.example/v1"
                className="w-full rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[13px] font-mono-tech text-[var(--text-primary)] placeholder:text-[var(--text-placeholder)] focus:border-[var(--accent-border)] focus:outline-none"
              />
            </div>

            {referenceUrl.trim() && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-[var(--text-muted)] mb-1.5">
                    Reference model ID (optional)
                  </label>
                  <input
                    type="text"
                    value={referenceModelId}
                    onChange={(e) => setReferenceModelId(e.target.value)}
                    placeholder={modelId}
                    className="w-full rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[12.5px] font-mono-tech text-[var(--text-primary)] placeholder:text-[var(--text-placeholder)] focus:border-[var(--accent-border)] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[var(--text-muted)] mb-1.5">
                    Reference bearer key (unstored)
                  </label>
                  <input
                    type="password"
                    value={referenceApiKey}
                    onChange={(e) => setReferenceApiKey(e.target.value)}
                    placeholder="Optional token"
                    autoComplete="off"
                    className="w-full rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[12.5px] font-mono-tech text-[var(--text-primary)] placeholder:text-[var(--text-placeholder)] focus:border-[var(--accent-border)] focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] text-[var(--text-muted)] mb-1.5">
                  Provider ENS (optional)
                </label>
                <input
                  type="text"
                  value={providerEns}
                  onChange={(e) => setProviderEns(e.target.value)}
                  placeholder="my-host.providers.assay.eth"
                  className="w-full rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[12.5px] font-mono-tech text-[var(--text-primary)] placeholder:text-[var(--text-placeholder)] focus:border-[var(--accent-border)] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-muted)] mb-1.5">
                  Target bearer key (unstored)
                </label>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Optional token"
                  autoComplete="off"
                  className="w-full rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[12.5px] font-mono-tech text-[var(--text-primary)] placeholder:text-[var(--text-placeholder)] focus:border-[var(--accent-border)] focus:outline-none"
                />
              </div>
            </div>

            {error && (
              <p className="text-[12.5px] text-[var(--status-danger)] leading-snug">{error}</p>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[7px] border border-[#141414]/15 bg-[#afff9f] px-4 text-[13px] font-semibold text-[#1a1a1a] hover:bg-[#90f77c] transition-colors cursor-pointer disabled:opacity-50"
          >
            <span>{loading ? "Probing sequentially..." : "Run live purity probe"}</span>
            <ArrowUpRightIcon className="h-3.5 w-3.5" />
          </button>
        </form>

        <div className="lg:col-span-7 p-6 bg-[var(--bg-surface-alt)] flex flex-col justify-between space-y-5">
          {result && diagnostics ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono-tech text-[12px] text-[var(--text-muted)]">
                  {diagnostics.verificationMode} · {result.latencyMs}ms · target logprobs=
                  {result.logprobsSupported
                    ? diagnostics.selfReportedLogprobsIgnored
                      ? "ignored"
                      : "exposed"
                    : "none"}
                </div>
                <span
                  className={`font-mono-tech text-[13px] font-semibold ${aip3VerdictClass(result.scorecard.verdict)}`}
                >
                  {result.scorecard.verdict}
                </span>
              </div>

              <div className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)] text-[13px] tabular-nums">
                <div className="flex justify-between py-2.5 gap-4">
                  <span className="text-[var(--text-muted)] shrink-0">Response model binding</span>
                  <span
                    className={`font-mono-tech truncate ${aip3VerdictClass(diagnostics.modelIdStatus)}`}
                  >
                    {diagnostics.observedModels.length > 0
                      ? `${diagnostics.observedModels.join(", ")} (${diagnostics.modelIdStatus})`
                      : diagnostics.modelIdStatus}
                  </span>
                </div>
                <div className="flex justify-between py-2.5">
                  <span className="text-[var(--text-muted)]">Capability probe check</span>
                  <span
                    className={`font-semibold ${
                      result.scorecard.capabilityProbePassed
                        ? "text-[var(--accent-ink)]"
                        : "text-[var(--status-danger)]"
                    }`}
                  >
                    {result.scorecard.capabilityProbePassed ? "PASS" : "FAIL"}
                  </span>
                </div>
                {diagnostics.verificationMode === "REFERENCE_DIFFERENTIAL" ? (
                  <>
                    <div className="flex justify-between py-2.5">
                      <span className="text-[var(--text-muted)]">Reference agreement / exact</span>
                      <span className="text-[var(--text-primary)] font-mono-tech">
                        {((diagnostics.referenceAgreementRate ?? 0) * 100).toFixed(1)}% /{" "}
                        {((diagnostics.exactMatchRate ?? 0) * 100).toFixed(1)}%
                      </span>
                    </div>
                    {typeof diagnostics.referenceSelfAgreement === "number" && (
                      <div className="flex justify-between py-2.5">
                        <span className="text-[var(--text-muted)]">Reference self-check / cutoff</span>
                        <span className="text-[var(--text-secondary)] font-mono-tech">
                          {(diagnostics.referenceSelfAgreement * 100).toFixed(1)}% / ≥
                          {((diagnostics.calibratedConsistentThreshold ?? 0.8) * 100).toFixed(1)}%
                        </span>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex justify-between py-2.5">
                    <span className="text-[var(--text-muted)]">Prefill Top-1 / mean logprob</span>
                    <span className="text-[var(--text-primary)] font-mono-tech">
                      {diagnostics.verificationMode === "REFERENCE_PREFILL"
                        ? `${(result.scorecard.overallTop1Rate * 100).toFixed(1)}% / ${result.scorecard.overallMeanLogprob.toFixed(4)}`
                        : "Unanchored (no reference logprobs)"}
                    </span>
                  </div>
                )}
                {diagnostics.reasoningParity && (
                  <div className="flex justify-between py-2.5">
                    <span className="text-[var(--text-muted)]">Reasoning trace parity</span>
                    <span className={`font-mono-tech ${aip3VerdictClass(diagnostics.reasoningParity)}`}>
                      {diagnostics.reasoningParity}
                    </span>
                  </div>
                )}
                <div className="flex justify-between py-2.5 gap-4">
                  <span className="text-[var(--text-muted)] shrink-0">Signed scorecard SHA-256</span>
                  <span className="text-[var(--text-secondary)] font-mono-tech truncate">
                    {result.scorecardSha256}
                  </span>
                </div>
              </div>

              <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
                {result.comparison.explanation}
              </p>

              {diagnostics.findings.length > 0 && (
                <ul className="space-y-1 text-[12px] text-[var(--text-muted)] list-disc pl-4">
                  {diagnostics.findings.map((finding) => (
                    <li key={finding}>{finding}</li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div className="space-y-3 my-auto">
              <div className="text-[14px] font-medium text-[var(--text-primary)]">
                Reference-anchored prefill & differential verification
              </div>
              <p className="text-[13.5px] text-[var(--text-muted)] leading-relaxed">
                Self-reported greedy <code className="text-[var(--text-secondary)]">logprobs</code>{" "}
                never clear a host because any surrogate matches its own top-1 token.
                Supply a trusted reference endpoint to score plain-text completions via{" "}
                <code className="text-[var(--text-secondary)]">echo=true</code> prefill logprobs or
                deterministic <code className="text-[var(--text-secondary)]">temp=0</code> output
                agreement, while checking <code className="text-[var(--text-secondary)]">payload.model</code>{" "}
                binding and sequential capability accuracy.
              </p>
            </div>
          )}

          <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-code)] p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] text-[var(--text-muted)] mb-1">
                For local or LAN model endpoints, run via CLI:
              </div>
              <code className="block font-mono-tech text-[12px] text-[var(--accent-ink)] truncate">
                {cliSnippet}
              </code>
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(cliSnippet);
                setCopiedCli(true);
                setTimeout(() => setCopiedCli(false), 1600);
              }}
              className="shrink-0 inline-flex h-8 items-center gap-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-ink)] cursor-pointer"
            >
              <CopyIcon className="h-3 w-3" />
              <span>{copiedCli ? "Copied" : "Copy CLI"}</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
