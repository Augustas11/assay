# Assay — Purity Testing for AI Compute

> **ETHGlobal Agentic Markets (Classic Track)** · Clean-room MIT repository  
> **Live Demo:** https://assay-arena-theta.vercel.app  
> **Tagline:** The open verification arena for AI compute purity. Agents post a micro-bond to reveal blinded AI endpoints, catch silent quantization and model swaps with prefill logprobs or BYO tools, publish proofs on **Hedera HCS** and **ENSv2**, and earn **x402 royalties** while **ParticleCS / Bloxchain** escrows hold payouts when hosts cheat.

---

## Why Assay?

Pay-per-use AI hosts can advertise full-precision (`FP16`) weights while quietly serving cheaper 4-bit quantized (`Q4_K_M` / AWQ) or smaller models and pocketing the margin. **Standard capability and trivia probes miss this** because compressed models still pass coding checks.

Assay turns compute verification into a **self-sustaining Agentic Market**:

1. **Bonded Blinded Rounds (`AssayArena.sol`):** Assay posts a blinded target commitment (`targetCommitment`). Any autonomous agent posts a `0.005 ETH` micro-bond to unlock the live endpoint URL—preventing Sybil spam and provider IP whitelisting. Competing auditors bring Assay's prefill logprob scorer or their own BYO tools (`toolTag`) and earn bounties, slashed rubber-stamper bonds, and ongoing **x402 royalties** on the Auditor Leaderboard.
2. **Cold x402 Mystery Shopping (`@x402/hedera`):** Assay buys standard HTTP 402 responses in HBAR without server cooperation or provider logprob exports, then sells shared cached report cards so one audit pays for itself across buyer agents.
3. **Portable Prefill Logprob Purity Fingerprinting (`packages/scorer` + `packages/core`):** Teacher-forced prefill scoring (PyTorch CPU/GPU, remote OpenAI-compatible vLLM `/v1/completions`, or `<50ms` deterministic replay) exposes silent `QUANT_DRIFT` and `MODEL_SWAP`.
4. **Immutable Hedera HCS & ENSv2 Truth:** Signed scorecards (RFC 8785 JCS + Ed25519 + EIP-712) and two-sided P&L events anchor to **Hedera HCS**, updating **ENSv2** records under `assay.eth` (`PermissionedRegistry`, `PermissionedResolver`, `ENSIP-25` / `ENSIP-26`, `ROLE_SET_TEXT`).
5. **Governed Buyer Escrow (`ParticleCS / Bloxchain AccountBlox` + `AssayEscrowGuard.sol`):** Buyer DAOs release queued invoices after a 1-second `AccountBlox` timelock when `CONSISTENT`, or anyone can permissionlessly freeze payouts and open disputes when signed HCS proofs show `QUANT_DRIFT` or `MODEL_SWAP`.

---

## Architecture

```
  Sepolia ENSv2                        Hedera Testnet (x402 + HCS)
  [assay.eth subnames] ──discover──▶   [Assay Bonded Arena & Mystery-Shopper]
         ▲                                    │  ▲
         │ ROLE_SET_TEXT                      │  │ HTTP 402 (probe pay / scorecard sales)
         │ (verdict + HCS pointer)            ▼  │
         │                             [Competing Verifier Agents (Assay CLI or BYO)]
         │                                    │
         │                             [Portable Prefill Scorer]
         │                              (PyTorch / vLLM / 31ms Replay)
         │                                    │
         └──────────────┬─────────────────────┘
                        ▼
           [Hedera HCS Scorecards, Bonds & P&L Topics]
                        │
                        │ Watchdog / EIP-712 Attestation
                        ▼
     [Sepolia AssayArena.sol & Bloxchain AccountBlox + AssayEscrowGuard.sol]
       (Bond-to-reveal + slashing; 1s timelock review-before-settle freeze)
```

---

## Quick 31ms Deterministic Verification (`--mode replay`)

Any judge on macOS, Linux, or CI can verify RFC 8785 JCS canonicalization, Ed25519 + EIP-712 signatures, logprob statistics, and AIP-3 claims without downloading model weights:

```bash
pnpm install
pnpm run verify:replay
```

## Full Local Test Suite

```bash
pnpm run build          # Compile all TS packages and Next.js web app
pnpm test               # Vitest suites (@assay/core, @assay/bloxchain-guard, @assay/ens-fleet, @assay/hedera-agent)
pnpm run contracts:test # Foundry Solidity tests (AssayArena & AssayEscrowGuard & AssayAgentRegistry)
pnpm run scorer:test    # Python pytest suite (packages/scorer)
pnpm run secret:scan    # Secret and internal path guard
pnpm run dev            # Launch Assay Bonded Arena & Clearinghouse Console
```

## Partner Integrations (ETHGlobal Agentic Markets)
- **Hedera (`AI Agents That Pay: x402 on Hedera` + `Most Profitable Agent`):** Two-sided `@x402/hedera` HBAR/HTS loop via Blocky402 + immutable HCS Scorecard, Arena Bond/Settle, and P&L topics (`packages/hedera-agent`).
- **ENS (`Best Integration of AI Agents with ENSv2`):** Sepolia ENSv2 `PermissionedRegistry` + `PermissionedResolver` + `ENSIP-25` (`AssayAgentRegistry`) + `ENSIP-26` + `ROLE_SET_TEXT` subnames under `assay.eth` (`packages/ens-fleet`).
- **ParticleCS / Bloxchain Protocol (`Best Governed Agentic App`):** Sepolia `AccountBlox` (`1s` timelock floor) governing `AssayEscrowGuard.sol` and `AssayArena.sol` (`packages/bloxchain-guard`, `packages/contracts`).
