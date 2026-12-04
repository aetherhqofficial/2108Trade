import { describe, expect, it } from "vitest";
import { missingCandles, parseReplayCsv, replayFilePair } from "@/lib/forex-replay";

const header = "time,open,high,low,close";
const first = "2026-12-01T01:00:00.000Z,158,158.4,157.9,158.3";
const second = "2026-12-01T01:15:00.000Z,158.3,158.5,158.0,158.1";
const now = Date.parse("2026-12-01T01:20:00.000Z");

describe("forex replay CSV", () => {
  it("reads both export filenames and preserves missing intervals", () => {
    expect(replayFilePair("IBKR-EURJPY-5m-MIDPOINT.csv")).toBe("EUR/JPY");
    expect(replayFilePair("IBKR-USDJPY-5m-MIDPOINT.csv")).toBe("USD/JPY");
    expect(replayFilePair("IBKR-GBPJPY-5m-MIDPOINT.csv")).toBeUndefined();
    const [start, last] = parseReplayCsv(`\uFEFF${header}\r\n${first}\r\n${second}\r\n`, now);
    expect(last.close).toBe(158.1);
    expect(missingCandles(undefined, start)).toBe(0);
    expect(missingCandles(start, last)).toBe(2);
  });

  it("rejects open candles and accepts a candle at its closing boundary", () => {
    expect(parseReplayCsv(`${header}\n${second}`, now)).toHaveLength(1);
    expect(() => parseReplayCsv(`${header}\n${second}`, now - 1)).toThrow(/has not closed/);
  });

  it.each([
    first.replace("01:00", "01:01"),
    first.replace("12-01", "11-31"),
    first.replace(".000Z", "+00:00"),
    `${second}\n${first}`,
    `${first}\n${first}`,
  ])("rejects noncanonical chronological input", (rows) => {
    expect(() => parseReplayCsv(`${header}\n${rows}`, now)).toThrow(/timestamp/);
  });

  it.each(["158,157,156,159", "158,,157,158", "0,159,157,158", "158,159,157,NaN", "158,159,157,158,50"])(
    "rejects invalid OHLC prices and extra columns",
    (prices) => {
      expect(() => parseReplayCsv(`${header}\n2026-12-01T01:00:00Z,${prices}`, now)).toThrow(/OHLC/);
    },
  );
});
