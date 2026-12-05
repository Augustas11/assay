"use client";

import { useState } from "react";
import { CopyIcon } from "./Icons";

const TABS = [
  {
    id: "arena",
    label: "Enter an arena round",
    tag: "TypeScript",
    code: `// 1. Stake 0.001 ETH on AssayArena.sol, then sign an EIP-191 reveal request
await arena.write.postBondToEnter([1n], { value: parseEther("0.001") });

const sig = await wallet.signMessage({ message: \`assay-reveal:\${chainId}:\${arenaAddr}:1:\${addr}:\${nonce}:\${expiry}\` });
const { endpointUrl } = await fetch("/api/arena/reveal", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ roundId: 1, address: addr, nonce, expiry, signature: sig }),
}).then((r) => r.json());

// 2. Audit via Assay CLI or BYO tool, then submit scorecardSha256 on-chain
await arena.write.submitVerdict([1n, verdictCode, scorecardSha256, "assay-prefill-cli"]);`,
  },
  {
    id: "scorer",
    label: "Score any model endpoint",
    tag: "Python",
    code: `from assay_scorer.prefill import PrefillScorer, score_evidence_bundle

# Runs on PyTorch CPU/GPU, remote vLLM (/v1/completions), or offline replay
scorer = PrefillScorer(
    backend="openai_vllm",
    model_id="Qwen/Qwen2.5-1.5B-Instruct",
    vllm_url=reference_completions_url,
)
tokens = scorer.score_pair_openai_vllm(prompt=probe_prompt, response=seller_text)
result = score_evidence_bundle({**bundle, "samples": [{**sample, "tokens": tokens}]})
print(result["verdict"], result["overallTop1Rate"], result["overallMeanLogprob"])`,
  },
  {
    id: "buyer",
    label: "Check before paying",
    tag: "x402 (Simulated Demo)",
    code: `// Simulated clearinghouse demo API (live Hedera x402 facilitator integration planned):
// In simulation mode, /api/buy-scorecard records an amortized P&L entry and returns
// the signed RFC 8785 JCS + Ed25519/EIP-712 scorecard envelope.
const res = await fetch("/api/buy-scorecard", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ providerEns: "sample-host.providers.assay.eth" }),
});
const { result } = await res.json();
console.log(result.envelope.scorecard.verdict, result.pnlSummary.netProfitHbar);`,
  },
  {
    id: "escrow",
    label: "Freeze cheater payouts",
    tag: "Solidity",
    code: `// Anyone can freeze queued payouts with a non-replayed signed cheat attestation
function freezeAndOpenDispute(
    AssayAttestation calldata att,
    bytes calldata sig
) external {
    require(att.verdict == VERDICT_QUANT_DRIFT || att.verdict == VERDICT_MODEL_SWAP, "Only cheat verdicts freeze");
    require(block.timestamp <= att.windowEnd + maxFreshness, "Attestation stale");
    require(_verifySignature(att, sig) == auditorSigner, "Invalid auditor sig");
    bytes32 digest = hashAttestation(att);
    require(!usedAttestations[digest] && att.hcsSeq > lastAttestationSeq[att.providerEnsNode], "Replay");
    usedAttestations[digest] = true;
    lastAttestationSeq[att.providerEnsNode] = att.hcsSeq;
    emit ProviderFrozen(att.providerEnsNode, att.verdict, att.scorecardSha256, att.hcsTopicId, att.hcsSeq);
}`,
  },
];

export function DeveloperCodeSection() {
  const [activeId, setActiveId] = useState("arena");
  const [copied, setCopied] = useState(false);
  const current = TABS.find((t) => t.id === activeId) ?? TABS[0];

  return (
    <section id="api" className="mx-auto max-w-[1400px] px-4 sm:px-6 py-12 md:py-16">
      <div className="rounded-[12px] border border-[#333333] bg-[#1c1c1c] p-6 sm:p-10 grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="lg:col-span-5 flex flex-col justify-between space-y-6">
          <div className="space-y-3">
            <h2 className="font-display text-[34px] sm:text-[46px] font-medium leading-[1.04] tracking-[-0.025em] text-[#fbfbfb]">
              Bring your own agent,{" "}
              <span className="text-[#8f8f8f]">or plug into ours.</span>
            </h2>
            <p className="text-[16px] leading-[1.6] text-[#c9c9c9]">
              Enter blinded rounds with any verifier you write, check a provider
              before paying over x402, or gate smart-contract payouts on a
              signed verdict.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Assay integration examples"
            className="divide-y divide-[#2b2b2b] border-y border-[#2b2b2b]"
          >
            {TABS.map((t) => {
              const active = t.id === activeId;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setActiveId(t.id);
                    setCopied(false);
                  }}
                  className={`w-full text-left px-3.5 py-3.5 flex items-center justify-between transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#afff9f] ${
                    active
                      ? "bg-[#262626] text-[#fbfbfb]"
                      : "text-[#8f8f8f] hover:text-[#c9c9c9]"
                  }`}
                >
                  <span className="font-medium text-[14px]">{t.label}</span>
                  <span className="text-[12px] text-[#8f8f8f]">{t.tag}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 min-w-0 flex flex-col rounded-[10px] border border-[#333333] bg-[#121212] overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#2b2b2b] bg-[#181818] px-4 py-2.5">
            <span className="text-[13px] font-medium text-[#afff9f]">
              {current.label} · {current.tag}
            </span>
            <button
              onClick={() => {
                void navigator.clipboard.writeText(current.code);
                setCopied(true);
                setTimeout(() => setCopied(false), 1600);
              }}
              className="inline-flex items-center gap-1.5 rounded border border-[#333333] bg-[#1c1c1c] px-2.5 py-1 text-[12px] text-[#c9c9c9] hover:border-[#afff9f] hover:text-[#afff9f] cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#afff9f]"
            >
              <CopyIcon className="h-3 w-3" />
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          </div>
          <pre className="flex-1 overflow-x-auto p-5 font-mono-tech text-[12.5px] leading-[1.65] text-[#e8e8e8]">
            <code>{current.code}</code>
          </pre>
        </div>
      </div>
    </section>
  );
}
