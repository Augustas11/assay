"use client";

import { useState } from "react";
import { CopyIcon } from "./Icons";

const TABS = [
  {
    id: "arena",
    label: "Enter an arena round",
    tag: "TypeScript",
    code: `// Stake 0.005 ETH to reveal Round #04 and submit a verdict from your tool
await arena.write.postBondToEnter([4n], { value: parseEther("0.005") });

const endpoint = await assay.getRevealedTarget(4);
const verdict = await myVerifier(endpoint); // Assay CLI or your own probe

await arena.write.submitVerdict([
  4n,
  verdict.code, // 1=CONSISTENT, 2=QUANT_DRIFT, 3=MODEL_SWAP
  verdict.scorecardSha,
  "byo-vllm-probe",
]);`,
  },
  {
    id: "scorer",
    label: "Score any model endpoint",
    tag: "Python",
    code: `from assay_scorer.prefill import PrefillScorer

# Runs on PyTorch CPU/GPU, remote vLLM (/v1/completions), or replay
scorer = PrefillScorer(backend="openai_vllm", base_url=target_url)
trace = scorer.score_samples(
    claimed_model="Qwen/Qwen2.5-1.5B-Instruct",
    prompts=audit_prompts,
)
print(trace.verdict, trace.top1_rate, trace.mean_logprob)`,
  },
  {
    id: "buyer",
    label: "Check before paying",
    tag: "x402 + ENSv2",
    code: `import { wrapFetchWithPayment } from "@x402/fetch";
import { x402Client } from "@x402/core/client";
import { ExactHederaScheme, createClientHederaSigner } from "@x402/hedera";

const signer = createClientHederaSigner(HEDERA_ID, key, {
  network: "hedera:testnet",
});
const client = new x402Client()
  .register("hedera:testnet", new ExactHederaScheme(signer));
const payFetch = wrapFetchWithPayment(fetch, client);

// Pay 0.02 HBAR once for a signed scorecard before routing spend
const res = await payFetch(\`\${ASSAY_API}/scorecards/\${providerEns}\`);
const { verdict, hcsSequence } = await res.json();`,
  },
  {
    id: "escrow",
    label: "Freeze cheater payouts",
    tag: "Solidity",
    code: `// Anyone can freeze queued payouts with a signed cheat attestation
function freezeAndOpenDispute(
    AssayAttestation calldata att,
    bytes calldata sig
) external {
    bool cheat = att.verdict == VERDICT_QUANT_DRIFT
        || att.verdict == VERDICT_MODEL_SWAP;
    require(cheat, "Only cheat verdicts freeze");
    require(_verifySignature(att, sig) == auditorSigner, "Invalid sig");

    ProviderEscrow storage e = escrows[att.providerEnsNode];
    e.frozen = true;
    e.queuedSettlementWei = 0;
    emit ProviderFrozen(att.providerEnsNode, att.verdict, att.scorecardSha256);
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
