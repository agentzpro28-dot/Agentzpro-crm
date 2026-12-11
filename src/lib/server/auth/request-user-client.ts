import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@/lib/server/app-error";
import { readRequestBearer } from "@/lib/server/auth/session";
import { createAuthClient } from "@/lib/server/auth/supabase-auth-client";
import { getSupabaseEnv } from "@/lib/server/env";

export interface RequestUserClient {
  /** Queries run as the person making this request, so the database's own-row rules (RLS) still apply. */
  supabase: SupabaseClient;
  /** The phone app's access token; null for a web (cookie) request. */
  bearerToken: string | null;
}

/**
 * The Supabase client that acts as the person making this request. Call requireCrmAccess() first: it verifies the
 * token this client then sends, and the database checks that token again (its own-row rules are the second lock).
 *
 * - Web (no Bearer header): the cookie-bound createAuthClient(), exactly as before.
 * - Phone app (`Authorization: Bearer <access token>`): a stateless client that sends that same token to the database
 *   and never reads or writes cookies. A new one for every request, never shared: one server instance handles many
 *   requests at the same time, and a shared client could send one person's token on another person's request.
 * - A malformed Bearer header is refused (401), never replaced by the cookie session.
 *
 * The token is never logged.
 */
export async function createRequestUserClient(): Promise<RequestUserClient> {
  const bearer = await readRequestBearer();

  if (bearer.kind === "none") {
    return { supabase: await createAuthClient(), bearerToken: null };
  }

  if (bearer.kind === "malformed") {
    throw new AppError("Authentication is required.", { status: 401, code: "UNAUTHENTICATED" });
  }

  const environment = getSupabaseEnv();
  return {
    supabase: createClient(environment.SUPABASE_URL, environment.SUPABASE_PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${bearer.token}` } },
    }),
    bearerToken: bearer.token,
  };
}
