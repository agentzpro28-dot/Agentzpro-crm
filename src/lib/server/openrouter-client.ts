import "server-only";

import type { ZodType } from "zod";
import { getAiEnv } from "@/lib/server/ai-env";

const CHAT_COMPLETIONS_URL = "https://openrouter.ai/api/v1/chat/completions";
/** In order: OpenRouter tries the next one when the first is down, rate limited or refuses. */
const MODELS = ["google/gemini-3.6-flash", "openai/gpt-5.6-luna"] as const;
/** The companies that may run them. The privacy policy (Sections 5 and 6.4) names exactly these. */
const PROVIDERS = ["google-vertex", "google-ai-studio", "openai"] as const;
// Room for the model's reasoning plus the short JSON reply. Always sent: without it OpenRouter reserves credit for the
// model's full output length and can refuse a small balance (402).
const MAX_OUTPUT_TOKENS = 4_000;

export class AiRequestError extends Error {
  public readonly code: string;
  public readonly retryable: boolean;

  public constructor(message: string, options: { code: string; retryable: boolean }) {
    super(message);
    this.name = "AiRequestError";
    this.code = options.code;
    this.retryable = options.retryable;
  }
}

export interface AiRequest<T> {
  /** Names the call in the log. */
  feature: "lead_label" | "note_summary" | "lead_fill";
  system: string;
  user: string;
  /** The JSON schema the model is held to. The reply is still checked against `reply`: guardrails never look at replies. */
  schema: Record<string, unknown>;
  reply: ZodType<T>;
  /** Bounds the whole call, including OpenRouter's fallback and reading the reply. */
  timeoutMs: number;
  /**
   * The try number, from 1. OpenRouter switches models by itself when one fails, but not when it is merely too slow for
   * our timeout or answers with something unusable. So every second try starts with the other model.
   */
  attempt?: number;
}

/** One AI call. Writes one log line about it: never the text that was sent or the reply. */
export async function requestAi<T>(request: AiRequest<T>): Promise<T> {
  const startedAt = Date.now();
  let payload: CompletionPayload | null = null;
  try {
    payload = await requestCompletion(buildBody(request), request.timeoutMs);
    const reply = readReply(payload, request.reply);
    logCall(request.feature, "ok", startedAt, payload);
    return reply;
  } catch (error) {
    logCall(request.feature, error instanceof AiRequestError ? error.code : "AI_UNEXPECTED_FAILURE", startedAt, payload);
    throw error;
  }
}

function buildBody(request: AiRequest<unknown>): string {
  return JSON.stringify({
    models: (request.attempt ?? 1) % 2 === 0 ? [...MODELS].reverse() : MODELS,
    messages: [
      { role: "system", content: request.system },
      { role: "user", content: request.user },
    ],
    response_format: { type: "json_schema", json_schema: { name: request.feature, strict: true, schema: request.schema } },
    reasoning: { effort: "low" },
    max_tokens: MAX_OUTPUT_TOKENS,
    provider: {
      only: PROVIDERS,
      // Never a company that may store the text or train on it.
      data_collection: "deny",
      // Only where the reply format above is enforced, instead of silently ignored.
      require_parameters: true,
    },
  });
}

function readReply<T>(payload: CompletionPayload | null, schema: ZodType<T>): T {
  // An error while the model was answering arrives inside a 200 reply.
  const choice = payload?.choices?.[0];
  const failure = payload?.error ?? choice?.error;
  if (failure) throw httpError(typeof failure.code === "number" ? failure.code : 502);

  const content = choice?.message?.content;
  if (typeof content !== "string") {
    throw new AiRequestError("The AI gateway response did not include a message.", { code: "AI_RESPONSE_MALFORMED", retryable: true });
  }

  const parsed = parseJsonObject(stripCodeFences(content));
  if (parsed === undefined) {
    throw new AiRequestError("The AI gateway response was not valid JSON.", { code: "AI_RESPONSE_NOT_JSON", retryable: true });
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new AiRequestError("The AI gateway response did not match the expected schema.", { code: "AI_RESPONSE_SCHEMA_INVALID", retryable: true });
  }
  return result.data;
}

type CompletionPayload = {
  model?: unknown;
  usage?: { cost?: unknown; prompt_tokens?: unknown; completion_tokens?: unknown } | null;
  error?: { code?: unknown } | null;
  choices?: Array<{ error?: { code?: unknown } | null; message?: { content?: unknown } }>;
};

/** Sends the request and reads the whole reply inside one timeout: a reply that stalls halfway must end too. */
async function requestCompletion(body: string, timeoutMs: number): Promise<CompletionPayload | null> {
  const { OPENROUTER_API_KEY } = getAiEnv();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let status: number;
  let text: string;
  try {
    const response = await fetch(CHAT_COMPLETIONS_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${OPENROUTER_API_KEY}` },
      body,
      signal: controller.signal,
      cache: "no-store",
    });
    status = response.status;
    text = response.ok ? await response.text() : "";
    if (!response.ok) void response.body?.cancel().catch(() => {});
  } catch {
    throw new AiRequestError("The request could not reach the AI gateway.", {
      code: controller.signal.aborted ? "AI_REQUEST_TIMEOUT" : "AI_NETWORK_FAILURE",
      retryable: true,
    });
  } finally {
    clearTimeout(timeout);
  }
  if (status < 200 || status > 299) throw httpError(status);
  return (parseJsonObject(text) ?? null) as CompletionPayload | null;
}

function httpError(status: number): AiRequestError {
  return new AiRequestError(`The AI gateway returned HTTP ${status}.`, { code: `AI_GATEWAY_HTTP_${status}`, retryable: true });
}

function logCall(feature: string, result: string, startedAt: number, payload: CompletionPayload | null): void {
  const known = (value: unknown) => (typeof value === "number" || typeof value === "string" ? value : null);
  console.info(JSON.stringify({
    operation: "ai_call", feature, result, duration_ms: Date.now() - startedAt, model: known(payload?.model), cost: known(payload?.usage?.cost),
    input_tokens: known(payload?.usage?.prompt_tokens), output_tokens: known(payload?.usage?.completion_tokens),
  }));
}

/** Some models wrap their JSON in a ```json ... ``` markdown fence despite the prompt; unwrap it. */
function stripCodeFences(content: string): string {
  const fenced = content.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1] : content;
}

/** Parses the reply as JSON; failing that, the outermost {...} in it, for a model that adds a sentence around the object. undefined when neither parses. */
function parseJsonObject(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    const start = content.indexOf("{");
    const end = content.lastIndexOf("}");
    if (start === -1 || end <= start) return undefined;
    try {
      return JSON.parse(content.slice(start, end + 1));
    } catch {
      return undefined;
    }
  }
}
