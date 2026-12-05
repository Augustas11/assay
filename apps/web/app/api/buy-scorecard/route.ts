import { NextResponse } from "next/server";
import {
  loadClearinghouse,
  persistClearinghouse,
  serializeJsonSafe,
} from "../../../lib/runtime";
import { checkRateLimit } from "../../../lib/ssrf";

function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

export async function POST(req: Request) {
  const allowed = await checkRateLimit(`demo-buy:${getClientIp(req)}`, 10, 60);
  if (!allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded; please retry shortly" },
      { status: 429 },
    );
  }

  try {
    const body = (await req.json()) as {
      providerEns?: string;
      buyerAgent?: string;
    };
    if (!body.providerEns) {
      return NextResponse.json({ error: "providerEns required" }, { status: 400 });
    }
    const ch = await loadClearinghouse();
    if (!ch.simulateMode) {
      return NextResponse.json(
        { error: "Live x402 payment header required; simulated fixture endpoint disabled in live mode" },
        { status: 402 },
      );
    }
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
    console.error("[/api/buy-scorecard]", err);
    return NextResponse.json(
      { error: "Scorecard purchase failed" },
      { status: 500 },
    );
  }
}
