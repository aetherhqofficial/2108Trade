import { FOREX_PAIRS } from "@2108trade/shared";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  const url = process.env.QUANT_SERVICE_URL;
  const token = process.env.QUANT_QUOTES_TOKEN;
  if (url && token) {
    try {
      const response = await fetch(new URL("/api/quant/data/quotes", url), {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(1500),
      });

      if (response.ok) {
        const snapshot = await response.json();
        if (
          snapshot?.source === "IBKR" &&
          snapshot.environment === "paper" &&
          snapshot.max_age_ms === 5000 &&
          Array.isArray(snapshot.quotes)
        ) {
          const quotes = FOREX_PAIRS.map((pair) => {
            const row = snapshot.quotes.find((item: { pair?: string } | null) => item?.pair === pair);
            if (row?.status === "stale") return { pair, status: "stale" };
            if (
              row?.status === "live" &&
              Number.isFinite(row.bid) && row.bid > 0 &&
              Number.isFinite(row.ask) && row.ask >= row.bid
            ) {
              const now = Date.now();
              const bidAge = now - Date.parse(row.bid_received_at);
              const askAge = now - Date.parse(row.ask_received_at);
              if ([bidAge, askAge].every((age) => Number.isFinite(age) && age >= 0 && age < 5000)) {
                return {
                  pair,
                  status: "live",
                  bid: row.bid,
                  ask: row.ask,
                  remainingMs: 5000 - Math.max(bidAge, askAge),
                };
              }
              return { pair, status: "stale" };
            }
            return { pair, status: "unavailable" };
          });
          return NextResponse.json({ quotes }, { headers });
        }
      }
    } catch {
      // A failed or slow upstream never supplies display prices.
    }
  }
  return NextResponse.json({ error: "IBKR paper quotes unavailable" }, { status: 503, headers });
}
