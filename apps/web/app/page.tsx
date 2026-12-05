"use client";

import { useEffect, useState } from "react";
import { ArenaSection } from "../components/ArenaSection";
import { DeveloperCodeSection } from "../components/DeveloperCodeSection";
import { HeroSection } from "../components/HeroSection";
import { LiveProbeSection } from "../components/LiveProbeSection";
import { Navbar } from "../components/Navbar";
import { PurityArena } from "../components/PurityArena";
import { TelemetryAndViralSection } from "../components/TelemetryAndViralSection";
import type { ReplayResult, StateSnapshot } from "../components/types";
import {
  connectEvmWallet,
  getConfiguredArenaAddress,
  sendArenaBondTx,
  sendArenaClaimRewardsTx,
  sendArenaOpenRoundTx,
  sendArenaSettleRoundTx,
  sendArenaVerdictTx,
  sha256BrowserHex,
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

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/state");
      const data = (await res.json()) as StateSnapshot;
      setState(data);
    })();
  }, []);

  function resolveArenaAddress(): `0x${string}` | null {
    return (
      getConfiguredArenaAddress() ??
      (state?.runtimeStatus?.arenaAddress as `0x${string}` | null) ??
      null
    );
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
      if (arenaAddress) {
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
    } finally {
      setBusy(null);
    }
  }

  async function triggerArenaBond(auditorEns: string, verifierTool: string) {
    setBusy("arena:bond");
    setWalletError(null);
    try {
      let txHash: string | undefined;
      let signer = walletAddress;
      const arenaAddress = resolveArenaAddress();
      if (arenaAddress && (walletAddress || state?.arenaRound.liveMode)) {
        signer = walletAddress ?? (await connectEvmWallet(state?.runtimeStatus?.evmChainId));
        if (!walletAddress) setWalletAddress(signer);
        txHash = await sendArenaBondTx({
          arenaAddress,
          from: signer,
          roundId: BigInt(state?.arenaRound.roundId ?? 4),
          bondEth: state?.arenaRound.bondEth ?? "0.005",
          chainId: state?.runtimeStatus?.evmChainId,
        });
        await waitForWalletTxConfirmation(txHash);
      }

      const res = await fetch("/api/arena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "bond",
          auditorEns,
          auditorAddress: signer ?? undefined,
          verifierTool,
          txHash,
        }),
      });
      const data = (await res.json()) as { state?: StateSnapshot; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Bond verification failed");
      if (data.state) setState(data.state);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Bond failed");
    } finally {
      setBusy(null);
    }
  }

  async function triggerArenaSubmit(params: {
    auditorEns: string;
    verifierTool: string;
    verdict?: "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP";
    useAssayCli: boolean;
  }) {
    setBusy("arena:submit");
    setWalletError(null);
    try {
      let txHash: string | undefined;
      const arenaAddress = resolveArenaAddress();
      const chosenVerdict = params.verdict ?? "QUANT_DRIFT";
      if (arenaAddress && (walletAddress || state?.arenaRound.liveMode)) {
        const signer = walletAddress ?? (await connectEvmWallet(state?.runtimeStatus?.evmChainId));
        if (!walletAddress) setWalletAddress(signer);
        const scorecardSha256 = await sha256BrowserHex(
          `${state?.arenaRound.roundId ?? 1}:${params.auditorEns}:${chosenVerdict}:${params.verifierTool}:${Date.now()}`,
        );
        txHash = await sendArenaVerdictTx({
          arenaAddress,
          from: signer,
          roundId: BigInt(state?.arenaRound.roundId ?? 4),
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
    } finally {
      setBusy(null);
    }
  }

  async function triggerArenaSettle(groundTruthVerdict: "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP") {
    setBusy("arena:settle");
    setWalletError(null);
    try {
      let txHash: string | undefined;
      const arenaAddress = resolveArenaAddress();
      if (arenaAddress) {
        const prepRes = await fetch("/api/arena", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "prepare-settle",
            roundId: state?.arenaRound.roundId,
          }),
        });
        const prepData = (await prepRes.json()) as {
          roundId?: number;
          revealedTargetEns?: string;
          revealedEndpoint?: string;
          revealSalt?: `0x${string}`;
          error?: string;
        };
        if (
          !prepRes.ok ||
          !prepData.revealedTargetEns ||
          !prepData.revealedEndpoint ||
          !prepData.revealSalt
        ) {
          throw new Error(prepData.error ?? "Missing sealed preimage to settle round");
        }
        const signer = walletAddress ?? (await connectEvmWallet(state?.runtimeStatus?.evmChainId));
        if (!walletAddress) setWalletAddress(signer);
        txHash = await sendArenaSettleRoundTx({
          arenaAddress,
          from: signer,
          roundId: BigInt(prepData.roundId ?? state?.arenaRound.roundId ?? 1),
          groundTruthVerdictCode: VERDICT_CODE_MAP[groundTruthVerdict],
          revealedTargetEns: prepData.revealedTargetEns,
          revealedEndpoint: prepData.revealedEndpoint,
          revealSalt: prepData.revealSalt,
          chainId: state?.runtimeStatus?.evmChainId,
        });
        await waitForWalletTxConfirmation(txHash);
      }

      const res = await fetch("/api/arena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "settle",
          roundId: state?.arenaRound.roundId,
          groundTruthVerdict,
          txHash,
        }),
      });
      const data = (await res.json()) as { state?: StateSnapshot; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Settle round failed");
      if (data.state) setState(data.state);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Settle failed");
    } finally {
      setBusy(null);
    }
  }

  async function triggerArenaClaim() {
    setBusy("arena:claim");
    setWalletError(null);
    try {
      const arenaAddress = resolveArenaAddress();
      if (!arenaAddress) {
        throw new Error("Arena contract address is not configured");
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
    <div className="min-h-screen bg-[#1a1a1a] text-[#fbfbfb]">
      <Navbar busy={busy} onRunReplay={() => void triggerReplay()} />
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
        onConnectWallet={() => void handleConnectWallet()}
        onOpenRound={(params) => void triggerArenaOpenRound(params)}
        onPostBond={(auditorEns, verifierTool) =>
          void triggerArenaBond(auditorEns, verifierTool)
        }
        onSubmitVerdict={(params) => void triggerArenaSubmit(params)}
        onSettleRound={(verdict) => void triggerArenaSettle(verdict)}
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
      <DeveloperCodeSection />
      <TelemetryAndViralSection
        onEnterArena={scrollToArena}
        onRunReplay={() => void triggerReplay()}
      />
    </div>
  );
}
