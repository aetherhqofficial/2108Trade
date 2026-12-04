"use client";

import { useEffect, useState } from "react";
import { FOREX_PAIRS } from "@2108trade/shared";

type Pair = (typeof FOREX_PAIRS)[number];
type Quote = { pair: Pair } & (
  | { status: "live"; bid: number; ask: number; remainingMs: number }
  | { status: "stale" | "unavailable" }
);

export function ForexQuotePanel() {
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [downloading, setDownloading] = useState<Pair | null>(null);
  const [downloadError, setDownloadError] = useState(false);

  async function downloadHistory(pair: Pair) {
    setDownloading(pair);
    setDownloadError(false);
    try {
      const response = await fetch(`/api/market/history?pair=${encodeURIComponent(pair)}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(13000),
      });
      if (!response.ok) throw new Error("IBKR paper history is unavailable");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `IBKR-${pair.replace("/", "")}-5m-MIDPOINT.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setDownloadError(true);
    } finally {
      setDownloading(null);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    let poll: ReturnType<typeof setTimeout>;
    let expiration: ReturnType<typeof setTimeout>;

    async function refresh() {
      const started = performance.now();
      let next: Quote[] = [];
      try {
        const response = await fetch("/api/market/quotes", {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(2500)]),
        });
        if (response.ok) {
          const snapshot: { quotes: Quote[] } = await response.json();
          const elapsed = performance.now() - started;
          next = snapshot.quotes.map((quote) => {
            if (quote.status !== "live") return quote;
            const remainingMs = quote.remainingMs - elapsed;
            return remainingMs > 0 ? { ...quote, remainingMs } : { pair: quote.pair, status: "stale" };
          });
        }
      } catch {
        // Clear the panel when the server cannot confirm the feed.
      }
      if (controller.signal.aborted) return;
      clearTimeout(expiration);

      const startedDisplay = performance.now();
      function expire() {
        const elapsed = performance.now() - startedDisplay;
        const current = next.map((quote): Quote =>
          quote.status === "live" && quote.remainingMs <= elapsed
            ? { pair: quote.pair, status: "stale" }
            : quote,
        );
        setQuotes(current);
        const deadlines = current
          .filter((quote) => quote.status === "live")
          .map((quote) => quote.remainingMs - elapsed);
        if (deadlines.length) expiration = setTimeout(expire, Math.min(...deadlines));
      }
      expire();
      poll = setTimeout(refresh, 2000);
    }

    void refresh();
    return () => {
      controller.abort();
      clearTimeout(poll);
      clearTimeout(expiration);
    };
  }, []);

  return (
    <section className="rounded-2xl border border-gray-800 bg-gray-900/40 p-6">
      <h2 className="text-sm text-gray-400">IBKR paper market data</h2>
      <dl className="mt-3 space-y-3">
        {FOREX_PAIRS.map((pair) => {
          const quote = quotes.find((row) => row.pair === pair);
          return (
            <div key={pair}>
              <dt className="text-sm font-semibold">{pair}</dt>
              <dd className="mt-1 text-sm text-gray-400 tabular-nums">
                {quote?.status === "live"
                  ? `Bid ${quote.bid.toFixed(3)} · Ask ${quote.ask.toFixed(3)}`
                  : quote?.status === "stale" ? "Quote expired" : "Unavailable"}
              </dd>
              <dd>
                <button
                  type="button"
                  onClick={() => void downloadHistory(pair)}
                  disabled={downloading !== null}
                  className="mt-1 text-xs text-amber-400 underline disabled:opacity-50"
                >
                  {downloading === pair ? "Downloading…" : "Download 5-minute history"}
                </button>
              </dd>
            </div>
          );
        })}
      </dl>
      <p className="mt-2 text-xs text-gray-400" role="status">
        {downloadError ? "IBKR paper history is unavailable." : "CSV prices use the midpoint."}
      </p>
    </section>
  );
}
