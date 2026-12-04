import { FOREX_PAIRS } from "@2108trade/shared";

export default function BrokersPage() {
  return (
    <section className="max-w-xl rounded-2xl border border-gray-800 bg-gray-900/40 p-6">
      <h1 className="text-xl font-semibold">Interactive Brokers</h1>
      <p className="mt-2 text-sm text-gray-400">{FOREX_PAIRS.join(" and ")}</p>
      <h2 className="mt-6 font-medium text-amber-400">Connection unavailable</h2>
      <p className="mt-2 text-sm text-gray-300">
        This build is waiting for a verified IBKR paper gateway. Account setup and order submission are locked.
      </p>
    </section>
  );
}
