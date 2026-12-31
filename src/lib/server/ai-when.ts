import "server-only";

import { addCalendarDays, nowInZone, zonedDateTime, TIME_PATTERN } from "@/features/leads/task-schedule";
import { isValidCalendarDate } from "@/lib/date-utils";

export const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
export const DAY_KINDS = ["none", "in_minutes", "in_days", "weekday", "calendar_date"] as const;

/** What a note says about the day and time, as the AI read it: words only. The real date is worked out below. */
export interface SpokenWhen {
  dayKind: (typeof DAY_KINDS)[number];
  /** For in_minutes and in_days. */
  amount: number;
  weekday: (typeof WEEKDAYS)[number] | "none";
  /** For calendar_date. */
  day: number;
  month: number;
  /** "HH:mm", or "" when the note gives no clock time. */
  time: string;
}

const MAX_DAYS_AHEAD = 365;
// "5 January" said in December is next month; "5 October" said in December is a day that has gone.
const MAX_DAYS_INTO_NEXT_YEAR = 180;
const NOTHING = { dueDate: null, dueTime: null };

/**
 * The due date and time on the company clock. Anything the note does not say, or that has already passed, stays null for
 * the person to pick.
 */
export function resolveWhen(when: SpokenWhen, timezone: string, now: Date = new Date()): { dueDate: string | null; dueTime: string | null } {
  const { date: today } = nowInZone(timezone, now);
  if (when.dayKind === "in_minutes") {
    if (!(when.amount >= 1 && when.amount <= MAX_DAYS_AHEAD * 1440)) return NOTHING;
    // Rounded up to the next whole minute, so it is never earlier than what was said.
    const due = nowInZone(timezone, new Date(Math.ceil(now.getTime() / 60_000) * 60_000 + Math.round(when.amount) * 60_000));
    return { dueDate: due.date, dueTime: `${String(due.hour).padStart(2, "0")}:${String(due.minute).padStart(2, "0")}` };
  }
  const time = TIME_PATTERN.test(when.time) ? when.time : null;
  const isPast = (date: string) => date < today || (time !== null && zonedDateTime(date, time, timezone).getTime() <= now.getTime());
  const date = resolveDay(when, today, isPast);
  if (!date || date < today) return { dueDate: null, dueTime: time };
  // Today, but the time has gone: keep the day and let the person pick a later time.
  return { dueDate: date, dueTime: isPast(date) ? null : time };
}

function resolveDay(when: SpokenWhen, today: string, isPast: (date: string) => boolean): string | null {
  switch (when.dayKind) {
    case "in_days":
      return when.amount >= 0 && when.amount <= MAX_DAYS_AHEAD ? addCalendarDays(today, Math.round(when.amount)) : null;
    case "weekday": {
      const target = WEEKDAYS.findIndex((name) => name === when.weekday);
      if (target < 0) return null;
      const ahead = (target - new Date(`${today}T00:00:00Z`).getUTCDay() + 7) % 7;
      const next = addCalendarDays(today, ahead);
      // "Saturday 11 am" said on Saturday at noon means next week.
      return isPast(next) ? addCalendarDays(next, 7) : next;
    }
    case "calendar_date": {
      const year = Number(today.slice(0, 4));
      const on = (value: number) => {
        const date = `${value}-${String(when.month).padStart(2, "0")}-${String(when.day).padStart(2, "0")}`;
        return isValidCalendarDate(date) ? date : null;
      };
      const thisYear = on(year);
      if (thisYear && thisYear >= today) return thisYear;
      const nextYear = on(year + 1);
      return nextYear && nextYear <= addCalendarDays(today, MAX_DAYS_INTO_NEXT_YEAR) ? nextYear : null;
    }
    default:
      return null;
  }
}
