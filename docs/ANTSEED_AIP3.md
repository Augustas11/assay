# AntSeed AIP-3 Integration & Auditor Comparison

Assay ships an **AIP-3 pluggable verifier** (`assay-prefill-verifier`) that targets live AntSeed and OpenAI-compatible seller endpoints (`/v1/chat/completions`) and produces cryptographically signed scorecards (`RFC 8785 JCS + Ed25519 + EIP-712`).

---

## Side-by-Side Comparison (`Antseed/antseed-verifier` vs Assay)

| Dimension | AntSeed `antseed-verifier` (KBF) | Assay `assay-prefill-verifier` |
| :--- | :--- | :--- |
| **Signal measured** | Knowledge Boundary Fingerprinting (behavioral Q&A responses) | Token-level `logprobs` alignment (`top1Rate`, `meanLogprob`, `margin`) + capability check |
| **Silent 4-bit quantization (`Q4_K_M`)** | Typically passes (`SAME`) if answers remain plausible | Exposes distributional drift (`DIFF` / `QUANT_DRIFT`) |
| **Coarse model swaps (`MODEL_SWAP`)** | Flags `DIFF` on capability failure | Flags `DIFF` on both trivia failure and logprob divergence |
| **Missing `logprobs` behavior** | N/A (prompt/response only) | Fails closed (`UNDETERMINED` / `INSUFFICIENT_SAMPLES`) without fabricating metrics |
| **Downstream settlement rails** | On-chain / IPFS audit reports | Hedera HCS receipts, `@x402/hedera` shared scorecards, ENSv2 `ROLE_SET_TEXT`, and Bloxchain `AccountBlox` freezes |

---

## Run Against a Live AntSeed Seller (CLI)

Probe any local or remote OpenAI-compatible seller endpoint from the repository root:

```bash
pnpm run probe -- \
  --url https://seller.example.com/v1/chat/completions \
  --model Qwen/Qwen2.5-1.5B-Instruct
```

Optional flags:
- `--ens <provider.ens>` — custom provider identifier for EIP-712 binding (`default: live-seller.providers.assay.eth`)
- `--api-key <token>` — Bearer token if the seller requires auth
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
  providerEns: "my-seller.providers.assay.eth",
});

console.log({
  verifierId: audit.verifierId,        // "assay-prefill-verifier"
  verdict: audit.verdict,              // "SAME" | "DIFF" | "UNDETERMINED"
  kbfVerdict: audit.comparison.kbfVerdict,
  divergent: audit.comparison.divergent,
  scorecardSha256: audit.scorecardSha256,
});
```

### Upstream Contribution Roadmap (`Antseed/antseed-verifier`)
1. Expose `IPluggableVerifier`-compatible adapter (`id: "assay-prefill-verifier"`, `runAudit`) in `packages/core/src/antseed-aip3.ts`.
2. Benchmark KBF vs prefill/token-logprob divergence across quantized seller builds (flagging `QUANT_DRIFT` cases where KBF returns `SAME`).
3. Propose optional `top_logprobs` verification claims alongside KBF challenges in `Antseed/antseed-verifier`.
