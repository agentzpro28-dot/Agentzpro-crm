import { NextResponse } from "next/server";
import { MAX_ROOFANDFLOOR_WEBHOOK_BODY_BYTES, parseRoofandFloorForm } from "@/lib/server/roofandfloor/roofandfloor-lead-mapper";
import { RoofandFloorLeadIntakeService, type RoofandFloorIntakeResult } from "@/lib/server/roofandfloor/roofandfloor-lead-intake-service";

export const runtime = "nodejs";

// A company's RoofandFloor webhook: RoofandFloor pushes each enquiry here, server to server, as POST (JSON, form data,
// multipart, or JSON sent as text) or GET URL parameters, the way our spec page asks (/docs/integrations/roofandfloor).
// The [token] in the URL is the secret and picks the company; an optional API-Key header must then be the same key.
// Every answer says how many leads were accepted ("accepted": 1 or 0; one lead per request) and, when none was, why
// ("reason"). 200 only when the lead was saved: {"success":true,"accepted":1,"message":"Lead received"} ("duplicate":
// true when it was already saved, or added as a note to the lead that has this phone); 4XX {"success":false,
// "accepted":0,"reason":...} = not saved (400 no lead could be read, e.g. no mobile or email; 401 wrong API key; 415 not
// JSON, form data or URL parameters; these three listed under Failed requests in the card; 404 wrong URL; 413 too
// large); 429 = too many leads this minute (Retry-After); 500 = our failure, safe to retry.
type Params = { params: Promise<{ token: string }> };

export async function POST(request: Request, { params }: Params): Promise<Response> {
  return handle(request, "POST", params);
}

export async function GET(request: Request, { params }: Params): Promise<Response> {
  return handle(request, "GET", params);
}

/** A HEAD check never saves anything (Next.js would otherwise answer it with the GET handler, which can save a lead). */
export async function HEAD(): Promise<Response> {
  return new Response(null, { status: 200 });
}

async function handle(request: Request, method: "GET" | "POST", params: Params["params"]): Promise<Response> {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (declaredLength > MAX_ROOFANDFLOOR_WEBHOOK_BODY_BYTES) return respond({ status: 413, message: "Payload too large." });
  try {
    const { token } = await params;
    const rawBody = method === "POST" ? await request.text() : "";
    const result = await new RoofandFloorLeadIntakeService().ingestFromWebhook(token, {
      method,
      headers: request.headers,
      query: parseRoofandFloorForm(new URL(request.url).searchParams),
      rawBody,
    });
    return respond(result);
  } catch {
    console.error(JSON.stringify({ operation: "roofandfloor_lead_webhook", code: "INGESTION_FAILED" }));
    return respond({ status: 500, message: "Temporary failure, retry later." });
  }
}

function respond(result: RoofandFloorIntakeResult): Response {
  if (result.status === 200) {
    // "Webhook ready" (an empty URL check) saves nothing.
    if (!("duplicate" in result)) return NextResponse.json({ success: true, accepted: 0, message: result.message });
    return NextResponse.json(result.duplicate ? { success: true, accepted: 1, message: result.message, duplicate: true } : { success: true, accepted: 1, message: result.message });
  }
  if (result.status === 429) {
    return NextResponse.json({ success: false, accepted: 0, reason: result.message }, { status: 429, headers: { "retry-after": String(result.retryAfterSeconds) } });
  }
  return NextResponse.json({ success: false, accepted: 0, reason: result.message }, { status: result.status });
}
