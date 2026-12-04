"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { FOREX_PAIRS } from "@2108trade/shared";
import { ReplayCandleChart } from "@/components/ReplayCandleChart";
import {
  MAX_REPLAY_BYTES,
  missingCandles,
  parseReplayCsv,
  replayFilePair,
  type ForexPair,
  type ReplayCandle,
} from "@/lib/forex-replay";

type Dataset = { filename: string; pair: ForexPair; candles: ReplayCandle[] };
type Speed = 1 | 2 | 5;

const utcTime = new Intl.DateTimeFormat("en-AU", {
  timeZone: "UTC",
  dateStyle: "medium",
  timeStyle: "short",
  hourCycle: "h23",
});
const outlineButton = "rounded-lg border border-gray-700 px-3 py-2 text-sm text-gray-200 hover:border-gray-500 disabled:opacity-40";

export default function ForexReplayPage() {
  const [pair, setPair] = useState<ForexPair>(FOREX_PAIRS[0]);
  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>(1);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const importVersion = useRef(0);

  const count = dataset?.candles.length ?? 0;
  const atEnd = cursor >= count - 1;

  useEffect(() => {
    if (!playing || atEnd) return;
    const timer = window.setTimeout(() => {
      const next = cursor + 1;
      setCursor(next);
      if (next >= count - 1) setPlaying(false);
    }, 1000 / speed);
    return () => window.clearTimeout(timer);
  }, [atEnd, count, cursor, playing, speed]);

  async function importCsv(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const version = ++importVersion.current;
    setPlaying(false);
    setError("");
    setLoading(true);
    try {
      if (file.size > MAX_REPLAY_BYTES) throw new Error("Choose a CSV no larger than 1 MB.");
      const candles = parseReplayCsv(await file.text());
      if (version !== importVersion.current) return;
      const importedPair = replayFilePair(file.name) ?? pair;
      setPair(importedPair);
      setDataset({ filename: file.name, pair: importedPair, candles });
      setCursor(0);
    } catch (err) {
      if (version !== importVersion.current) return;
      setError(err instanceof Error ? err.message : "Could not read the CSV.");
    } finally {
      if (version === importVersion.current) setLoading(false);
    }
  }

  const current = dataset?.candles[cursor];
  const gap = current ? missingCandles(dataset?.candles[cursor - 1], current) : 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Forex replay</h1>
        <p className="mt-2 text-sm text-gray-400">
          Step through five-minute candles at your own pace. The CSV stays in this browser.
        </p>
      </div>

      <section className="rounded-2xl border border-gray-800 bg-gray-900/40 p-5">
        <div className="flex flex-wrap items-end gap-4">
          <label className="grid gap-2 text-sm text-gray-300">
            Pair for CSV import
            <select
              value={pair}
              onChange={(event) => setPair(FOREX_PAIRS.find((item) => item === event.target.value) ?? FOREX_PAIRS[0])}
              disabled={loading}
              className="rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-white"
            >
              {FOREX_PAIRS.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <label className="grid min-w-0 gap-2 text-sm text-gray-300">
            Five-minute candle CSV
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => void importCsv(event)}
              className="max-w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-amber-400 file:px-3 file:py-2 file:font-semibold file:text-gray-950"
            />
          </label>
        </div>
        <p className="mt-3 text-xs text-gray-400">Use the dashboard export or a CSV with time, open, high, low and close columns in UTC.</p>
        {loading && <p className="mt-2 text-sm text-gray-300" role="status">Reading CSV…</p>}
        {error && <p className="mt-2 text-sm text-rose-300" role="alert">{error}</p>}
      </section>

      {dataset && current && (
        <section className="space-y-5 rounded-2xl border border-gray-800 bg-gray-900/40 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-semibold">{dataset.pair}</h2>
              <p className="break-all text-xs text-gray-400">{dataset.filename}</p>
            </div>
            <div className="text-sm text-gray-300 tabular-nums">
              {cursor + 1} / {count} candles · {utcTime.format(current.time)} UTC
            </div>
          </div>

          <ReplayCandleChart candles={dataset.candles.slice(Math.max(0, cursor - 39), cursor + 1)} />
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(["open", "high", "low", "close"] as const).map((field) => (
              <div key={field} className="rounded-lg bg-gray-950 px-3 py-2">
                <dt className="text-xs capitalize text-gray-400">{field}</dt>
                <dd className="mt-1 font-mono text-sm text-gray-200">{current[field].toFixed(3)}</dd>
              </div>
            ))}
          </dl>

          <p className="text-xs text-gray-400">Amber markers show gaps. Candle spacing is compressed across gaps.</p>
          {gap > 0 && (
            <p className="text-sm text-amber-300">
              Data gap before this candle · {gap.toLocaleString("en-AU")} five-minute slots without bars
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => { setPlaying(false); setCursor(0); }}
              disabled={cursor === 0 && !playing}
              className={outlineButton}
            >
              Reset
            </button>
            <button
              type="button"
              onClick={() => { setPlaying(false); setCursor(cursor - 1); }}
              disabled={cursor === 0}
              className={outlineButton}
            >
              Previous
            </button>
            <button
              type="button"
              onClick={() => setPlaying(!playing)}
              disabled={atEnd || loading}
              className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-gray-950 disabled:opacity-40"
            >
              {playing ? "Pause" : "Play"}
            </button>
            <button
              type="button"
              onClick={() => { setPlaying(false); setCursor(cursor + 1); }}
              disabled={atEnd}
              className={outlineButton}
            >
              Next
            </button>
            <label className="ml-auto flex items-center gap-2 text-xs text-gray-400">
              Speed
              <select
                value={speed}
                onChange={(event) => setSpeed(Number(event.target.value) as Speed)}
                className="rounded-lg border border-gray-700 bg-gray-950 px-2 py-2 text-sm text-white"
              >
                <option value={1}>1×</option>
                <option value={2}>2×</option>
                <option value={5}>5×</option>
              </select>
            </label>
          </div>
        </section>
      )}
    </div>
  );
}
