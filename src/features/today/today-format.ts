import type { TodayLead } from "@/lib/server/today-service";

const DAY_MS = 86_400_000;

/** "4:30 PM" on the company clock. */
export function clockTime(value: string, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(value));
}

/** "Wednesday, 30 December" on the company clock. */
export function dayHeading(timezone: string, now = new Date()): string {
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: timezone, ...options }).format(now);
  return `${part({ weekday: "long" })}, ${part({ day: "numeric", month: "long" })}`;
}

const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;

export function quietDays(lead: TodayLead, now = Date.now()): string {
  return `${days(Math.floor((now - new Date(lead.lastActivityAt ?? lead.arrivedAt).getTime()) / DAY_MS))} quiet`;
}

/** "2 days late", "Due at 4:30 PM", "Was due at 9:00 AM", "Arrived today". */
export function dueText(lead: TodayLead, timezone: string, now = Date.now()): string {
  if (lead.daysLate > 0) return lead.task ? `${days(lead.daysLate)} late` : `Waiting ${days(lead.daysLate)}`;
  if (!lead.task) return "Arrived today";
  return `${new Date(lead.task.dueAt).getTime() < now ? "Was due at" : "Due at"} ${clockTime(lead.task.dueAt, timezone)}`;
}

/** Why this lead is first, from the same facts that put it there. */
export function whyFirst(lead: TodayLead): string {
  const label = lead.label === "Not Interested" || lead.label === "Unlabelled" ? "" : ` This is a ${lead.label} lead.`;
  if (!lead.task) return `${lead.daysLate > 0 ? `New lead, waiting ${days(lead.daysLate)} for a first call.` : "New lead that arrived today and has not been called yet."}${label}`;
  if (lead.daysLate > 0) return `No other follow-up has waited longer: ${days(lead.daysLate)} late.${label}`;
  return `Nothing is late from earlier days, so today's calls come next.${label}`;
}
