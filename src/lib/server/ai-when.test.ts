// @vitest-environment node
import { describe, expect, it } from "vitest";
import { resolveWhen, type SpokenWhen } from "@/lib/server/ai-when";

const IST = "Asia/Kolkata";
// Thursday 31 Dec 2026, 14:30:20 in India.
const NOW = new Date("2026-12-31T09:00:20Z");
const said = (when: Partial<SpokenWhen>): SpokenWhen => ({ dayKind: "none", amount: 0, weekday: "none", day: 0, month: 0, time: "", ...when });

describe("resolveWhen", () => {
  it.each([
    ["Saturday 11 am (the PDF's test)", { dayKind: "weekday", weekday: "saturday", time: "11:00" }, "2027-01-02", "11:00"],
    ["today's weekday, later today", { dayKind: "weekday", weekday: "thursday", time: "17:00" }, "2026-12-31", "17:00"],
    ["today's weekday, a time gone: next week", { dayKind: "weekday", weekday: "thursday", time: "11:00" }, "2027-01-07", "11:00"],
    ["tomorrow, no time", { dayKind: "in_days", amount: 1 }, "2027-01-01", null],
    ["today 6 pm", { dayKind: "in_days", amount: 0, time: "18:00" }, "2026-12-31", "18:00"],
    ["today, a time gone: the person picks", { dayKind: "in_days", amount: 0, time: "10:00" }, "2026-12-31", null],
    ["in 2 hours", { dayKind: "in_minutes", amount: 120 }, "2026-12-31", "16:31"],
    ["in 10 hours, past midnight", { dayKind: "in_minutes", amount: 600 }, "2027-01-01", "00:31"],
    ["5 January, over the new year", { dayKind: "calendar_date", day: 5, month: 1, time: "10:30" }, "2027-01-05", "10:30"],
    ["a time without a day", { time: "18:00" }, null, "18:00"],
    ["nothing said", {}, null, null],
    ["a date long gone", { dayKind: "calendar_date", day: 5, month: 10 }, null, null],
    ["a day that does not exist", { dayKind: "calendar_date", day: 31, month: 2 }, null, null],
    ["a weekday kind without a weekday", { dayKind: "weekday" }, null, null],
    ["days back", { dayKind: "in_days", amount: -2 }, null, null],
    ["too far ahead", { dayKind: "in_days", amount: 9_999 }, null, null],
    ["a broken time", { dayKind: "in_days", amount: 1, time: "25:99" }, "2027-01-01", null],
  ] as Array<[string, Partial<SpokenWhen>, string | null, string | null]>)("%s", (_case, when, dueDate, dueTime) => {
    expect(resolveWhen(said(when), IST, NOW)).toEqual({ dueDate, dueTime });
  });

  it("uses the company clock, not the server's: 31 Dec 20:00 UTC is already 1 January in India", () => {
    expect(resolveWhen(said({ dayKind: "in_days", amount: 0 }), IST, new Date("2026-12-31T20:00:00Z")).dueDate).toBe("2027-01-01");
  });
});
