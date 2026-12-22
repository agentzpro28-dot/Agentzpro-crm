import { checkMobilePushReceipts } from "@/lib/server/mobile-push-service";
import { isAuthorizedWorkerRequest } from "@/lib/server/worker-auth";

export const runtime = "nodejs";

/** Checks the delivery receipts of sent phone pushes. Woken every 15 minutes by the timer crm-mobile-push-receipts. */
export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();
  if (!(await isAuthorizedWorkerRequest(request, rawBody))) return new Response(null, { status: 403 });

  try {
    await checkMobilePushReceipts();
    return new Response(null, { status: 200 });
  } catch (error) {
    console.error(JSON.stringify({ operation: "push_receipt_worker", code: "WORKER_FAILED", reason: error instanceof Error ? error.message : "unknown" }));
    return new Response(null, { status: 500 });
  }
}
