# AntSeed AIP-3 Integration & Auditor Comparison

Assay ships an **AIP-3 pluggable verifier** (`assay-prefill-verifier`) that targets live AntSeed and OpenAI-compatible seller endpoints (`/v1/chat/completions`) and produces cryptographically signed scorecards (`RFC 8785 JCS + Ed25519 + EIP-712`).

---

## Side-by-Side Comparison (`Antseed/antseed-verifier` vs Assay)

| Dimension | AntSeed `antseed-verifier` (KBF) | Assay `assay-prefill-verifier` |
| :--- | :--- | :--- |
| **Primary signal** | Knowledge Boundary Fingerprinting (behavioral Q&A responses) | Reference-anchored prefill logprobs (`/v1/completions` `echo=true`) or deterministic `temp=0` reference output agreement |
| **Self-reported greedy `logprobs`** | Not used | Explicitly ignored as standalone proof (under `temperature=0`, any surrogate always chooses its own top-1 token) |
| **Silent quantization (`Q4_K_M`)** | Typically passes (`SAME`) if answers remain plausible | Exposes distributional / output drift (`DIFF` / `QUANT_DRIFT`) against a trusted reference endpoint |
| **Model ID & variant swaps (`MODEL_SWAP`)** | Flags `DIFF` on capability failure | Flags `DIFF` on capability failure (e.g. `gcd`), `payload.model` variant mismatches, and low reference agreement |
| **Concurrency & rate limits** | Fixed harness | Runs probes sequentially (`--concurrency 1`) by default with automatic `429`/`503` Retry-After backoff |
| **No reference endpoint provided** | Requires model profile | Fails closed (`UNDETERMINED` / `INSUFFICIENT_SAMPLES`) unless a `payload.model` swap or capability failure already proves `MODEL_SWAP` |
| **Downstream settlement rails** | On-chain / IPFS audit reports | Hedera HCS receipts, `@x402/hedera` shared scorecards, ENSv2 `ROLE_SET_TEXT`, and Bloxchain `AccountBlox` freezes |

---

## Run Against a Live AntSeed Seller (CLI)

To prove purity rather than grading a seller on its own self-reported logprobs, pass `--reference-url` pointing to a trusted reference deployment of the same model:

```bash
pnpm run probe -- \
  --url https://seller.example.com/v1/chat/completions \
  --model Qwen/Qwen2.5-1.5B-Instruct \
  --reference-url https://reference.example.com/v1
```

Assay probes both endpoints sequentially (`--concurrency 1`):
1. **`REFERENCE_PREFILL` mode (strongest):** If the reference supports `/v1/completions` with `echo: true, max_tokens: 0, logprobs: 5`, Assay scores the seller's plain-text completions under the **reference model's weights** — even when the seller omits `logprobs`.
2. **`REFERENCE_DIFFERENTIAL` fallback:** When neither endpoint exposes prefill logprobs (common for hosted chat-only providers), Assay runs identical `temperature: 0` prompts sequentially against reference and target, comparing response `model` ID binding, capability pass rate, reasoning-trace parity (`reasoning_content`), and deterministic prefix + bigram agreement.
3. **`UNANCHORED_PREFLIGHT` (no `--reference-url`):** Checks response `payload.model` binding and capability accuracy, catches outright swaps or arithmetic failures as `MODEL_SWAP`, and refuses to award `CONSISTENT` without a reference anchor (`UNDETERMINED`).

Optional flags:
- `--reference-url <url>` — trusted reference endpoint (base URL, `/v1/completions`, or `/v1/chat/completions`)
- `--reference-model <id>` — reference model ID if different from `--model`
- `--reference-api-key <token>` — Bearer token for reference endpoint
- `--reference-mode <auto|differential|prefill>` — force differential vs prefill mode (`default: auto`)
- `--concurrency <n>` — max concurrent probe requests (`default: 1` for 1–2 slot buyer caps)
- `--ens <provider.ens>` — custom provider identifier for EIP-712 binding (`default: live-seller.providers.assay.eth`)
- `--api-key <token>` — Bearer token for target seller endpoint
- `--json` — emit structured JSON (`Aip3AuditResult`) for CI or upstream piping

---

## Upstream TypeScript Usage (`createAssayAip3Verifier`)

Designed to drop directly into an AIP-3 buyer node verifier registry:

```ts
import { createAssayAip3Verifier } from "@assay/core";

const verifier = createAssayAip3Verifier();

const audit = await verifier.runAudit({
  modelId: "Qwen/Qwen2.5-1.5B-Instruct",
  sellerEndpoint: "https://seller.example.com/v1/chat/completions",
  referenceEndpoint: "https://reference.example.com/v1",
  providerEns: "my-seller.providers.assay.eth",
});

console.log({
  verifierId: audit.verifierId,                 // "assay-prefill-verifier"
  verdict: audit.verdict,                       // "SAME" | "DIFF" | "UNDETERMINED"
  mode: audit.diagnostics.verificationMode,     // "REFERENCE_PREFILL" | "REFERENCE_DIFFERENTIAL" | "UNANCHORED_PREFLIGHT"
  modelIdStatus: audit.diagnostics.modelIdStatus,
  kbfVerdict: audit.comparison.kbfVerdict,
  divergent: audit.comparison.divergent,
  scorecardSha256: audit.scorecardSha256,
});
```

### Upstream Contribution Roadmap (`Antseed/antseed-verifier`)
1. Expose `IPluggableVerifier`-compatible adapter (`id: "assay-prefill-verifier"`, `runAudit`) in `packages/core/src/antseed-aip3.ts`.
2. Benchmark KBF vs reference-anchored prefill & differential divergence across quantized seller builds (flagging `QUANT_DRIFT` cases where KBF returns `SAME`).
3. Propose optional reference-prefill verification claims alongside KBF challenges in `Antseed/antseed-verifier`.
