import "server-only";

/**
 * Text a member typed or pasted, before and after the AI reads it. Phone numbers and emails are found and hidden here by
 * fixed rules, and whatever the AI claims to have read is checked against the text again.
 */

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
// An Indian mobile number (with or without +91 / 0), any other number written with a + country code, or a landline
// with its 0 area code. Never a bare run of digits, which may be a price: 7500000 is 75 lakh.
const PHONE = /(?<![\d.,])(?:(?:\+?91[\s-]{0,2}|0)?[6-9]\d(?:[\s-]?\d){8}|\+(?!91[\s-]{0,2}[6-9])\d(?:[\s-]?\d){7,14}|0\d{2,4}[\s-]?\d{6,8})(?!\d)/gu;

/** Every phone number in the text as it was written, each number once. */
export function findPhones(text: string): string[] {
  const seen = new Set<string>();
  return [...text.matchAll(PHONE)].map((match) => match[0].trim()).filter((phone) => {
    const key = phone.replace(/\D/g, "").slice(-10);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Hides phone numbers and emails, and each part of the lead's own name when it is known. */
export function maskContacts(text: string, leadName?: string | null): string {
  let masked = text.replace(EMAIL, "[EMAIL]").replace(PHONE, "[PHONE]");
  // Longest first, so a short part never cuts a longer one in half. One- and two-letter parts are initials.
  const parts = (leadName ?? "").split(/[^\p{L}\p{M}]+/u).filter((part) => part.length > 2).sort((a, b) => b.length - a.length);
  for (const part of parts) masked = masked.replace(new RegExp(`(?<![\\p{L}\\p{M}])${escapeRegExp(part)}(?![\\p{L}\\p{M}])`, "giu"), "[NAME]");
  return masked.replace(/\[NAME\](?:\s+\[NAME\])+/g, "[NAME]");
}

/** A hidden detail the AI repeated, as words a person can read. */
export function unmaskForReading(text: string): string {
  return text.replace(/\[NAME\]/g, "the buyer").replace(/\[PHONE\]/g, "the phone number").replace(/\[EMAIL\]/g, "the email");
}

const plain = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** The value when the text really contains it, else null: the AI may only pick words out, never add them. */
export function onlyIfWritten(value: string, text: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || /\[(?:NAME|PHONE|EMAIL)\]/.test(trimmed)) return null;
  return plain(text).includes(plain(trimmed)) ? trimmed : null;
}

/** Every number written in the text: "75,00,000" is 7500000, "1.5" is 1.5. */
function numbersIn(text: string): number[] {
  return [...text.replace(/(\d),(?=\d)/g, "$1").matchAll(/\d+(?:\.\d+)?/g)].map((match) => Number(match[0]));
}

/** True when every number in the value is also in the text. */
export function numbersAreWritten(value: string, text: string): boolean {
  const written = new Set(numbersIn(text));
  return numbersIn(value).every((number) => written.has(number));
}

const UNITS = { rupees: 1, thousand: 1_000, lakh: 100_000, crore: 10_000_000 } as const;
export const AMOUNT_UNITS = [...Object.keys(UNITS), "none"] as ["rupees", "thousand", "lakh", "crore", "none"];

/** An amount the AI read ("75" "lakh") in whole rupees; null without a unit or when the text holds no such amount. */
export function toRupees(amount: number, unit: (typeof AMOUNT_UNITS)[number], text: string, max: number): number | null {
  if (unit === "none") return null;
  const rupees = Math.round(amount * UNITS[unit]);
  if (!(rupees >= 1 && rupees <= max)) return null;
  // The same amount may be written another way ("75,00,000" read as 75 lakh).
  const written = numbersIn(text).some((number) => Object.values(UNITS).some((size) => Math.abs(number * size - rupees) < 1));
  return written ? rupees : null;
}
