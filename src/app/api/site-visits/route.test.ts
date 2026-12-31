// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/site-visits/route";
import { PATCH } from "@/app/api/site-visits/[id]/route";
import { AppError } from "@/lib/server/app-error";

const mocks = vi.hoisted(() => ({ access: vi.fn(), read: vi.fn(), change: vi.fn() }));
vi.mock("@/lib/server/auth/access", () => ({ requireCrmAccess: mocks.access }));
vi.mock("@/lib/server/site-visit-service", () => ({ getSiteVisits: mocks.read, changeSiteVisit: mocks.change }));

const LEAD = "11111111-1111-4111-8111-111111111111";
const TASK = "22222222-2222-4222-8222-222222222222";
const DUE = { dueDate: "2027-01-02", dueTime: "16:00" };
const PICKUP = { pickupType: "pickup_booked", driverName: " Ravi ", driverPhone: "", pickupTime: "10:15", pickupPlace: null };
const NO_PICKUP = { pickupType: "buyer_drives", driverName: null, driverPhone: null, pickupTime: null, pickupPlace: null };
const get = (query = "") => GET(new Request(`http://localhost/api/site-visits${query}`));
const patch = (body: unknown, id = LEAD) => PATCH(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.access.mockResolvedValue({ tenantId: "a" });
  mocks.read.mockResolvedValue({ planned: [] });
});

describe("GET /api/site-visits", () => {
  it("reads for the signed-in member only", async () => {
    expect((await get(`?tenantId=b&limits=${encodeURIComponent('{"waiting":100}')}`)).status).toBe(200);
    expect(mocks.read).toHaveBeenCalledWith({ tenantId: "a" }, { waiting: 100 });
  });
  it.each(["x", '{"planned":5000}', '{"other":1}', '{"planned":"1"}'])("refuses the limits %s", async (limits) => {
    expect((await get(`?limits=${encodeURIComponent(limits)}`)).status).toBe(400);
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it("reads nothing without access", async () => {
    mocks.access.mockRejectedValue(new AppError("Sign in.", { status: 401, code: "UNAUTHENTICATED" }));
    expect((await get()).status).toBe(401);
    expect(mocks.read).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/site-visits/[id]", () => {
  it.each([
    [{ action: "pickup", taskId: TASK, pickup: PICKUP }, { action: "pickup", taskId: TASK, pickup: { ...PICKUP, driverName: "Ravi", driverPhone: null } }],
    [{ action: "pickup", taskId: TASK, pickup: NO_PICKUP }, undefined],
    [{ action: "reschedule", taskId: TASK, due: DUE }, undefined],
    [{ action: "set_date", due: DUE }, undefined],
    [{ action: "result", taskId: TASK, result: "price_high" }, undefined],
    [{ action: "result", taskId: TASK, result: "no_show", next: { title: "Site Visit", ...DUE } }, undefined],
  ])("saves %j", async (body, sent) => {
    expect((await patch(body)).status).toBe(200);
    expect(mocks.change).toHaveBeenCalledWith({ tenantId: "a" }, LEAD, sent ?? body);
  });

  it.each([
    [{ action: "result", taskId: TASK, result: "not_suitable" }], // the next step is missing
    [{ action: "result", taskId: TASK, result: "loved_it", next: { title: "x", ...DUE } }], // its next step is fixed
    [{ action: "result", taskId: TASK, result: "loved_it", status: "Sale" }], [{ action: "result", taskId: TASK, result: "great" }],
    [{ action: "result", taskId: "1", result: "loved_it" }], [{ action: "set_date", due: { dueDate: "2027-02-30", dueTime: "16:00" } }],
    [{ action: "set_date", due: { ...DUE, dueTime: "25:00" } }], [{ action: "set_date", due: DUE, tenantId: "b" }],
    [{ action: "pickup", taskId: TASK, pickup: { ...NO_PICKUP, driverName: "Ravi" } }], [{ action: "pickup", taskId: TASK, pickup: { ...PICKUP, pickupPlace: "x".repeat(201) } }],
    [{ action: "delete", taskId: TASK }], [{}],
  ])("refuses %j", async (body) => {
    expect((await patch(body)).status).toBe(400);
    expect(mocks.change).not.toHaveBeenCalled();
  });

  it("refuses a malformed lead id, and saves nothing without access", async () => {
    expect((await patch({ action: "set_date", due: DUE }, "1 or 1=1")).status).toBe(400);
    mocks.access.mockRejectedValue(new AppError("Your plan has ended.", { status: 403, code: "NO_ACCESS" }));
    expect((await patch({ action: "set_date", due: DUE })).status).toBe(403);
    expect(mocks.change).not.toHaveBeenCalled();
  });
});
