import { FOREX_PAIRS } from "@2108trade/shared";

export type ForexPair = (typeof FOREX_PAIRS)[number];

export type ReplayCandle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
};

export const FIVE_MINUTES_MS = 5 * 60 * 1000;
export const MAX_REPLAY_BYTES = 1024 * 1024;
const MAX_ROWS = 10_000;
const HEADER = "time,open,high,low,close";
const DECIMAL_PRICE = /^\d+(?:\.\d+)?$/;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00(?:\.000)?Z$/;

export function replayFilePair(filename: string): ForexPair | undefined {
  return FOREX_PAIRS.find(
    (pair) => filename.toUpperCase() === `IBKR-${pair.replace("/", "")}-5M-MIDPOINT.CSV`,
  );
}

/** Parse the UTF-8 OHLC format used by the 2108Trade replay export. */
export function parseReplayCsv(csv: string, now = Date.now()): ReplayCandle[] {
  const lines = csv.replace(/^\uFEFF/, "").trimEnd().split(/\r?\n/);
  if (lines[0] !== HEADER) {
    throw new Error("Use a CSV with the header time,open,high,low,close.");
  }
  if (lines.length < 2 || lines.length > MAX_ROWS + 1) {
    throw new Error(`A replay needs between 1 and ${MAX_ROWS.toLocaleString("en-AU")} candles.`);
  }

  const candles: ReplayCandle[] = [];
  let previous = -Infinity;
  for (let index = 1; index < lines.length; index += 1) {
    const [timestamp, ...prices] = lines[index].split(",").map((field) => field.trim());
    const time = Date.parse(timestamp);
    const iso = timestamp.endsWith(".000Z") ? timestamp : timestamp.replace(/Z$/, ".000Z");
    if (
      !UTC_TIMESTAMP.test(timestamp) || !Number.isFinite(time) ||
      new Date(time).toISOString() !== iso || time % FIVE_MINUTES_MS !== 0 || time <= previous
    ) {
      throw new Error(`Row ${index + 1} needs a unique, ascending five-minute UTC timestamp.`);
    }
    if (time + FIVE_MINUTES_MS > now) {
      throw new Error(`Row ${index + 1} contains a candle that has not closed.`);
    }

    const values = prices.map(Number);
    const [open, high, low, close] = values;
    if (
      prices.length !== 4 || prices.some((price) => !DECIMAL_PRICE.test(price)) ||
      values.some((value) => !Number.isFinite(value) || value <= 0 || value > Number.MAX_SAFE_INTEGER) ||
      low > Math.min(open, close) || high < Math.max(open, close)
    ) {
      throw new Error(`Row ${index + 1} contains invalid OHLC prices.`);
    }

    candles.push({ time, open, high, low, close });
    previous = time;
  }
  return candles;
}

export function missingCandles(previous: ReplayCandle | undefined, current: ReplayCandle): number {
  return previous ? (current.time - previous.time) / FIVE_MINUTES_MS - 1 : 0;
}
