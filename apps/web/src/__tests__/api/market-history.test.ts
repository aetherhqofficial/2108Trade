import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/market/history/route";
import { auth } from "@/lib/auth";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

const request = (pair: string) => new Request(`http://example.test/api/market/history?pair=${encodeURIComponent(pair)}`);
const interval = 5 * 60 * 1000;

function history() {
  const end = Math.floor(Date.now() / interval) * interval;
  return {
    source: "IBKR",
    environment: "paper",
    symbol: "EUR/JPY",
    timeframe: "5m",
    basis: "MIDPOINT",
    window_end: new Date(end).toISOString(),
    candles: [
      { time: new Date(end - 3 * interval).toISOString(), open: 158, high: 159, low: 157, close: 158.1 },
      { time: new Date(end - interval).toISOString(), open: 158.1, high: 159, low: 157, close: 158.2 },
    ],
  };
}

describe("FX midpoint replay export", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("QUANT_SERVICE_URL", "http://quant.internal");
    vi.stubEnv("QUANT_QUOTES_TOKEN", "server-token");
    vi.mocked(auth).mockResolvedValue({ user: { id: "user-1" } } as never);
  });

  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("blocks unsupported pairs and unauthenticated requests", async () => {
    expect((await GET(request("BTC/JPY"))).status).toBe(400);
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await GET(request("EUR/JPY"))).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("exports only verified complete candles, with gaps preserved", async () => {
    const data = history();
    fetchMock.mockResolvedValue(Response.json(data));
    const response = await GET(request("EUR/JPY"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="IBKR-EURJPY-5m-MIDPOINT.csv"');
    expect(await response.text()).toBe([
      "time,open,high,low,close",
      `${data.candles[0].time},158,159,157,158.1`,
      `${data.candles[1].time},158.1,159,157,158.2`,
      "",
    ].join("\r\n"));
  });

  it("returns no attachment if the gateway responds with an incomplete candle", async () => {
    const data = history();
    data.candles[1].time = data.window_end;
    fetchMock.mockResolvedValue(Response.json(data));
    const response = await GET(request("EUR/JPY"));
    expect(response.status).toBe(503);
    expect(response.headers.get("content-disposition")).toBeNull();
  });
});
