import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { brokerConnections } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { auditBrokerAccess, auditLog } from "@/lib/audit";

export async function GET() {
  const session = await auth();

  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const connections = await db
    .select({
      id: brokerConnections.id,
      brokerName: brokerConnections.brokerName,
      status: brokerConnections.status,
      createdAt: brokerConnections.createdAt,
    })
    .from(brokerConnections)
    .where(eq(brokerConnections.userId, session.user.id));

  // Log access for audit trail (no credentials exposed)
  for (const conn of connections) {
    auditBrokerAccess(conn.brokerName, conn.id, session.user.id);
  }

  return NextResponse.json({
    brokers: connections.map((connection) => ({ ...connection, status: "unverified" })),
    gatewayStatus: "unavailable",
  });
}

export async function POST() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return NextResponse.json(
    { error: "IBKR paper gateway is unavailable. Broker setup is locked." },
    { status: 503 },
  );
}

export async function DELETE(request: Request) {
  const session = await auth();

  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const brokerId = searchParams.get("id");

    if (!brokerId) {
      return NextResponse.json(
        { error: "Broker connection ID is required" },
        { status: 400 },
      );
    }

    // Fetch the broker to get the name for audit logging
    const [broker] = await db
      .select({
        brokerName: brokerConnections.brokerName,
      })
      .from(brokerConnections)
      .where(
        and(
          eq(brokerConnections.id, brokerId),
          eq(brokerConnections.userId, session.user.id),
        ),
      );

    await db
      .delete(brokerConnections)
      .where(
        and(
          eq(brokerConnections.id, brokerId),
          eq(brokerConnections.userId, session.user.id),
        ),
      );

    // Log deletion for audit trail
    if (broker) {
      auditLog({
        timestamp: new Date().toISOString(),
        operation: "broker.connection.delete",
        brokerName: broker.brokerName,
        brokerId,
        userId: session.user.id,
        outcome: "success",
      });
    }

    return NextResponse.json({ message: "Broker connection removed" });
  } catch (error) {
    console.error("Broker deletion error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
