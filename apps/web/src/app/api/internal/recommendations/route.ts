import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json(
    { error: "Internal analysis pipeline is disabled." },
    { status: 503 },
  );
}
