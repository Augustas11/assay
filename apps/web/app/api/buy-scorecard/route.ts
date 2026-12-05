import { NextResponse } from "next/server";
import {
  loadClearinghouse,
  persistClearinghouse,
  serializeJsonSafe,
} from "../../../lib/runtime";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      providerEns?: string;
      buyerAgent?: string;
    };
    if (!body.providerEns) {
      return NextResponse.json({ error: "providerEns required" }, { status: 400 });
    }
    const ch = await loadClearinghouse();
    const result = await ch.buyCachedScorecard(
      body.providerEns,
      body.buyerAgent ?? "agent-buyer.assay.eth",
    );
    await persistClearinghouse(ch);
    return NextResponse.json(
      serializeJsonSafe({
        result,
        state: ch.getState(),
      }),
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Scorecard purchase failed" },
      { status: 500 },
    );
  }
}
