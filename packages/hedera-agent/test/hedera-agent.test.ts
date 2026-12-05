import { describe, expect, it } from "vitest";
import { AssayClearinghouse } from "../src/index.js";

describe("@assay/hedera-agent", () => {
  it("runs two-sided x402 mystery shopping with positive amortized PnL and Bloxchain freezes", async () => {
    const ch = new AssayClearinghouse({ simulate: true });

    const honestRes = await ch.runMysteryShopperProbe("honest-fp16.providers.assay.eth");
    expect(honestRes.envelope.scorecard.verdict).toBe("CONSISTENT");
    expect(honestRes.escrow.status).toBe("SETTLED");

    const cheatRes = await ch.runMysteryShopperProbe("cutrate-q4.providers.assay.eth");
    expect(cheatRes.envelope.scorecard.capabilityProbePassed).toBe(true);
    expect(cheatRes.envelope.scorecard.verdict).toBe("QUANT_DRIFT");
    expect(cheatRes.escrow.status).toBe("FROZEN_DISPUTE");

    // 4 external buyers buy the shared cached scorecard -> net positive P&L
    for (let i = 0; i < 4; i++) {
      await ch.buyCachedScorecard("cutrate-q4.providers.assay.eth", `buyer-${i}.assay.eth`);
    }

    const state = ch.getState();
    expect(state.ensFleet["cutrate-q4.providers.assay.eth"].textRecords["assay.latest.verdict"]).toBe(
      "QUANT_DRIFT",
    );
    expect(state.pnlSummary.probeSpendHbar).toBeCloseTo(0.1, 4);
    expect(state.pnlSummary.scorecardRevenueHbar).toBeCloseTo(0.08, 4);

    // 2 more scorecard sales turn the clearinghouse net profitable
    await ch.buyCachedScorecard("honest-fp16.providers.assay.eth", "buyer-4.assay.eth");
    await ch.buyCachedScorecard("honest-fp16.providers.assay.eth", "buyer-5.assay.eth");
    expect(ch.ledger.getPnLSummary().netProfitHbar).toBeGreaterThan(0);
  });
});
