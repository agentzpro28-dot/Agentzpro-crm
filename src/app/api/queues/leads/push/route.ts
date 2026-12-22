import { sendNewLeadPushes } from "@/lib/server/mobile-push-service";
import { isAuthorizedWorkerRequest } from "@/lib/server/worker-auth";

export const runtime = "nodejs";

/**
 * Sends the "New lead" phone pushes. Woken by the database the moment a lead is saved (trigger lead_data_push_insert)
 * and by the every-minute timer crm-lead-push while events wait (migration 20261222120000_mobile_push.sql).
 */
export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();
  if (!(await isAuthorizedWorkerRequest(request, rawBody))) return new Response(null, { status: 403 });

  try {
    await sendNewLeadPushes();
    return new Response(null, { status: 200 });
  } catch (error) {
    console.error(JSON.stringify({ operation: "lead_push_worker", code: "WORKER_FAILED", reason: error instanceof Error ? error.message : "unknown" }));
    return new Response(null, { status: 500 });
  }
}
