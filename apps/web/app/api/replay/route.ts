import { runDeterministicReplay } from "@assay/core";
import { NextResponse } from "next/server";
import { serializeJsonSafe } from "../../../lib/runtime";

export async function POST() {
  const res = await runDeterministicReplay();
  return NextResponse.json(serializeJsonSafe(res));
}
