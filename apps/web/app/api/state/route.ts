import { NextResponse } from "next/server";
import { getClearinghouse, serializeJsonSafe } from "../../../lib/runtime";

export async function GET() {
  const ch = getClearinghouse();
  return NextResponse.json(serializeJsonSafe(ch.getState()));
}
