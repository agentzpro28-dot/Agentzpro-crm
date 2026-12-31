import { addCalendarDays, nowInZone } from "@/features/leads/task-schedule";
import { clockTime } from "@/features/today/today-format";

const dateIn = (value: string, timezone: string) => nowInZone(timezone, new Date(value)).date;

/** "Today, 10:30 AM", "Tomorrow, 4:00 PM", "Sat, 2 Jan, 4:00 PM"; the year only when it is another one. */
export function visitWhen(value: string, timezone: string, now = new Date()): string {
  const day = dateIn(value, timezone);
  // In two parts: browsers disagree on the comma after the weekday.
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: timezone, ...options }).format(new Date(value));
  const today = nowInZone(timezone, now).date;
  const name = day === today ? "Today" : day === addCalendarDays(today, 1) ? "Tomorrow" : day === addCalendarDays(today, -1) ? "Yesterday"
    : `${part({ weekday: "short" })}, ${part({ day: "numeric", month: "short", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) })}`;
  return `${name}, ${clockTime(value, timezone)}`;
}

/** Feedback opens on the day of the visit, on the company clock. The database holds the same rule. */
export function canGiveFeedback(dueAt: string, timezone: string, now = new Date()): boolean {
  return dateIn(dueAt, timezone) <= nowInZone(timezone, now).date;
}

/** "10:15" as "10:15 AM". */
export function pickupClock(time: string): string {
  const [hour, minute] = time.split(":");
  return `${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? "AM" : "PM"}`;
}
