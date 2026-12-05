import { NextResponse } from "next/server";
import { getClearinghouse, serializeJsonSafe } from "../../../lib/runtime";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      action?: "bond" | "submit" | "reset";
      auditorEns?: string;
      verifierTool?: string;
      verdict?: "CONSISTENT" | "QUANT_DRIFT" | "MODEL_SWAP";
      useAssayCli?: boolean;
    };

    const ch = getClearinghouse();
    let result: unknown;

    if (body.action === "bond") {
      result = await ch.postArenaBond(body.auditorEns, body.verifierTool);
    } else if (body.action === "submit") {
      result = await ch.submitArenaVerdict({
        auditorEns: body.auditorEns,
        verifierTool: body.verifierTool,
        verdict: body.verdict,
        useAssayCli: body.useAssayCli,
      });
    } else if (body.action === "reset") {
      result = ch.resetArenaRound();
    } else {
      return NextResponse.json(
        { error: "Valid action required: bond | submit | reset" },
        { status: 400 },
      );
    }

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
