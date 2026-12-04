import Link from "next/link";
import { FOREX_PAIRS } from "@2108trade/shared";

export default function Home() {
  return (
    <div className="min-h-dvh">
      <header className="border-b border-amber-500/10 px-6 py-4">
        <div className="mx-auto max-w-6xl">
          <Link href="/" className="text-xl font-bold tracking-tight">
            2108<span className="text-amber-400">Trade</span>
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-24">
        <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">Private forex desk</h1>
        <p className="mt-4 text-xl text-amber-400">{FOREX_PAIRS.join(" and ")}</p>
        <p className="mt-6 max-w-xl text-lg text-gray-400">
          Interactive Brokers connectivity is pending. Market data is unavailable and order submission is locked.
        </p>
      </main>
    </div>
  );
}
