import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/market/quotes/route";
import { auth } from "@/lib/auth";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

describe("market quotes proxy", () => {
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

  it("requires a signed-in user before reading quotes", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await GET()).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns only fresh paper quotes for allowlisted pairs", async () => {
    const now = new Date().toISOString();
    const old = new Date(Date.now() - 6000).toISOString();
    fetchMock.mockResolvedValue(Response.json({
      source: "IBKR",
      environment: "paper",
      max_age_ms: 5000,
      quotes: [
        { pair: "EUR/JPY", status: "live", bid: 160.1, ask: 160.2, bid_received_at: now, ask_received_at: now },
        { pair: "USD/JPY", status: "live", bid: 150.1, ask: 150.2, bid_received_at: old, ask_received_at: now },
        { pair: "BTC/JPY", status: "live", bid: 150.1, ask: 150.2, bid_received_at: now, ask_received_at: now },
      ],
    }));
    const result = await GET();
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual({
      quotes: [
        { pair: "EUR/JPY", status: "live", bid: 160.1, ask: 160.2, remainingMs: expect.any(Number) },
        { pair: "USD/JPY", status: "stale" },
      ],
    });
    expect(fetchMock).toHaveBeenCalledWith(new URL("http://quant.internal/api/quant/data/quotes"),
      expect.objectContaining({ headers: { Authorization: "Bearer server-token" }, redirect: "error" }),
    );
  });

  it("fails closed when the upstream is unavailable or uses another environment", async () => {
    fetchMock.mockRejectedValueOnce(new Error("upstream unavailable"));
    expect((await GET()).status).toBe(503);
    fetchMock.mockResolvedValueOnce(Response.json({ source: "IBKR", environment: "live", quotes: [] }));
    expect((await GET()).status).toBe(503);
  });
});
