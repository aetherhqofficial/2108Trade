import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { riskLimits } from "@/db/schema";

export async function POST() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.id;

  const pause = { emergencyStop: true, tradingPaused: true, updatedAt: new Date() };
  await db.insert(riskLimits)
    .values({ userId, ...pause })
    .onConflictDoUpdate({ target: riskLimits.userId, set: pause });

  return NextResponse.json({
    success: true,
    message: "Workspace pause recorded. Manage any existing orders in IBKR.",
    brokerCancellation: "unavailable",
  });
}
