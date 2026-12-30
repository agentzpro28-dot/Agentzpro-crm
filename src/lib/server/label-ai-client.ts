import "server-only";

import { z } from "zod";
import { getAiEnv } from "@/lib/server/ai-env";
import type { LeadField } from "@/lib/server/lead-redaction";

const CHAT_COMPLETIONS_URL = "https://openrouter.ai/api/v1/chat/completions";
/** In order: OpenRouter tries the next one when the first is down, rate limited or refuses. */
const MODELS = ["google/gemini-3.6-flash", "openai/gpt-5.6-luna"] as const;
/** The companies that may run them. The privacy policy (Sections 5 and 6.4) names exactly these. */
const PROVIDERS = ["google-vertex", "google-ai-studio", "openai"] as const;
// Bounds the whole call, including OpenRouter's fallback and reading the reply.
const REQUEST_TIMEOUT_MS = 20_000;
// Room for the model's reasoning plus the short JSON reply. Always sent: without it OpenRouter reserves credit for the
// model's full output length and can refuse a small balance (402).
const MAX_OUTPUT_TOKENS = 4_000;

const LEAD_LABEL_VALUES = ["Hot", "Warm", "Cold"] as const;

// The label and confidence tolerate harmless formatting drift ("hot", " Warm ",
// "0.8" as a string) — otherwise a model that consistently answers that way
// would fail every retry of every lead. Anything outside the allowed values
// is still rejected.
const classificationResponseSchema = z.object({
  label: z.preprocess(
    (label) => (typeof label === "string" ? label.trim().charAt(0).toUpperCase() + label.trim().slice(1).toLowerCase() : label),
    z.enum(LEAD_LABEL_VALUES),
  ),
  confidence: z.preprocess(
    (confidence) => (typeof confidence === "string" && confidence.trim() ? Number(confidence) : confidence),
    z.number().min(0).max(1),
  ),
  // Cut rather than rejected: an over-long reason shouldn't fail an otherwise valid label.
  reason: z.string().transform((reason) => reason.slice(0, 200)),
});

export type LeadClassification = z.infer<typeof classificationResponseSchema>;

// The reply format the model is held to. The answer is still checked against classificationResponseSchema below:
// OpenRouter's guardrails look at what is sent, never at the reply.
const RESPONSE_FORMAT = {
  type: "json_schema",
  json_schema: {
    name: "lead_label",
    strict: true,
    schema: {
      type: "object",
      properties: {
        label: { type: "string", enum: LEAD_LABEL_VALUES },
        confidence: { type: "number", description: "Between 0 and 1" },
        reason: { type: "string", description: "Under 200 characters, mentioning the score" },
      },
      required: ["label", "confidence", "reason"],
      additionalProperties: false,
    },
  },
} as const;

export class AiClassificationError extends Error {
  public readonly code: string;
  public readonly retryable: boolean;

  public constructor(message: string, options: { code: string; retryable: boolean }) {
    super(message);
    this.name = "AiClassificationError";
    this.code = options.code;
    this.retryable = options.retryable;
  }
}

export type LeadClassificationInput = {
  /** Already redacted by redactLeadFieldsForAi — this client never sees raw PII. */
  redactedFields: LeadField[];
  adName: string | null;
  status: string;
};

const SYSTEM_PROMPT = [
  "You are a sales lead classifier for a CRM. Classify each lead's purchase intent from its form",
  'answers into exactly one of: Hot, Warm, Cold. Names, emails and phone numbers',
  "have already been removed and replaced with placeholders such as [NAME], [EMAIL], [PHONE] -",
  "ignore those placeholders, they carry no signal.",
  "Score the lead out of 100 using this reference guide. Form questions differ per ad, so match",
  "answers by meaning, not exact field name, and give partial marks for partial matches:",
  "(1) Buying timeline - within 1 month: 20 marks; later timelines get fewer.",
  "(2) Budget - near or above 1 Cr: 20 marks; lower budgets get fewer.",
  "(3) All documents ready: 20 marks.",
  "(4) All documents in the lead's own name: 20 marks.",
  "(5) No need to discuss with family: 10 marks.",
  "(6) Any other buying signal in the lead data (e.g. wants a site visit, clear location or",
  "property need): up to 10 marks.",
  "If a form did not ask about some of these factors, score only the factors it did ask and",
  "scale the total to 100. Label by the final score: 60 or above = Hot, 30 to 59 = Warm, below",
  "30 = Cold. Mention the score in the reason. Respond with strict JSON only, matching this",
  'shape: {"label": "Hot" | "Warm" | "Cold", "confidence": a number between 0',
  'and 1, "reason": a short reason under 200 characters}. Output only the raw JSON object:',
  "start with { and end with }. Do not use markdown, code fences or any text before or after it.",
  "Keep the reason under 200 characters.",
].join(" ");

/**
 * `attempt` is the lead's try number, from 1. OpenRouter switches models by itself when one fails, but not when it is
 * merely too slow for our timeout or answers with something unusable. So every second try starts with the other model.
 */
export async function classifyLead(input: LeadClassificationInput, attempt = 1): Promise<LeadClassification> {
  const payload = await requestCompletion(JSON.stringify({
    models: attempt % 2 === 0 ? [...MODELS].reverse() : MODELS,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: buildUserPrompt(input) },
    ],
    response_format: RESPONSE_FORMAT,
    reasoning: { effort: "low" },
    max_tokens: MAX_OUTPUT_TOKENS,
    provider: {
      only: PROVIDERS,
      // Never a company that may store the lead's answers or train on them.
      data_collection: "deny",
      // Only where the reply format above is enforced, instead of silently ignored.
      require_parameters: true,
    },
  }));

  // An error while the model was answering arrives inside a 200 reply.
  const choice = payload?.choices?.[0];
  const failure = payload?.error ?? choice?.error;
  if (failure) throw httpError(typeof failure.code === "number" ? failure.code : 502);

  const content = choice?.message?.content;
  if (typeof content !== "string") {
    throw new AiClassificationError("The AI gateway response did not include a message.", { code: "AI_RESPONSE_MALFORMED", retryable: true });
  }

  const parsed = parseJsonObject(stripCodeFences(content));
  if (parsed === undefined) {
    throw new AiClassificationError("The AI gateway response was not valid JSON.", { code: "AI_RESPONSE_NOT_JSON", retryable: true });
  }

  const result = classificationResponseSchema.safeParse(parsed);
  if (!result.success) {
    throw new AiClassificationError("The AI gateway response did not match the expected schema.", { code: "AI_RESPONSE_SCHEMA_INVALID", retryable: true });
  }

  return result.data;
}

type CompletionPayload = {
  error?: { code?: unknown } | null;
  choices?: Array<{ error?: { code?: unknown } | null; message?: { content?: unknown } }>;
};

/** Sends the request and reads the whole reply inside one timeout: a reply that stalls halfway must end too. */
async function requestCompletion(body: string): Promise<CompletionPayload | null> {
  const { OPENROUTER_API_KEY } = getAiEnv();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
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
    throw new AiClassificationError("The classification request could not reach the AI gateway.", {
      code: controller.signal.aborted ? "AI_REQUEST_TIMEOUT" : "AI_NETWORK_FAILURE",
      retryable: true,
    });
  } finally {
    clearTimeout(timeout);
  }
  if (status < 200 || status > 299) throw httpError(status);
  return (parseJsonObject(text) ?? null) as CompletionPayload | null;
}

function httpError(status: number): AiClassificationError {
  return new AiClassificationError(`The AI gateway returned HTTP ${status}.`, { code: `AI_GATEWAY_HTTP_${status}`, retryable: true });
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

function buildUserPrompt(input: LeadClassificationInput): string {
  return JSON.stringify({ ad_name: input.adName, current_status: input.status, answers: input.redactedFields });
}
