import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/brokers/route";

const { auth, select, insert } = vi.hoisted(() => ({
  auth: vi.fn(),
  select: vi.fn(),
  insert: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/lib/db", () => ({ db: { select, insert } }));
vi.mock("@/lib/audit", () => ({ auditBrokerAccess: vi.fn() }));

describe("broker safety baseline", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    auth.mockResolvedValue({ user: { id: "user-id" } });
  });

  it("blocks credential setup until the paper gateway exists", async () => {
    expect((await POST()).status).toBe(503);
    expect(insert).not.toHaveBeenCalled();
  });

  it("reports legacy rows as unverified and returns no credentials", async () => {
    const projection = {
      id: "saved",
      brokerName: "Interactive Brokers",
      status: "active",
      createdAt: null,
    };
    select.mockReturnValue({
      from: () => ({ where: async () => [projection] }),
    });

    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      gatewayStatus: "unavailable",
      brokers: [{ ...projection, status: "unverified" }],
    });
    expect(Object.keys(select.mock.calls[0][0])).toEqual([
      "id", "brokerName", "status", "createdAt",
    ]);
  });

  it("requires a session to access broker settings", async () => {
    auth.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await POST()).status).toBe(401);
    expect(select).not.toHaveBeenCalled();
  });
});
