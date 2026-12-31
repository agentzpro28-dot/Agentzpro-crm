import "server-only";

/**
 * Text a member typed or pasted, before and after the AI reads it. Phone numbers and emails are found and hidden here by
 * fixed rules, and whatever the AI claims to have read is checked against the text again.
 */

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
// An Indian mobile number (with or without +91 / 0), any other number written with a + country code, or a landline
// with its 0 area code. Never a bare run of digits, which may be a price: 7500000 is 75 lakh.
// People split numbers with spaces, brackets, dots and any kind of dash, and copied text can hold invisible characters. A digit, or a digit and a separator, before it means it is part of a longer number.
const GAP = "[\\s.()\\-\\u2010-\\u2015\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2069]{0,3}";
const PHONE = new RegExp(
  `(?<!\\d)(?<!\\d[.,])(?:(?:\\+?91${GAP}|0)?[6-9]\\d(?:${GAP}\\d){8}|\\+(?!91${GAP}[6-9])\\d(?:${GAP}\\d){7,14}|\\(?0\\d{2,4}\\)?${GAP}\\d{3,4}${GAP}\\d{3,4})(?!\\d)`, "gu");

// The first digit of each script a phone keyboard in India may type.
const DIGIT_ZEROS = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0xff10];

/** Tamil, Hindi and other digits as 0-9, so every rule below sees them. */
export function normaliseDigits(text: string): string {
  return text.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0)!;
    const zero = DIGIT_ZEROS.find((start) => code >= start && code < start + 10);
    return zero === undefined ? digit : String(code - zero);
  });
}

/** Every phone number in the text, each number once: its digits and +, with one space where it was split. */
export function findPhones(text: string): string[] {
  const seen = new Set<string>();
  return [...text.matchAll(PHONE)].map((match) => match[0].replace(/[^\d+]+/g, " ").trim()).filter((phone) => {
    const key = phone.replace(/\D/g, "").slice(-10);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface KnownContact { name?: string | null; phone?: string | null; email?: string | null }

/** Hides phone numbers and emails, and the lead's own details when they are known, however they are written. */
export function maskContacts(text: string, known: KnownContact = {}): string {
  let masked = text;
  if (known.email?.trim()) masked = masked.replace(new RegExp(escapeRegExp(known.email.trim()), "giu"), "[EMAIL]");
  masked = masked.replace(EMAIL, "[EMAIL]");
  // The lead's own number, also one our rules would not take for a phone (a landline without its area code).
  const digits = (known.phone ?? "").replace(/\D/g, "").slice(-10);
  if (digits.length >= 6) masked = masked.replace(new RegExp(`(?<!\\d)(?:\\+?\\d{1,3}${GAP})?${digits.split("").join(GAP)}(?!\\d)`, "gu"), "[PHONE]");
  masked = masked.replace(PHONE, "[PHONE]");
  // Longest first, so a short part never cuts a longer one in half. One- and two-letter parts are initials.
  const parts = (known.name ?? "").split(/[^\p{L}\p{M}]+/u).filter((part) => part.length > 2).sort((a, b) => b.length - a.length);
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
