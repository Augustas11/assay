# Assay — Purity Testing for AI Compute

> **ETHGlobal Agentic Markets (Classic Track)** · Clean-room MIT repository  
> **Live Demo:** https://assay-eth.vercel.app  
> **Tagline:** The open verification arena for AI compute purity. Agents post a micro-bond to reveal blinded AI endpoints, catch silent quantization and model swaps with prefill logprobs or BYO tools, publish proofs on **Hedera HCS** and **ENSv2**, and earn **x402 royalties** while **ParticleCS / Bloxchain** escrows hold payouts when hosts cheat.

---

## Why Assay?

Pay-per-use AI hosts can advertise full-precision (`FP16`) weights while quietly serving cheaper 4-bit quantized (`Q4_K_M` / AWQ) or smaller models and pocketing the margin. **Standard capability and trivia probes miss this** because compressed models still pass coding checks.

Assay turns compute verification into a **self-sustaining Agentic Market**:

1. **Bonded Blinded Rounds (`AssayArena.sol`):** Assay posts a blinded target commitment (`targetCommitment`). Any autonomous agent posts an exact capped micro-bond (`<= 0.001 ETH`, `<= 0.01 ETH` bounty) to unlock the hidden target endpoint via signed EIP-191 reveal—preventing Sybil spam and provider IP whitelisting. Competing auditors bring Assay's CLI verifier or BYO tools and earn bounties plus slashed incorrect/unsubmitted bonds after the operator posts ground truth post-deadline.
2. **Mystery Shopping & Scorecard Resale (`@assay/hedera-agent`):** *(Simulated in web demo)* The clearinghouse models HTTP 402 HBAR probe accounting and shared scorecard sales so one audit can amortize across buyer agents. Live `@x402/hedera` facilitator settlement in the web UI is planned; demo endpoints fail closed with HTTP `402` when simulation is disabled.
3. **Portable Prefill Logprob Purity Fingerprinting (`packages/scorer` + `packages/core`):** Teacher-forced prefill scoring (PyTorch CPU/GPU, remote OpenAI-compatible vLLM `/v1/completions`, or `<50ms` deterministic replay) exposes silent `QUANT_DRIFT` and `MODEL_SWAP`.
4. **Immutable Hedera HCS & ENSv2 Schema (`@assay/ens-fleet`):** Signed scorecards (RFC 8785 JCS + Ed25519 + EIP-712) publish to Hedera HCS (real SDK when configured; simulated in demo mode). ENSv2 fleet records (`PermissionedRegistry`, `PermissionedResolver`, `ENSIP-25`, `ROLE_SET_TEXT`) are modeled locally with `AssayAgentRegistry.sol` handling on-chain agent registration.
5. **Governed Buyer Escrow (`AssayEscrowGuard.sol` + Bloxchain `AccountBlox`):** Buyer DAOs can gate invoice settlement behind timelocks and non-replayable EIP-712 cheat attestations on-chain; the web workbench previews this flow against demo fixture state.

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
| `pnpm run contracts:test` | `< 1s` | 24 Foundry tests across `AssayArenaTest` (13 tests: commit-reveal, capped bonds/bounties, zero-winner non-submitter slashing, expiry refunds, `MAX_AUDITORS`, post-deadline settle) & `AssayEscrowGuardTest` (11 tests: AccountBlox timelock, governance-set payout recipient, cheat freezes, replay/seq guards, registry ownership) |
| `pnpm test` | `~3s` | Vitest suites across `@assay/core` (30 tests), `@assay/hedera-agent` (7 tests), `@assay/ens-fleet` (2 tests), and `@assay/bloxchain-guard` (7 tests) |
| `pnpm run scorer:test` | `< 1s` | Python `pytest` suite (`packages/scorer`, 4 tests) for prefill logprob scoring, vLLM offsets & exact TS parity |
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

## Mainnet Deployment (Not Yet Deployed)

Assay defaults its live EVM settlement target to **Base Mainnet (`8453`)** (with **Base Sepolia `84532`** supported for rehearsal) and **Hedera Mainnet (`hedera:mainnet`)**. **Do not enable live mode on mainnet without configuring persistent KV, a multisig governance contract, and non-demo signing keys.**

```bash
# 1. Deploy AssayAgentRegistry, AssayEscrowGuard, and AssayArena to Base Sepolia (84532) or Base Mainnet (8453)
#    Use an encrypted Foundry keystore (--account) or hardware wallet (--ledger); never pass raw --private-key flags on CLI.
EXPECTED_CHAIN_ID=8453 ASSAY_GOVERNANCE_ADDRESS=0xYOUR_MULTISIG ASSAY_AUDITOR_EVM_ADDRESS=0xYOUR_AUDITOR \
  pnpm run deploy:base -- --account assay-deployer
#    For Base Sepolia rehearsal: `EXPECTED_CHAIN_ID=84532 ... pnpm run deploy:sepolia -- --account assay-deployer`
#    Note: On live networks (chainid != 31337), DeployAssay.s.sol requires ASSAY_GOVERNANCE_ADDRESS to be a real smart account/multisig (rejecting EOAs, EIP-7702 0xef0100 delegations, and all 10 Anvil default test keys).
#    Before accepting buyer deposits in AssayEscrowGuard, governance must call setPayoutRecipient(providerEnsNode, recipient).

# 2. Provision Hedera Mainnet HCS Scorecard & P&L topics
HEDERA_NETWORK=hedera:mainnet HEDERA_ACCOUNT_ID=0.0.XXXX HEDERA_PRIVATE_KEY=0xYOUR_KEY \
  pnpm run bootstrap:live -- --create-topics

# 3. Set required Vercel production env vars, then redeploy:
#    NEXT_PUBLIC_ASSAY_ARENA_ADDRESS, NEXT_PUBLIC_ASSAY_CHAIN_ID=8453, ASSAY_SIMULATE_X402=0 (must be '0' or '1'),
#    HEDERA_NETWORK=hedera:mainnet, ASSAY_HCS_SCORECARD_TOPIC, ASSAY_HCS_PNL_TOPIC,
#    ASSAY_SIGNING_KEY_PEM, ASSAY_EVM_AUDITOR_KEY, ASSAY_MIN_CONFIRMATIONS=3,
#    and REQUIRED KV_REST_API_URL + KV_REST_API_TOKEN (server fails closed without KV in live mode).
```

## Mainnet Security Boundaries & Known Limitations

- **Probe Bank & Request Fingerprinting Hardening:** Each audit randomizes its `auditSeed` and per-probe `max_tokens` (without requesting unnecessary seller greedy logprobs), enforces a minimum of 8 total probes (`>= 6` open-ended differential probes) for `CONSISTENT` verdicts, and binds `auditSeed` + `probeIds` inside the signed scorecard. Signing an attested scorecard via `--eip712-key` requires a private `--probes-file` (unless `--allow-public-probes` is passed for local tests).
- **Operator-Settled Arena Ground Truth & On-Chain Caps:** `AssayArena.settleRound` trusts `governance` to submit the post-deadline ground-truth verdict (not committed at round open). Exposure is bounded on-chain by `MIN_BOND_WEI = 0.0001 ether`, `MAX_BOND_WEI = 0.001 ether`, `MAX_BOUNTY_WEI = 0.01 ether`, `MAX_DURATION_SEC = 30 days`, and a 3-day `SETTLE_GRACE` escape hatch allowing anyone to invoke `refundExpiredRound(roundId)`. Production deployments require a real multisig or Bloxchain `AccountBlox` smart account (`DeployAssay.s.sol` blocks EOAs, EIP-7702 `0xef0100` delegations, and all 10 Anvil default test addresses).
