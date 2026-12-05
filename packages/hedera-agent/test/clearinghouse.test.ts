import { describe, expect, it } from "vitest";
import { AssayClearinghouse } from "../src/index.js";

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
});
