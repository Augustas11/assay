"use client";

import { useEffect, useState } from "react";
import { ArenaSection } from "../components/ArenaSection";
import { DeveloperCodeSection } from "../components/DeveloperCodeSection";
import { DetectorProposalSection } from "../components/DetectorProposalSection";
import { HeroSection } from "../components/HeroSection";
import { LiveProbeSection } from "../components/LiveProbeSection";
import { Navbar } from "../components/Navbar";
import { PurityArena } from "../components/PurityArena";
import { TelemetryAndViralSection } from "../components/TelemetryAndViralSection";
import type { ReplayResult, StateSnapshot } from "../components/types";
import {
  connectEvmWallet,
  getConfiguredArenaAddress,
  parseAndHashScorecardInput,
  sendArenaBondTx,
  sendArenaClaimRewardsTx,
  sendArenaOpenRoundTx,
  sendArenaVerdictTx,
  signArenaRevealMessage,
  waitForWalletTxConfirmation,
} from "../lib/wallet";

const VERDICT_CODE_MAP = {
  CONSISTENT: 1,
  QUANT_DRIFT: 2,
  MODEL_SWAP: 3,
} as const;

export default function AssayConsolePage() {
  const [state, setState] = useState<StateSnapshot | null>(null);
  const [replay, setReplay] = useState<ReplayResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [walletAddress, setWalletAddress] = useState<`0x${string}` | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [personalReveal, setPersonalReveal] = useState<{
    roundId: number;
    targetEns: string;
    endpointUrl: string;
  } | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/state", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as StateSnapshot;
        setState(data);
      } catch {
        // Leave initial simulation banner visible if initial /api/state load fails or is rate-limited
      }
    })();
  }, []);

  function resolveArenaAddress(): `0x${string}` | null {
    return (
      getConfiguredArenaAddress() ??
      (state?.runtimeStatus?.arenaAddress as `0x${string}` | null) ??
      null
    );
  }

  function isLiveRoundActive(): boolean {
    return Boolean(state?.arenaRound.liveMode && state?.runtimeStatus?.mode === "live");
  }

  async function refreshState(): Promise<StateSnapshot | null> {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      if (!res.ok) return null;
      const snap = (await res.json()) as StateSnapshot;
      setState(snap);
      return snap;
    } catch {
      return null;
    }
  }

  async function triggerProbe(providerEns: string) {
    setBusy(`probe:${providerEns}`);
    try {
      const res = await fetch("/api/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerEns }),
      });
      const data = await res.json();
      if (data.state) setState(data.state);
    } finally {
      setBusy(null);
    }
  }

  async function triggerBuyScorecard(providerEns: string) {
    setBusy(`buy:${providerEns}`);
    try {
      const res = await fetch("/api/buy-scorecard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerEns }),
      });
      const data = await res.json();
      if (data.state) setState(data.state);
    } finally {
      setBusy(null);
    }
  }

  async function triggerReplay() {
    setBusy("replay");
    try {
      const res = await fetch("/api/replay", { method: "POST" });
      const data = (await res.json()) as ReplayResult;
      setReplay(data);
    } finally {
      setBusy(null);
    }
  }

  async function handleConnectWallet() {
    setWalletError(null);
    try {
      const addr = await connectEvmWallet(state?.runtimeStatus?.evmChainId);
      setWalletAddress(addr);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Wallet connection failed");
    }
  }

  async function triggerArenaOpenRound(params: {
    targetEns: string;
    endpointUrl: string;
    claimedModelId: string;
    roundCategory: "WEIGHT_PURITY" | "ZDR_RESELLER";
    claimedZdrPolicy?: string;
    bondEth: string;
    bountyEth: string;
  }) {
    setBusy("arena:open");
    setWalletError(null);
    try {
      const prepRes = await fetch("/api/arena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "prepare-open",
          targetEns: params.targetEns,
          endpointUrl: params.endpointUrl,
        }),
      });
      const prepData = (await prepRes.json()) as {
        saltHex?: `0x${string}`;
        targetCommitment?: `0x${string}`;
        endpointUrl?: string;
        error?: string;
      };
      if (!prepRes.ok || !prepData.saltHex || !prepData.targetCommitment) {
        throw new Error(prepData.error ?? "Failed to prepare sealed commitment");
      }

      let txHash: string | undefined;
      const arenaAddress = resolveArenaAddress();
      if (isLiveRoundActive() && arenaAddress) {
        const signer = walletAddress ?? (await connectEvmWallet(state?.runtimeStatus?.evmChainId));
        if (!walletAddress) setWalletAddress(signer);
        txHash = await sendArenaOpenRoundTx({
          arenaAddress,
          from: signer,
          targetCommitment: prepData.targetCommitment,
          claimedModelId: params.claimedModelId,
          bondEth: params.bondEth,
          bountyEth: params.bountyEth,
          durationSec: 86_400n,
          chainId: state?.runtimeStatus?.evmChainId,
        });
        await waitForWalletTxConfirmation(txHash);
      }

      const nextId =
        state?.arenaRound.liveMode && state.arenaRound.status === "SETTLED"
          ? state.arenaRound.roundId + 1
          : state?.arenaRound.roundId ?? 1;

      const openRes = await fetch("/api/arena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "open",
          roundId: nextId,
          targetEns: params.targetEns,
          endpointUrl: prepData.endpointUrl ?? params.endpointUrl,
          claimedModelId: params.claimedModelId,
          roundCategory: params.roundCategory,
          claimedZdrPolicy: params.claimedZdrPolicy,
          bondEth: params.bondEth,
          bountyEth: params.bountyEth,
          saltHex: prepData.saltHex,
          txHash,
        }),
      });
      const openData = (await openRes.json()) as { state?: StateSnapshot; error?: string };
      if (!openRes.ok) throw new Error(openData.error ?? "Failed to open round");
      if (openData.state) setState(openData.state);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Open round failed");
      void refreshState();
    } finally {
      setBusy(null);
    }
  }

  async function triggerArenaBond(auditorEns: string, verifierTool: string) {
    setBusy("arena:bond");
    setWalletError(null);
    try {
      let txHash: string | undefined;
      const arenaAddress = resolveArenaAddress();
      if (isLiveRoundActive() && arenaAddress) {
        const fresh = (await refreshState()) ?? state;
        const signer = walletAddress ?? (await connectEvmWallet(fresh?.runtimeStatus?.evmChainId));
        if (!walletAddress) setWalletAddress(signer);
        txHash = await sendArenaBondTx({
          arenaAddress,
          from: signer,
          roundId: BigInt(fresh?.arenaRound.roundId ?? 1),
          bondEth: fresh?.arenaRound.bondEth ?? "0.001",
          chainId: fresh?.runtimeStatus?.evmChainId,
        });
        await waitForWalletTxConfirmation(txHash);
      }

      const res = await fetch("/api/arena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "bond",
          auditorEns,
          verifierTool,
          txHash,
        }),
      });
      const data = (await res.json()) as { state?: StateSnapshot; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Bond verification failed");
      if (data.state) setState(data.state);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Bond failed");
      void refreshState();
    } finally {
      setBusy(null);
    }
  }

  async function triggerArenaSyncBond(
    txHashInput: string,
    auditorEns: string,
    verifierTool: string,
  ) {
    setBusy("arena:sync-bond");
    setWalletError(null);
    try {
      const txHash = txHashInput.trim();
      if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
        throw new Error("Enter a valid 32-byte 0x... BondPosted transaction hash");
      }
      const res = await fetch("/api/arena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "bond",
          auditorEns,
          verifierTool,
          txHash,
        }),
      });
      const data = (await res.json()) as { state?: StateSnapshot; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Bond sync failed");
      if (data.state) setState(data.state);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Sync bond failed");
      void refreshState();
    } finally {
      setBusy(null);
    }
  }

  async function triggerArenaReveal() {
    setBusy("arena:reveal");
    setWalletError(null);
    try {
      const roundId = state?.arenaRound.roundId ?? 1;
      const chainId = state?.runtimeStatus?.evmChainId ?? 8453;
      const arenaAddress = resolveArenaAddress();
      const signer = walletAddress ?? (await connectEvmWallet(chainId));
      if (!walletAddress) setWalletAddress(signer);
      const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const expiry = Math.floor(Date.now() / 1000) + 240;
      const message = `assay-reveal:${chainId}:${arenaAddress ?? "sim"}:${roundId}:${signer.toLowerCase()}:${nonce}:${expiry}`;
      const signature = await signArenaRevealMessage(signer, message);

      const res = await fetch("/api/arena/reveal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roundId, address: signer, nonce, expiry, signature }),
      });
      const data = (await res.json()) as {
        targetEns?: string;
        endpointUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.endpointUrl || !data.targetEns) {
        throw new Error(data.error ?? "Failed to unlock sealed endpoint");
      }
      setPersonalReveal({
        roundId,
        targetEns: data.targetEns,
        endpointUrl: data.endpointUrl,
      });
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Reveal failed");
      void refreshState();
    } finally {
      setBusy(null);
    }
  }

  async function triggerArenaSubmit(params: {
    auditorEns: string;
    verifierTool: string;
    verdict?: "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP";
    useAssayCli: boolean;
    scorecardInput?: string;
  }) {
    setBusy("arena:submit");
    setWalletError(null);
    try {
      let txHash: string | undefined;
      const arenaAddress = resolveArenaAddress();
      const chosenVerdict = params.verdict ?? "QUANT_DRIFT";
      if (isLiveRoundActive() && arenaAddress) {
        const rawScorecard = params.scorecardInput?.trim() ?? "";
        const { scorecardSha256, parsedVerdict } =
          await parseAndHashScorecardInput(rawScorecard);
        if (parsedVerdict && parsedVerdict !== chosenVerdict) {
          throw new Error(
            `Pasted scorecard verdict (${parsedVerdict}) does not match selected button (${chosenVerdict})`,
          );
        }
        const signer = walletAddress ?? (await connectEvmWallet(state?.runtimeStatus?.evmChainId));
        if (!walletAddress) setWalletAddress(signer);
        txHash = await sendArenaVerdictTx({
          arenaAddress,
          from: signer,
          roundId: BigInt(state?.arenaRound.roundId ?? 1),
          verdictCode: VERDICT_CODE_MAP[chosenVerdict],
          scorecardSha256,
          toolTag: params.verifierTool,
          chainId: state?.runtimeStatus?.evmChainId,
        });
        await waitForWalletTxConfirmation(txHash);
      }

      const res = await fetch("/api/arena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "submit", ...params, txHash }),
      });
      const data = (await res.json()) as { state?: StateSnapshot; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Verdict submission failed");
      if (data.state) setState(data.state);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Submit verdict failed");
      void refreshState();
    } finally {
      setBusy(null);
    }
  }

  async function triggerArenaSettle(
    groundTruthVerdict: "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP",
    txHashOverride?: string,
  ) {
    setBusy("arena:settle");
    setWalletError(null);
    try {
      const res = await fetch("/api/arena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "settle",
          roundId: state?.arenaRound.roundId,
          groundTruthVerdict,
          txHash: txHashOverride?.trim() || undefined,
        }),
      });
      const data = (await res.json()) as { state?: StateSnapshot; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Settle round failed");
      if (data.state) setState(data.state);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Settle failed");
      void refreshState();
    } finally {
      setBusy(null);
    }
  }

  async function triggerArenaClaim() {
    setBusy("arena:claim");
    setWalletError(null);
    try {
      const arenaAddress = resolveArenaAddress();
      if (!arenaAddress || !isLiveRoundActive()) {
        throw new Error("Live on-chain Arena contract is not active");
      }
      const signer = walletAddress ?? (await connectEvmWallet(state?.runtimeStatus?.evmChainId));
      if (!walletAddress) setWalletAddress(signer);
      const txHash = await sendArenaClaimRewardsTx({
        arenaAddress,
        from: signer,
        chainId: state?.runtimeStatus?.evmChainId,
      });
      await waitForWalletTxConfirmation(txHash);

      const res = await fetch("/api/arena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "claim", txHash }),
      });
      const data = (await res.json()) as { state?: StateSnapshot; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed to record claim");
      if (data.state) setState(data.state);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Claim rewards failed");
      void refreshState();
    } finally {
      setBusy(null);
    }
  }

  async function triggerArenaReset() {
    setBusy("arena:reset");
    setWalletError(null);
    try {
      const res = await fetch("/api/arena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      });
      const data = (await res.json()) as { state?: StateSnapshot; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Reset failed");
      if (data.state) setState(data.state);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Reset failed");
    } finally {
      setBusy(null);
    }
  }

  function scrollToArena() {
    document.getElementById("arena")?.scrollIntoView({ behavior: "smooth" });
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {state !== null && state.runtimeStatus?.mode !== "live" && (
        <div className="w-full border-b border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-4 py-2 text-center text-[12px] font-medium text-[var(--status-warn-text)]">
          SIMULATION MODE — Showing offline fixture data and simulated x402 / HCS / escrow flows. No live payments or on-chain proofs.
        </div>
      )}
      <Navbar
        busy={busy}
        roundId={state?.arenaRound?.roundId}
        onRunReplay={() => void triggerReplay()}
      />
      <HeroSection
        state={state}
        replay={replay}
        busy={busy}
        onEnterArena={scrollToArena}
      />
      <ArenaSection
        state={state}
        busy={busy}
        walletAddress={walletAddress}
        walletError={walletError}
        personalReveal={personalReveal}
        onConnectWallet={() => void handleConnectWallet()}
        onOpenRound={(params) => void triggerArenaOpenRound(params)}
        onPostBond={(auditorEns, verifierTool) =>
          void triggerArenaBond(auditorEns, verifierTool)
        }
        onSyncBondTx={(txHash, auditorEns, verifierTool) =>
          void triggerArenaSyncBond(txHash, auditorEns, verifierTool)
        }
        onRevealTarget={() => void triggerArenaReveal()}
        onSubmitVerdict={(params) => void triggerArenaSubmit(params)}
        onSettleRound={(verdict, settleTxHash) => void triggerArenaSettle(verdict, settleTxHash)}
        onClaimRewards={() => void triggerArenaClaim()}
        onResetRound={() => void triggerArenaReset()}
      />
      <PurityArena
        state={state}
        busy={busy}
        onProbe={(p) => void triggerProbe(p)}
        onBuyScorecard={(p) => void triggerBuyScorecard(p)}
      />
      <LiveProbeSection />
      <DeveloperCodeSection state={state} />
      <DetectorProposalSection />
      <TelemetryAndViralSection
        roundId={state?.arenaRound?.roundId}
        onEnterArena={scrollToArena}
        onRunReplay={() => void triggerReplay()}
      />
    </div>
  );
}
