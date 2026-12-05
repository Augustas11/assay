"use client";

import { useState } from "react";
import type { Aip3AuditResult } from "@assay/core";
import { ArrowUpRightIcon, CopyIcon } from "./Icons";

function aip3VerdictClass(verdict: string) {
  if (verdict === "SAME" || verdict === "CONSISTENT") return "text-[#afff9f]";
  if (verdict === "DIFF" || verdict === "QUANT_DRIFT" || verdict === "MODEL_SWAP") {
    return "text-rose-400";
  }
  return "text-amber-300";
}

export function LiveProbeSection() {
  const [endpointUrl, setEndpointUrl] = useState("");
  const [modelId, setModelId] = useState("Qwen/Qwen2.5-1.5B-Instruct");
  const [providerEns, setProviderEns] = useState("my-host.providers.assay.eth");
  const [apiKey, setApiKey] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Aip3AuditResult | null>(null);
  const [copiedCli, setCopiedCli] = useState(false);

  const cliSnippet = `pnpm run probe -- --url ${endpointUrl.trim() || "<provider-url>"} --model ${modelId.trim() || "Qwen/Qwen2.5-1.5B-Instruct"}`;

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

  return (
    <section
      id="live-probe"
      className="mx-auto max-w-[1400px] px-4 sm:px-6 py-12 md:py-16 space-y-8"
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <h2 className="font-display text-[34px] sm:text-[48px] font-medium leading-[1.04] tracking-[-0.025em] text-[#fbfbfb]">
          Probe a live{" "}
          <span className="text-[#8f8f8f]">model endpoint.</span>
        </h2>
        <p className="text-[16px] text-[#c9c9c9] max-w-md">
          Point Assay at any public OpenAI-compatible HTTPS endpoint and compare
          standard capability checks against token logprob purity.
        </p>
      </div>

      <div className="rounded-[12px] border border-[#333333] bg-[#1c1c1c] grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
        <form
          onSubmit={(e) => void handleProbeSubmit(e)}
          className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[#333333] p-6 space-y-4 flex flex-col justify-between"
        >
          <div className="space-y-3.5">
            <div>
              <label className="block text-[12px] text-[#8f8f8f] mb-1.5">
                Public HTTPS model endpoint
              </label>
              <input
                type="url"
                required
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder="https://api.provider.example/v1/chat/completions"
                className="w-full rounded-[7px] border border-[#333333] bg-[#141414] px-3 py-2 text-[13px] font-mono-tech text-[#fbfbfb] placeholder:text-[#5e5e5e] focus:border-[#afff9f] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[12px] text-[#8f8f8f] mb-1.5">
                Claimed model artifact
              </label>
              <input
                type="text"
                required
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                placeholder="Qwen/Qwen2.5-1.5B-Instruct"
                className="w-full rounded-[7px] border border-[#333333] bg-[#141414] px-3 py-2 text-[13px] font-mono-tech text-[#fbfbfb] placeholder:text-[#5e5e5e] focus:border-[#afff9f] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] text-[#8f8f8f] mb-1.5">
                  Provider ENS (optional)
                </label>
                <input
                  type="text"
                  value={providerEns}
                  onChange={(e) => setProviderEns(e.target.value)}
                  placeholder="my-host.providers.assay.eth"
                  className="w-full rounded-[7px] border border-[#333333] bg-[#141414] px-3 py-2 text-[12.5px] font-mono-tech text-[#fbfbfb] placeholder:text-[#5e5e5e] focus:border-[#afff9f] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[#8f8f8f] mb-1.5">
                  Bearer key (optional, unstored)
                </label>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Optional token"
                  autoComplete="off"
                  className="w-full rounded-[7px] border border-[#333333] bg-[#141414] px-3 py-2 text-[12.5px] font-mono-tech text-[#fbfbfb] placeholder:text-[#5e5e5e] focus:border-[#afff9f] focus:outline-none"
                />
              </div>
            </div>

            {error && (
              <p className="text-[12.5px] text-rose-400 leading-snug">{error}</p>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[7px] bg-[#afff9f] px-4 text-[13px] font-semibold text-[#1a1a1a] hover:bg-[#90f77c] transition-colors cursor-pointer disabled:opacity-50"
          >
            <span>{loading ? "Probing endpoint..." : "Run live purity probe"}</span>
            <ArrowUpRightIcon className="h-3.5 w-3.5" />
          </button>
        </form>

        <div className="lg:col-span-7 p-6 bg-[#161616] flex flex-col justify-between space-y-5">
          {result ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono-tech text-[12px] text-[#8f8f8f]">
                  {result.verifierId} · {result.latencyMs}ms · logprobs=
                  {result.logprobsSupported ? "exposed" : "missing"}
                </div>
                <span
                  className={`font-mono-tech text-[13px] font-semibold ${aip3VerdictClass(result.scorecard.verdict)}`}
                >
                  {result.scorecard.verdict}
                </span>
              </div>

              <div className="divide-y divide-[#2b2b2b] border-y border-[#2b2b2b] text-[13px] tabular-nums">
                <div className="flex justify-between py-2.5">
                  <span className="text-[#8f8f8f]">Capability trivia check</span>
                  <span
                    className={`font-semibold ${
                      result.scorecard.capabilityProbePassed
                        ? "text-[#afff9f]"
                        : "text-rose-400"
                    }`}
                  >
                    {result.scorecard.capabilityProbePassed ? "PASS" : "FAIL"}
                  </span>
                </div>
                <div className="flex justify-between py-2.5">
                  <span className="text-[#8f8f8f]">Assay logprob purity</span>
                  <span className={`font-semibold ${aip3VerdictClass(result.scorecard.verdict)}`}>
                    {result.scorecard.verdict}
                  </span>
                </div>
                <div className="flex justify-between py-2.5">
                  <span className="text-[#8f8f8f]">Top-1 match / mean logprob</span>
                  <span className="text-[#fbfbfb] font-mono-tech">
                    {(result.scorecard.overallTop1Rate * 100).toFixed(1)}% /{" "}
                    {result.scorecard.overallMeanLogprob.toFixed(4)}
                  </span>
                </div>
                <div className="flex justify-between py-2.5 gap-4">
                  <span className="text-[#8f8f8f] shrink-0">Signed scorecard SHA-256</span>
                  <span className="text-[#c9c9c9] font-mono-tech truncate">
                    {result.scorecardSha256}
                  </span>
                </div>
              </div>

              <p className="text-[13px] text-[#c9c9c9] leading-relaxed">
                {result.comparison.explanation}
              </p>
            </div>
          ) : (
            <div className="space-y-3 my-auto">
              <div className="text-[14px] font-medium text-[#fbfbfb]">
                Capability checks vs. Assay logprob purity
              </div>
              <p className="text-[13.5px] text-[#8f8f8f] leading-relaxed">
                Standard behavioral trivia checks catch coarse model swaps but pass
                silent 4-bit quantization. Assay issues three temperature-zero probes
                requesting <code className="text-[#c9c9c9]">top_logprobs=5</code>,
                scores token-level purity, signs an Ed25519 JCS scorecard, and fails
                closed if logprobs are stripped.
              </p>
            </div>
          )}

          <div className="rounded-[8px] border border-[#2b2b2b] bg-[#121212] p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] text-[#8f8f8f] mb-1">
                For local or LAN model endpoints, run via CLI:
              </div>
              <code className="block font-mono-tech text-[12px] text-[#afff9f] truncate">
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
              className="shrink-0 inline-flex h-8 items-center gap-1.5 rounded border border-[#333333] bg-[#1c1c1c] px-2.5 text-[11.5px] text-[#c9c9c9] hover:border-[#afff9f] hover:text-[#afff9f] cursor-pointer"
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
