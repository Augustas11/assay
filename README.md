# Assay — Purity Testing for AI Compute

> **ETHGlobal Agentic Markets (Classic Track)** · Clean-room MIT repository  
> **Live Demo:** https://assay-eth.vercel.app  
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

```mermaid
flowchart TD
  ENS["Sepolia ENSv2 (assay.eth subnames)"] -->|"Resolve endpoint & claimed SHA-256"| ARENA["Bonded Arena & x402 Clearinghouse"]
  ARENA -->|"HTTP 402 probe pay / scorecard sales"| AGENTS["Competing Verifier Agents (Assay CLI or BYO)"]
  AGENTS -->|"Prefill logprob pass (PyTorch / vLLM / 31ms Replay)"| PROOF["RFC 8785 JCS + Ed25519 + EIP-712 Receipt"]
  PROOF -->|"Publish immutable topics"| HCS["Hedera HCS (Scorecard, Arena & P&L)"]
  PROOF -->|"ROLE_SET_TEXT (ENSIP-25 / ENSIP-26)"| ENS
  HCS -->|"Watchdog freeze or 1s timelock release"| GUARD["AssayArena.sol & AccountBlox Escrow Guard"]
```

---

## Quick 31ms Deterministic Verification (`--mode replay`)

Any judge on macOS, Linux, or CI can verify RFC 8785 JCS canonicalization, Ed25519 + EIP-712 signatures, logprob statistics, and AIP-3 claims without downloading model weights:

```bash
pnpm install
pnpm run verify:replay
```

## Judge Verification Matrix

| Command | Typical Runtime | What It Verifies |
| :--- | :--- | :--- |
| `pnpm run verify:replay` | `< 1s` (zero GPU) | RFC 8785 JCS canonicalization, Ed25519 + EIP-712 signatures, logprob verdicts (`CONSISTENT` / `QUANT_DRIFT` / `MODEL_SWAP`), and AIP-3 claims |
| `pnpm run contracts:test` | `< 1s` | 17 Foundry tests across `AssayArenaTest` (9 tests: commit-reveal, bonds, slashing, payouts) & `AssayEscrowGuardTest` (8 tests: 1s AccountBlox timelock, cheat freezes, stale/signer guards) |
| `pnpm test` | `~3s` | Vitest suites across `@assay/core`, `@assay/hedera-agent`, `@assay/ens-fleet`, and `@assay/bloxchain-guard` |
| `pnpm run scorer:test` | `< 1s` | Python `pytest` suite (`packages/scorer`) for prefill logprob scoring & fixtures |
| `pnpm run secret:scan` | `< 1s` | Zero leaked secrets, private keys, or internal host paths |
| `pnpm run build` | `~5s` | Full TypeScript workspace packages + Next.js 15 production app (`pnpm run dev` for local UI) |

## Live AntSeed Seller Probe & AIP-3 Comparison

Probe any live AntSeed or OpenAI-compatible endpoint directly from the console (`#live-probe` / `/api/probe-live`) or CLI (`pnpm run probe -- --url <provider-url> --model <model-id>`) — see [AntSeed AIP-3 Integration & Auditor Comparison](docs/ANTSEED_AIP3.md).

## Partner Code Map (ETHGlobal Agentic Markets)

| Partner & Prize Track | Code Directory | What Was Built |
| :--- | :--- | :--- |
| **Hedera** (`AI Agents That Pay: x402` · `Most Profitable Agent`) | [`packages/hedera-agent`](packages/hedera-agent) | Two-sided `@x402/hedera` HBAR/HTS loop via Blocky402 (`-0.05` probe / `+0.02` resale) + immutable HCS Scorecard, Arena, and P&L topics |
| **ENS** (`Best Integration of AI Agents with ENSv2`) | [`packages/ens-fleet`](packages/ens-fleet) | Sepolia ENSv2 `PermissionedRegistry` + `PermissionedResolver` + `ENSIP-25` (`AssayAgentRegistry`) + `ENSIP-26` + `ROLE_SET_TEXT` subnames under `assay.eth` |
| **ParticleCS / Bloxchain** (`Best Governed Agentic App`) | [`packages/bloxchain-guard`](packages/bloxchain-guard), [`packages/contracts`](packages/contracts) | Sepolia `AccountBlox` (`1s` timelock floor) governing `AssayEscrowGuard.sol` and `AssayArena.sol` dispute freezes & slashing |

## Live Mainnet Deployment (Base Mainnet + Hedera Mainnet)

Assay defaults its live EVM settlement target to **Base Mainnet (`8453`)** and **Hedera Mainnet (`hedera:mainnet`)**:

```bash
# 1. Deploy AssayAgentRegistry, AssayEscrowGuard, and AssayArena to Base Mainnet (chain 8453)
EXPECTED_CHAIN_ID=8453 ASSAY_GOVERNANCE_ADDRESS=0xYOUR_MULTISIG ASSAY_AUDITOR_EVM_ADDRESS=0xYOUR_AUDITOR \
  pnpm run deploy:base -- --private-key $DEPLOYER_KEY
#    Then open sealed rounds via the operator openRound flow using a random 32-byte salt.

# 2. Provision Hedera Mainnet HCS Scorecard & P&L topics
HEDERA_NETWORK=hedera:mainnet HEDERA_ACCOUNT_ID=0.0.XXXX HEDERA_PRIVATE_KEY=0xYOUR_KEY \
  pnpm run bootstrap:live -- --create-topics

# 3. Set NEXT_PUBLIC_ASSAY_ARENA_ADDRESS, ASSAY_SIMULATE_X402=0, HEDERA_NETWORK=hedera:mainnet,
#    HCS topic IDs, and optional KV_REST_API_URL/KV_REST_API_TOKEN in Vercel env vars, then redeploy.
```
