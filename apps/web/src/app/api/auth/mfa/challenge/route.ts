import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { mfaFactors } from "@/db/schema";
import { createChallenge } from "@/lib/mfa-challenge";
import { eq, and } from "drizzle-orm";

/**
 * POST /api/auth/mfa/challenge
 *
 * Called during login when MFA is required.
 * Creates a challenge that must be completed before issuing tokens.
 */
export async function POST(request: Request) {
  try {
    const { userId } = await request.json();

    if (!userId) {
      return NextResponse.json(
        { error: "User ID is required" },
        { status: 400 },
      );
    }

    // Check if user has MFA enabled
    const [factor] = await db
      .select({ id: mfaFactors.id })
      .from(mfaFactors)
      .where(
        and(
          eq(mfaFactors.userId, userId),
          eq(mfaFactors.type, "totp"),
          eq(mfaFactors.verified, true),
          eq(mfaFactors.isBackup, false),
        ),
      )
      .limit(1);

    if (!factor) {
      return NextResponse.json(
        { error: "MFA is not enabled for this user" },
        { status: 400 },
      );
    }

    const challengeId = createChallenge(userId);

    return NextResponse.json(
      {
        mfaRequired: true,
        mfaChallengeId: challengeId,
        message: "Enter your 6-digit authenticator code",
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("MFA challenge error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
