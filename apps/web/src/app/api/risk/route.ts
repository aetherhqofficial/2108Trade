import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { riskLimits } from "@/db/schema";
import { eq } from "drizzle-orm";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.id;

  const [limits] = await db
    .select()
    .from(riskLimits)
    .where(eq(riskLimits.userId, userId));

  return NextResponse.json({
    riskLimits: {
      maxRiskPerTradePct: limits?.maxRiskPerTradePct ?? riskLimits.maxRiskPerTradePct.default,
      maxDailyLossPct: limits?.maxDailyLossPct ?? riskLimits.maxDailyLossPct.default,
      maxDrawdownPct: limits?.maxDrawdownPct ?? riskLimits.maxDrawdownPct.default,
      maxExposurePct: limits?.maxExposurePct ?? riskLimits.maxExposurePct.default,
      emergencyStop: limits?.emergencyStop ?? false,
      tradingPaused: limits?.tradingPaused ?? false,
    },
  });
}

export async function PUT(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid risk settings" }, { status: 400 });
  }

  const ranges = {
    maxRiskPerTradePct: [0.5, 10],
    maxDailyLossPct: [1, 20],
    maxDrawdownPct: [5, 50],
    maxExposurePct: [10, 100],
  } as const;
  const updates: Partial<Record<keyof typeof ranges, number>> = {};

  for (const [key, value] of Object.entries(body)) {
    if (!Object.hasOwn(ranges, key)) {
      return NextResponse.json({ error: "Unknown risk setting" }, { status: 400 });
    }
    const field = key as keyof typeof ranges;
    const [min, max] = ranges[field];
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      return NextResponse.json({ error: `Invalid value for ${field}` }, { status: 400 });
    }
    updates[field] = value;
  }
  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No risk settings supplied" }, { status: 400 });
  }

  await db.insert(riskLimits)
    .values({ userId: session.user.id, ...updates })
    .onConflictDoUpdate({
      target: riskLimits.userId,
      set: { ...updates, updatedAt: new Date() },
    });

  return NextResponse.json({ success: true });
}
