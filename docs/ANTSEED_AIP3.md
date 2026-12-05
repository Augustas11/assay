# AntSeed AIP-3 Integration & Auditor Comparison

Assay ships an **AIP-3 pluggable verifier** (`assay-prefill-verifier`) and standalone CLI (`assay`) that targets live AntSeed and OpenAI-compatible seller endpoints (`/v1/chat/completions`) and produces cryptographically signed scorecards (`RFC 8785 JCS + Ed25519 + optional EIP-712`).

---

## Side-by-Side Comparison (`Antseed/antseed-verifier` vs Assay)

| Dimension | AntSeed `antseed-verifier` (KBF) | Assay `assay-prefill-verifier` |
| :--- | :--- | :--- |
| **Primary signal** | Knowledge Boundary Fingerprinting (behavioral Q&A responses) | Reference-anchored prefill logprobs (`/v1/completions` `echo=true`) or self-calibrated `temp=0` reference differential agreement |
| **Self-reported greedy `logprobs`** | Not used | Explicitly ignored as standalone proof (under `temperature=0`, any surrogate always matches its own top-1 token) |
| **Reasoning model formats** | Text only | Extracts `reasoning_content`, OpenRouter/Ollama `message.reasoning`, and `<think>...</think>` tags symmetrically |
| **Silent quantization (`Q4_K_M`)** | Typically passes (`SAME`) if answers remain plausible | Exposes distributional / output drift (`DIFF` / `QUANT_DRIFT`) against a trusted reference endpoint |
| **Model ID & variant swaps (`MODEL_SWAP`)** | Flags `DIFF` on capability failure | Flags `DIFF` on capability failure (e.g. `gcd`), `payload.model` variant mismatches, and low reference agreement |
| **API error safety** | Custom per script | Fails closed as runtime/API error on HTTP 200 `{error}`, empty `choices: []`, HTML gateway pages, or empty completions (never signs false `MODEL_SWAP`) |
| **Concurrency & strict sellers** | Fixed harness | Runs sequentially (`--concurrency 1`), retries `429`/`500`/`502`/`503`/`504` and transient socket errors, preserves partial probe coverage safely, and falls back cleanly on `400`/`422` `seed`/`logprobs` |
| **No reference endpoint provided** | Requires model profile | Fails closed (`UNDETERMINED` / `INSUFFICIENT_SAMPLES`) unless a `payload.model` swap or capability failure already proves `MODEL_SWAP` |
| **Downstream settlement rails** | On-chain / IPFS audit reports | Hedera HCS receipts, `@x402/hedera` shared scorecards, ENSv2 `ROLE_SET_TEXT`, and Bloxchain `AccountBlox` freezes |

---

## Run Against a Live AntSeed Seller (CLI)

Build once (`pnpm --filter @assay/core build`), then invoke the standalone CLI (`node packages/core/dist/probe-cli.js` or `pnpm -s run probe --`; `assay` is also linked under `pnpm --filter @assay/core exec assay`) with `--reference-url`:

```bash
node packages/core/dist/probe-cli.js \
  --url https://seller.example.com/v1/chat/completions \
  --model Qwen/Qwen2.5-1.5B-Instruct \
  --reference-url https://reference.example.com/v1
```

Assay probes both endpoints sequentially (`--concurrency 1`):
1. **`REFERENCE_PREFILL` mode (strongest):** When `--reference-url` is a base URL (or `/v1/completions`) supporting `echo: true, max_tokens: 0, logprobs: 5`, Assay scores the seller's plain-text completions under the **reference model's weights** — even when the seller omits `logprobs`. *(Note: passing an explicit `/v1/chat/completions` `--reference-url` skips `/v1/completions` prefill auto-detection and uses differential mode directly.)*
2. **`REFERENCE_DIFFERENTIAL` fallback:** When neither endpoint exposes prefill logprobs, Assay runs identical `temperature: 0` prompts sequentially against reference and target (with a second reference pass under a distinct calibration seed), comparing `payload.model` ID binding, capability pass rate, reasoning-trace parity, and deterministic prefix + bigram agreement across open-ended probes (short `<4`-token fixed-answer probes are auto-excluded when `includeInDifferential` is omitted). Per-probe `maxTokens` defaults to `1536+` and is saved in `--save-reference` caches so `--reference-cache` runs match the baseline budget.
3. **`UNANCHORED_PREFLIGHT` (no `--reference-url`):** Checks response `payload.model` binding and capability accuracy, catches outright swaps or arithmetic failures as `MODEL_SWAP`, and refuses to award `CONSISTENT` without a reference anchor (`UNDETERMINED`).

### Fleet Caching, Batch Audits, Exit Codes & Offline Verification

- **Cache a reference baseline once and reuse it across sellers (0 duplicate reference calls):**
  ```bash
  node packages/core/dist/probe-cli.js --url https://seller-1.example/v1 --model zai-org/glm-5.3-flash-uncensored --reference-url https://ref.example/v1 --save-reference ./ref-cache.json --out ./seller-1.json --json
  node packages/core/dist/probe-cli.js --url https://seller-2.example/v1 --model zai-org/glm-5.3-flash-uncensored --reference-cache ./ref-cache.json --header "X-Custom: value" --json
  ```
- **Or audit an entire list of sellers in one shot (`--targets` JSON array with per-target `model`, `apiKey`, `headers`):**
  ```bash
  node packages/core/dist/probe-cli.js --targets ./targets.json --reference-url https://ref.example/v1 --fail-on-diff --json
  ```
- **Generate a persistent Ed25519 auditor keypair (`keygen`):**
  ```bash
  node packages/core/dist/probe-cli.js keygen --out-prefix ./auditor-ed25519 --json
  ```
- **Custom/private probe bank (`--probes-file`):**
  Supply a JSON array of `{ "id": "...", "prompt": "...", "expectedSubstrings"?: [...], "includeInDifferential"?: boolean }` (minimum 8 total probes, 6 open-ended, to earn `CONSISTENT`; required when signing with `--eip712-key`):
  ```bash
  node packages/core/dist/probe-cli.js --url https://seller.example/v1 --model Qwen/Qwen2.5-1.5B-Instruct --reference-url https://ref.example/v1 --probes-file ./probes.json --sample-probes 8 --out ./seller-1.json --json
  ```
- **Verify a saved scorecard offline (`verify` — always pin `--pubkey` or `--expected-signer`):**
  ```bash
  node packages/core/dist/probe-cli.js verify ./seller-1.json --pubkey ./auditor-ed25519.pub.pem
  # Or pin EIP-712 signer + domain:
  node packages/core/dist/probe-cli.js verify ./seller-1.json --expected-signer 0x... --eip712-chain-id 8453 --eip712-contract 0x... --json
  ```
- **CI / Agent automation flags:**
  - `--json` writes clean structured JSON on BOTH success (`{ "ok": true, ... }`) and error (`{ "ok": false, "code": "...", "error": "..." }`) to `stdout`.
  - `--fail-on-diff` returns semantic exit codes: `0=SAME`, `2=DIFF`, `3=UNDETERMINED`, `1=runtime/argument error`.
  - `--signing-key <pem-file>` pins a persistent Ed25519 auditor keypair (`keygen`); `--eip712-key <path-or-0x-hex>` (or `ASSAY_EIP712_KEY`) attaches an `AssayEscrowGuard` EIP-712 signature (requires `--probes-file`, `--eip712-chain-id`, and `--eip712-contract`).

---

## Upstream TypeScript Usage (`createAssayAip3Verifier`)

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
