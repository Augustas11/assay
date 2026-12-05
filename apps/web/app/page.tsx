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
} from "../lib/wallet";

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

  async function triggerArenaBond(auditorEns: string, verifierTool: string) {
    setBusy("arena:bond");
    setWalletError(null);
    try {
      let txHash: string | undefined;
      const arenaAddress =
        getConfiguredArenaAddress() ??
        (state?.runtimeStatus?.arenaAddress as `0x${string}` | null);
      if (arenaAddress && walletAddress) {
        txHash = await sendArenaBondTx({
          arenaAddress,
          from: walletAddress,
          roundId: BigInt(state?.arenaRound.roundId ?? 4),
          bondEth: state?.arenaRound.bondEth ?? "0.005",
          chainId: state?.runtimeStatus?.evmChainId,
        });
      }

      const res = await fetch("/api/arena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "bond", auditorEns, verifierTool, txHash }),
      });
      const data = await res.json();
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
    try {
      const res = await fetch("/api/arena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "submit", ...params }),
      });
      const data = await res.json();
      if (data.state) setState(data.state);
    } finally {
      setBusy(null);
    }
  }

  async function triggerArenaReset() {
    setBusy("arena:reset");
    try {
      const res = await fetch("/api/arena", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      });
      const data = await res.json();
      if (data.state) setState(data.state);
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
        onPostBond={(auditorEns, verifierTool) =>
          void triggerArenaBond(auditorEns, verifierTool)
        }
        onSubmitVerdict={(params) => void triggerArenaSubmit(params)}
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
