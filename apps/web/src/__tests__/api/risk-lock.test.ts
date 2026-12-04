import { beforeEach, describe, expect, it, vi } from "vitest";
import { PUT } from "@/app/api/risk/route";
import { POST as stop } from "@/app/api/risk/emergency-stop/route";
import { POST as resume } from "@/app/api/risk/resume/route";

const { auth, insert, values, onConflictDoUpdate } = vi.hoisted(() => ({
  auth: vi.fn(),
  insert: vi.fn(),
  values: vi.fn(),
  onConflictDoUpdate: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/db", () => ({ db: { insert } }));

function updateRisk(settings: Record<string, unknown>) {
  return PUT(new Request("https://trade.example/api/risk", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(settings),
  }));
}

describe("workspace risk lock", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    auth.mockResolvedValue({ user: { id: "user-id" } });
    insert.mockReturnValue({ values });
    values.mockReturnValue({ onConflictDoUpdate });
    onConflictDoUpdate.mockResolvedValue(undefined);
  });

  it("records the workspace pause without claiming a broker cancellation", async () => {
    const response = await stop();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ brokerCancellation: "unavailable" });
    expect(values).toHaveBeenCalledWith(expect.objectContaining({
      userId: "user-id",
      tradingPaused: true,
      emergencyStop: true,
    }));
    expect(onConflictDoUpdate).toHaveBeenCalledOnce();
  });

  it("refuses to resume and leaves the database untouched", async () => {
    expect((await resume()).status).toBe(409);
    expect(insert).not.toHaveBeenCalled();
  });

  it("rejects attempts to clear the pause through planning settings", async () => {
    expect((await updateRisk({ tradingPaused: false })).status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
  });

  it("rejects invalid limits and saves valid planning values without changing pause flags", async () => {
    expect((await updateRisk({ maxDailyLossPct: -1 })).status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
    expect((await updateRisk({ maxDailyLossPct: 2 })).status).toBe(200);
    expect(Object.keys(onConflictDoUpdate.mock.calls[0][0].set).sort()).toEqual([
      "maxDailyLossPct", "updatedAt",
    ]);
  });
});
