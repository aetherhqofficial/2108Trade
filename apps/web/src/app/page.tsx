"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FOREX_PAIRS } from "@2108trade/shared";

export default function Dashboard() {
  const [paperBalance, setPaperBalance] = useState<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/paper/account", { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (typeof data?.paperAccount?.balance === "number") {
          setPaperBalance(data.paperAccount.balance);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">Trading desk</h1>
      <p className="mt-2 text-sm text-gray-400">Interactive Brokers · {FOREX_PAIRS.join(" and ")}</p>

      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <section className="rounded-2xl border border-gray-800 bg-gray-900/40 p-6">
          <h2 className="text-sm text-gray-400">Market data</h2>
          <p className="mt-2 text-xl font-semibold">No IBKR feed</p>
          <p className="mt-1 text-sm text-gray-400">Quotes and AI market analysis are unavailable.</p>
        </section>
        <section className="rounded-2xl border border-gray-800 bg-gray-900/40 p-6">
          <h2 className="text-sm text-gray-400">Broker account</h2>
          <p className="mt-2 text-xl font-semibold">Unverified</p>
          <p className="mt-1 text-sm text-gray-400">Account value, positions and P&amp;L are unavailable.</p>
        </section>
        <section className="rounded-2xl border border-gray-800 bg-gray-900/40 p-6">
          <h2 className="text-sm text-gray-400">Local practice balance</h2>
          <p className="mt-2 text-xl font-semibold">
            {paperBalance === null ? "Unavailable" : paperBalance.toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </p>
          <p className="mt-1 text-sm text-gray-400">Simulation units</p>
        </section>
      </div>

      <p className="mt-8 text-sm font-medium text-amber-400">Order submission is locked.</p>
      <div className="mt-4 flex gap-5 text-sm">
        <Link className="text-amber-400 underline" href="/brokers">IBKR setup</Link>
        <Link className="text-amber-400 underline" href="/settings/risk">Risk settings</Link>
      </div>
    </div>
  );
}
