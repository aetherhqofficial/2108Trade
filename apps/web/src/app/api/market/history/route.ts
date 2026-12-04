import { FOREX_PAIRS } from "@2108trade/shared";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";

const headers = { "Cache-Control": "no-store" };
const BAR_MS = 5 * 60 * 1000;
const MAX_BARS = 288;

function encodeCandles(candles: unknown[], end: number): string | null {
  const rows = ["time,open,high,low,close"];
  let previous = end - MAX_BARS * BAR_MS - BAR_MS;
  for (const row of candles) {
    if (typeof row !== "object" || row === null) return null;
    const { time, open, high, low, close } = row as Record<string, unknown>;
    if (typeof time !== "string") return null;
    const timestamp = Date.parse(time);
    if (!Number.isFinite(timestamp) || timestamp % BAR_MS || timestamp <= previous || timestamp + BAR_MS > end) {
      return null;
    }
    if (
      typeof open !== "number" || typeof high !== "number" ||
      typeof low !== "number" || typeof close !== "number" ||
      [open, high, low, close].some((price) => !Number.isFinite(price) || price <= 0) ||
      low > Math.min(open, close) || high < Math.max(open, close)
    ) {
      return null;
    }
    rows.push([new Date(timestamp).toISOString(), open, high, low, close].join(","));
    previous = timestamp;
  }
  return rows.join("\r\n") + "\r\n";
}

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  const symbol = new URL(request.url).searchParams.get("pair");
  const pair = FOREX_PAIRS.find((item) => item === symbol);
  if (!pair) {
    return NextResponse.json({ error: "Select EUR/JPY or USD/JPY." }, { status: 400, headers });
  }

  const url = process.env.QUANT_SERVICE_URL;
  const token = process.env.QUANT_QUOTES_TOKEN;
  if (url && token) {
    try {
      const response = await fetch(new URL("/api/quant/data/fetch", url), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: pair, timeframe: "5m" }),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(11000),
      });

      if (response.ok) {
        const data = await response.json();
        const end = Date.parse(data?.window_end);
        if (
          data?.symbol === pair && data.timeframe === "5m" && data.source === "IBKR" &&
          data.environment === "paper" && data.basis === "MIDPOINT" &&
          Array.isArray(data.candles) && data.candles.length > 0 &&
          data.candles.length <= MAX_BARS && Number.isFinite(end) && end % BAR_MS === 0 &&
          end <= Date.now() && Date.now() - end < BAR_MS * 2
        ) {
          const csv = encodeCandles(data.candles, end);
          if (csv) {
            const filename = `IBKR-${pair.replace("/", "")}-5m-MIDPOINT.csv`;
            return new NextResponse(csv, {
              headers: {
                ...headers,
                "Content-Type": "text/csv; charset=utf-8",
                "Content-Disposition": `attachment; filename="${filename}"`,
              },
            });
          }
        }
      }
    } catch {
      // A failed upstream must never produce a replay file.
    }
  }

  return NextResponse.json({ error: "IBKR paper history is unavailable." }, { status: 503, headers });
}
