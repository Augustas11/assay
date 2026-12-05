import { NextResponse } from "next/server";
import {
  loadClearinghouse,
  persistClearinghouse,
  serializeJsonSafe,
} from "../../../lib/runtime";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      action?: "bond" | "submit" | "reset";
      auditorEns?: string;
      verifierTool?: string;
      verdict?: "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP";
      useAssayCli?: boolean;
      txHash?: string;
    };

    const ch = await loadClearinghouse();
    let result: unknown;

    if (body.action === "bond") {
      result = await ch.postArenaBond(
        body.auditorEns,
        body.verifierTool,
        body.txHash,
      );
    } else if (body.action === "submit") {
      result = await ch.submitArenaVerdict({
        auditorEns: body.auditorEns,
        verifierTool: body.verifierTool,
        verdict: body.verdict,
        useAssayCli: body.useAssayCli,
        txHash: body.txHash,
      });
    } else if (body.action === "reset") {
      result = ch.resetArenaRound();
    } else {
      return NextResponse.json(
        { error: "Valid action required: bond | submit | reset" },
        { status: 400 },
      );
    }

    await persistClearinghouse(ch);

    return NextResponse.json(
      serializeJsonSafe({
        result,
        state: ch.getState(),
      }),
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Arena action failed" },
      { status: 500 },
    );
  }
}
