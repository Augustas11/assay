import { NextResponse } from "next/server";
import { loadClearinghouse, serializeJsonSafe } from "../../../lib/runtime";

export async function GET() {
  const ch = await loadClearinghouse();
  return NextResponse.json(serializeJsonSafe(ch.getState()));
}
