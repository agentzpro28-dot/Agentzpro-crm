import "server-only";

import { cache } from "react";
import { headers } from "next/headers";
import { createClient, isAuthRetryableFetchError, type SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@/lib/server/app-error";
import { createAuthClient } from "@/lib/server/auth/supabase-auth-client";
import { getSupabaseEnv } from "@/lib/server/env";

export interface AuthenticatedSession {
  userId: string;
}

/**
 * Where a session may come from. "cookie" (the default) is the web app's session cookie and nothing else.
 * "cookie-or-bearer" also accepts a phone app's `Authorization: Bearer <access token>`. Only the CRM access
 * check asks for it. Profile also works with the phone's token: after that check it queries through
 * createRequestUserClient (request-user-client.ts), which sends the same token to the database. Login,
 * onboarding and billing still read and write through the cookie-bound client only, so a token alone must
 * keep getting a 401 from them.
 */
export type SessionSource = "cookie" | "cookie-or-bearer";

/**
 * The phone app's token as this request sends it.
 * - "none": no Authorization header, or a scheme other than Bearer (e.g. Basic added by a proxy): the web session applies.
 * - "malformed": a Bearer header that is not a well-formed Supabase access token. It is refused, never replaced by the
 *   cookie session.
 * - "token": a well-formed token (its signature is checked by verifySession, not here).
 */
export type RequestBearer = { kind: "none" } | { kind: "malformed" } | { kind: "token"; token: string };

/** A Supabase access token is about 1 KB; a value this long is not one. */
const MAX_AUTHORIZATION_LENGTH = 8192;
const BEARER_SCHEME = /^bearer(?:\s|$)/i;
const BEARER_TOKEN = /^bearer +([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/i;
/** The only algorithms getClaims verifies locally; a token with any other `alg`, or no `kid`, it checks over the network. */
const LOCALLY_VERIFIED_ALGORITHMS = new Set(["ES256", "RS256"]);

/**
 * Resolves the current request's authenticated session.
 *
 * Uses `getClaims()`, which verifies the JWT locally (against the cached
 * JWKS endpoint) rather than trusting the unverified user object embedded
 * in `getSession()`'s locally-stored tokens. Returns `null` for any
 * unauthenticated or invalid session rather than throwing, so callers
 * decide how to respond (redirect, 401, etc.).
 *
 * Wrapped in React's `cache()` so that, within a single render pass,
 * multiple call sites (layout guard, page, nested components) share one
 * verification instead of re-verifying the JWT repeatedly.
 */
export const verifySession = cache(async (source: SessionSource = "cookie"): Promise<AuthenticatedSession | null> => {
  if (source === "cookie-or-bearer") {
    const bearer = await readRequestBearer();
    if (bearer.kind === "malformed") return null;
    if (bearer.kind === "token") return verifyBearerToken(bearer.token);
  }

  const supabase = await createAuthClient();
  const { data, error } = await supabase.auth.getClaims();

  if (error || !data?.claims?.sub) {
    return null;
  }

  return { userId: data.claims.sub };
});

/**
 * Reads the request's Bearer token. verifySession and createRequestUserClient both read it here, so the access check
 * and the database client always make the same Bearer-or-cookie choice and act for the same person.
 */
export async function readRequestBearer(): Promise<RequestBearer> {
  const authorization = (await headers()).get("authorization");
  // Only the Bearer scheme is ours; any other (e.g. Basic added by a proxy) leaves the web session as it is.
  if (authorization === null || !BEARER_SCHEME.test(authorization)) return { kind: "none" };
  const token = parseBearerToken(authorization);
  return token === null ? { kind: "malformed" } : { kind: "token", token };
}

/**
 * The compact token from a Bearer header, or null when it is not a well-formed Supabase access token. Shapes
 * getClaims would throw on (a 500) or check over the network are refused here, before Supabase is called.
 */
function parseBearerToken(authorization: string): string | null {
  if (authorization.length > MAX_AUTHORIZATION_LENGTH) return null;
  const match = BEARER_TOKEN.exec(authorization);
  if (!match) return null;

  const [, encodedHeader, encodedPayload, encodedSignature] = match;
  const header = decodeJsonSegment(encodedHeader);
  if (!header || !decodeJsonSegment(encodedPayload)) return null;
  if (typeof header.alg !== "string" || !LOCALLY_VERIFIED_ALGORITHMS.has(header.alg)) return null;
  if (typeof header.kid !== "string" || header.kid === "") return null;

  return `${encodedHeader}.${encodedPayload}.${encodedSignature}`;
}

/**
 * A request that names a Bearer token is judged on that token alone: a malformed or invalid one is refused, never
 * replaced by a cookie session. Supabase being unreachable is a 503, so a phone app does not sign its user out during
 * an outage.
 */
async function verifyBearerToken(token: string): Promise<AuthenticatedSession | null> {
  let result: Awaited<ReturnType<SupabaseClient["auth"]["getClaims"]>>;
  try {
    result = await getTokenVerifier().auth.getClaims(token);
  } catch {
    // Never log the token itself.
    console.error(JSON.stringify({ operation: "bearer_auth", reason: "VERIFY_THREW" }));
    return null;
  }

  if (result.error) {
    if (isAuthRetryableFetchError(result.error)) {
      throw new AppError("Sign-in could not be checked right now.", { status: 503, code: "AUTH_UNAVAILABLE", retryable: true });
    }
    return null;
  }

  const userId = result.data?.claims?.sub;
  return typeof userId === "string" && userId !== "" ? { userId } : null;
}

/** A base64url JWT segment decoded to a JSON object, or null for anything else. */
function decodeJsonSegment(segment: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

let tokenVerifier: SupabaseClient | undefined;

/** Stateless: it only checks the token it is given, never stores a session, and never reads or writes cookies. */
function getTokenVerifier(): SupabaseClient {
  if (!tokenVerifier) {
    const environment = getSupabaseEnv();
    tokenVerifier = createClient(environment.SUPABASE_URL, environment.SUPABASE_PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
  }
  return tokenVerifier;
}
