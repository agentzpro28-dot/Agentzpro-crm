import "server-only";

import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { AppError } from "@/lib/server/app-error";
import type { TenantRequestContext } from "@/lib/server/tenant-context";

/** Far above what one person or one company needs; they only stop a stuck button or a misused login from running up a bill. */
export const AI_REQUESTS_PER_MINUTE_PER_USER = 20;
export const AI_REQUESTS_PER_DAY_PER_COMPANY = 2_000;
// How long one Redis check may take before the request is let in anyway.
const RATE_LIMIT_TIMEOUT_MS = 1000;

let cached: { user: Ratelimit; company: Ratelimit } | null | undefined;

function getLimiters() {
  if (cached !== undefined) return cached;
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) {
    log("AI_RATE_LIMIT_NOT_CONFIGURED");
    return cached = null;
  }
  const redis = new Redis({ url, token });
  return cached = {
    user: new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(AI_REQUESTS_PER_MINUTE_PER_USER, "60 s"), prefix: "ratelimit:ai-user", timeout: RATE_LIMIT_TIMEOUT_MS }),
    company: new Ratelimit({ redis, limiter: Ratelimit.fixedWindow(AI_REQUESTS_PER_DAY_PER_COMPANY, "1 d"), prefix: "ratelimit:ai-company", timeout: RATE_LIMIT_TIMEOUT_MS }),
  };
}

/** Refuses with 429 when this person or company asks the AI too often. When the check itself fails, the request goes through. */
export async function assertAiAllowed(context: TenantRequestContext): Promise<void> {
  let userAllowed = true;
  let companyAllowed = true;
  try {
    const limiters = getLimiters();
    if (!limiters) return;
    // One after the other: a press refused for the person does not count for the company.
    userAllowed = (await limiters.user.limit(context.userId)).success;
    if (userAllowed) companyAllowed = (await limiters.company.limit(context.tenantId)).success;
  } catch {
    log("AI_RATE_LIMIT_UNAVAILABLE");
    return;
  }
  if (!userAllowed) throw new AppError("Too many AI requests. Try again in a minute.", { status: 429, code: "AI_RATE_LIMITED", retryable: true });
  if (!companyAllowed) throw new AppError("Your company has reached today's AI limit. Try again tomorrow.", { status: 429, code: "AI_DAILY_LIMIT_REACHED" });
}

/** Test hook: forget the cached limiters so a test can change the environment. */
export function resetAiRateLimitersForTests(): void {
  cached = undefined;
}

function log(code: string): void {
  console.error(JSON.stringify({ operation: "ai_rate_limit", code }));
}
