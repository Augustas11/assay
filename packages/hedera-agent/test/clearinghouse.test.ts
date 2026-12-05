import { DEMO_AUDITOR_EVM_KEY, generateEd25519Keypair } from "@assay/core";
import { describe, expect, it } from "vitest";
import { AssayClearinghouse, resolveHederaCaip2Network } from "../src/index.js";

describe("AssayClearinghouse Bonded Arena", () => {
  it("reveals target after posting bond, settles round, slashes trivia bot, and updates leaderboard", async () => {
    const ch = new AssayClearinghouse({ simulate: true });
    const initial = ch.getState();

    expect(initial.arenaRound.status).toBe("SEALED");
    expect(initial.arenaRound.revealedTargetEns).toBeNull();
    expect(initial.arenaRound.entries).toHaveLength(3);

    const bondRes = await ch.postArenaBond(
      "alpha-hunter.auditors.assay.eth",
      "assay-prefill-cli",
    );
    expect(bondRes.arenaRound.status).toBe("REVEALED");
    expect(bondRes.arenaRound.revealedTargetEns).toBe(
      "cutrate-q4.providers.assay.eth",
    );
    expect(bondRes.hcsMessage.kind).toBe("ARENA_BOND");

    const settleRes = await ch.submitArenaVerdict({
      auditorEns: "alpha-hunter.auditors.assay.eth",
      verifierTool: "assay-prefill-cli",
      useAssayCli: true,
    });
    expect(settleRes.arenaRound.status).toBe("SETTLED");
    expect(settleRes.arenaRound.groundTruthVerdict).toBe("QUANT_DRIFT");
    expect(settleRes.hcsMessage.kind).toBe("ARENA_SETTLE");

    const triviaBot = settleRes.arenaRound.entries.find(
      (e) => e.auditorEns === "rubberstamp-bot.eth",
    );
    expect(triviaBot?.status).toBe("SLASHED");

    const alphaRow = settleRes.leaderboard.find(
      (r) => r.auditorEns === "alpha-hunter.auditors.assay.eth",
    );
    expect(alphaRow?.lastRoundStatus).toBe("REWARDED");
    expect(alphaRow?.accuracyPct).toBe(100);
    expect(alphaRow?.earnedHbar).toBeGreaterThan(15);

    const resetRes = ch.resetArenaRound();
    expect(resetRes.arenaRound.status).toBe("SEALED");
    expect(resetRes.arenaRound.revealedTargetEns).toBeNull();
  });

  it("slashes a BYO verifier submitting a false CONSISTENT verdict", async () => {
    const ch = new AssayClearinghouse({ simulate: true });
    await ch.postArenaBond("naive-byo.auditors.assay.eth", "byo-naive-tool");

    const res = await ch.submitArenaVerdict({
      auditorEns: "naive-byo.auditors.assay.eth",
      verifierTool: "byo-naive-tool",
      verdict: "CONSISTENT",
      useAssayCli: false,
    });

    const entry = res.arenaRound.entries.find(
      (e) => e.auditorEns === "naive-byo.auditors.assay.eth",
    );
    expect(entry?.status).toBe("SLASHED");
    expect(res.arenaRound.groundTruthVerdict).toBe("QUANT_DRIFT");
  });

  it("flips Net P&L positive after reselling cached scorecards over x402", async () => {
    const ch = new AssayClearinghouse({ simulate: true });
    await ch.runMysteryShopperProbe("cutrate-q4.providers.assay.eth");
    expect(ch.getState().pnlSummary.netProfitHbar).toBeCloseTo(-0.05, 4);

    await ch.buyCachedScorecard("cutrate-q4.providers.assay.eth", "buyer-1.eth");
    await ch.buyCachedScorecard("cutrate-q4.providers.assay.eth", "buyer-2.eth");
    const third = await ch.buyCachedScorecard("cutrate-q4.providers.assay.eth", "buyer-3.eth");

    expect(third.pnlSummary.probeCount).toBe(1);
    expect(third.pnlSummary.scorecardSalesCount).toBe(3);
    expect(third.pnlSummary.netProfitHbar).toBeCloseTo(0.01, 4);
  });

  it("tracks EVM txHash, selects Hedera Mainnet mirror node, and roundtrips state snapshots", async () => {
    const ch = new AssayClearinghouse({ simulate: true, network: "hedera:mainnet" });
    expect(ch.ledger.getStatus().mirrorBaseUrl).toBe(
      "https://mainnet-public.mirrornode.hedera.com",
    );
    expect(ch.getState().runtimeStatus.evmChainId).toBe(8453);
    expect(ch.getState().runtimeStatus.evmChainName).toBe("Base Mainnet");

    const sampleTx = `0x${"cd".repeat(32)}`;
    const bondRes = await ch.postArenaBond(
      "base-auditor.eth",
      "assay-prefill-cli",
      sampleTx,
    );
    const bondedEntry = bondRes.arenaRound.entries.find(
      (e) => e.auditorEns === "base-auditor.eth",
    );
    expect(bondedEntry?.txHash).toBe(sampleTx);

    const snapshot = ch.exportSnapshot();
    const restored = new AssayClearinghouse({ simulate: true, network: "hedera:mainnet" });
    restored.hydrateSnapshot(snapshot);
    expect(restored.getState().arenaRound.status).toBe("REVEALED");
    expect(
      restored.getState().arenaRound.entries.find((e) => e.auditorEns === "base-auditor.eth")
        ?.txHash,
    ).toBe(sampleTx);
  });

  it("initializes with zero synthetic bots in liveArena mode and settles real sealed rounds", async () => {
    const ch = new AssayClearinghouse({ simulate: true, liveArena: true });
    const initial = ch.getState();

    expect(initial.leaderboard).toHaveLength(0);
    expect(initial.arenaRound.entries).toHaveLength(0);
    expect(initial.arenaRound.liveMode).toBe(true);

    ch.openLiveRound({
      roundId: 1,
      targetEns: "real-target.providers.assay.eth",
      endpointUrl: "https://target.example.com/v1/chat/completions",
      saltHex: `0x${"55".repeat(32)}`,
      targetCommitment: `0x${"99".repeat(32)}`,
      claimedModelId: "Qwen/Qwen2.5-1.5B-Instruct",
      bondEth: "0.005",
      bountyEth: "0.02",
      openTxHash: `0x${"12".repeat(32)}`,
    });

    const afterOpen = ch.getState();
    expect(afterOpen.arenaRound.roundId).toBe(1);
    expect(afterOpen.arenaRound.status).toBe("SEALED");
    expect(afterOpen.arenaRound.revealedEndpoint).toBeNull();

    // Unbonded caller cannot submit a verdict in liveArena mode
    await expect(
      ch.submitArenaVerdict({
        auditorEns: "unbonded-attacker.eth",
        verifierTool: "byo-custom-agent",
        verdict: "CONSISTENT",
      }),
    ).rejects.toThrow(/must bond on-chain/);

    // Two real auditors post bonds and submit opposing verdicts; target stays hidden in shared state & HCS
    const bondA = await ch.postArenaBond("hunter-a.eth", "assay-prefill-cli", `0x${"aa".repeat(32)}`);
    expect(bondA.hcsMessage.summary).not.toContain("real-target.providers.assay.eth");
    expect(ch.getState().arenaRound.revealedEndpoint).toBeNull();
    expect(ch.getState().arenaRound.revealedTargetEns).toBeNull();

    await ch.postArenaBond("bot-b.eth", "byo-trivia-only", `0x${"bb".repeat(32)}`);

    await ch.submitArenaVerdict({
      auditorEns: "hunter-a.eth",
      verifierTool: "assay-prefill-cli",
      verdict: "MODEL_SWAP",
      deferSettlement: true,
    });
    await ch.submitArenaVerdict({
      auditorEns: "bot-b.eth",
      verifierTool: "byo-trivia-only",
      verdict: "CONSISTENT",
      deferSettlement: true,
    });

    expect(ch.getState().arenaRound.status).toBe("SEALED");
    expect(ch.getState().arenaRound.revealedEndpoint).toBeNull();

    const settled = await ch.settleLiveArenaRound({
      roundId: 1,
      groundTruthVerdict: "MODEL_SWAP",
      txHash: `0x${"fe".repeat(32)}`,
    });

    expect(settled.arenaRound.status).toBe("SETTLED");
    expect(settled.leaderboard).toHaveLength(2);
    expect(settled.leaderboard[0].auditorEns).toBe("hunter-a.eth");
    expect(settled.leaderboard[0].lastRoundStatus).toBe("REWARDED");
    expect(settled.leaderboard[0].earnedHbar).toBeCloseTo(0.025, 4);
    expect(settled.leaderboard[1].lastRoundStatus).toBe("SLASHED");

    const snap = ch.exportSnapshot();
    expect(snap.sealedRounds?.[1]?.targetEns).toBe("real-target.providers.assay.eth");
  });

  it("fails closed in live mode when signers, non-demo EVM key, or Hedera creds are missing", () => {
    const prevEd = process.env.ASSAY_SIGNING_KEY_PEM;
    const prevEvm = process.env.ASSAY_EVM_AUDITOR_KEY;
    const prevNet = process.env.HEDERA_NETWORK;
    try {
      delete process.env.ASSAY_SIGNING_KEY_PEM;
      delete process.env.ASSAY_EVM_AUDITOR_KEY;
      expect(() => new AssayClearinghouse({ simulate: false })).toThrow(/ASSAY_SIGNING_KEY_PEM/);

      const kp = generateEd25519Keypair();
      process.env.ASSAY_SIGNING_KEY_PEM = kp.privateKeyPem;
      process.env.ASSAY_EVM_AUDITOR_KEY = DEMO_AUDITOR_EVM_KEY;
      expect(() => new AssayClearinghouse({ simulate: false })).toThrow(/DEMO_AUDITOR_EVM_KEY/);

      process.env.ASSAY_EVM_AUDITOR_KEY = `0x${"77".repeat(32)}`;
      expect(() => new AssayClearinghouse({ simulate: false })).toThrow(/HEDERA_ACCOUNT_ID/);

      process.env.HEDERA_NETWORK = "hedera:mainnet";
      expect(resolveHederaCaip2Network()).toBe("hedera:mainnet");
    } finally {
      if (prevEd === undefined) delete process.env.ASSAY_SIGNING_KEY_PEM;
      else process.env.ASSAY_SIGNING_KEY_PEM = prevEd;
      if (prevEvm === undefined) delete process.env.ASSAY_EVM_AUDITOR_KEY;
      else process.env.ASSAY_EVM_AUDITOR_KEY = prevEvm;
      if (prevNet === undefined) delete process.env.HEDERA_NETWORK;
      else process.env.HEDERA_NETWORK = prevNet;
    }
  });
});
