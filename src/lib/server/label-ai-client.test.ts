// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiClassificationError, classifyLead } from "@/lib/server/label-ai-client";

vi.mock("@/lib/server/ai-env", () => ({
  getAiEnv: () => ({ OPENROUTER_API_KEY: "test-key" }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function respondWithContent(content: string, status = 200): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });
}

const input = { redactedFields: [{ name: "budget", values: ["50 lakh"] }], adName: "Spring Sale", status: "New Lead" };

describe("classifyLead", () => {
  it("asks OpenRouter for Gemini with OpenAI as the backup, only at companies that do not keep the data", async () => {
    fetchMock.mockResolvedValue(respondWithContent(JSON.stringify({ label: "Hot", confidence: 0.87, reason: "Ready to buy" })));
    const result = await classifyLead(input);
    expect(result).toEqual({ label: "Hot", confidence: 0.87, reason: "Ready to buy" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer test-key");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      models: ["google/gemini-3.6-flash", "openai/gpt-5.6-luna"],
      reasoning: { effort: "low" },
      max_tokens: 4_000,
      provider: { only: ["google-vertex", "google-ai-studio", "openai"], data_collection: "deny", require_parameters: true },
      response_format: { type: "json_schema", json_schema: { strict: true, schema: { properties: { label: { enum: ["Hot", "Warm", "Cold"] } }, additionalProperties: false } } },
    });
    // Google Vertex and OpenAI do not take a temperature: with require_parameters it would rule them out.
    expect(Object.keys(body).sort()).toEqual(["max_tokens", "messages", "models", "provider", "reasoning", "response_format"]);
  });

  it("starts with the other model on every second try", async () => {
    fetchMock.mockImplementation(async () => respondWithContent(JSON.stringify({ label: "Hot", confidence: 0.9, reason: "x" })));
    for (const attempt of [1, 2, 3, 4]) await classifyLead(input, attempt);
    const first = fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string).models[0]);
    expect(first).toEqual(["google/gemini-3.6-flash", "openai/gpt-5.6-luna", "google/gemini-3.6-flash", "openai/gpt-5.6-luna"]);
  });

  it.each([
    ["at the top", { error: { code: 429, message: "slow down" } }, "AI_GATEWAY_HTTP_429"],
    ["on the answer, next to half a reply", { choices: [{ error: { code: 503 }, message: { content: '{"label":"Hot"' } }] }, "AI_GATEWAY_HTTP_503"],
    ["without a number", { error: { code: "server_error" } }, "AI_GATEWAY_HTTP_502"],
  ])("reads an error inside a 200 reply: %s", async (_case, reply, code) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(reply), { status: 200 }));
    await expect(classifyLead(input)).rejects.toMatchObject({ retryable: true, code });
  });

  it("gives up after 20 seconds, also when the reply starts and then stalls", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(async (_url: string, init: RequestInit) => new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("{"));
          init.signal!.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")));
        },
      }), { status: 200 }));
      const outcome = expect(classifyLead(input)).rejects.toMatchObject({ retryable: true, code: "AI_REQUEST_TIMEOUT" });
      await vi.advanceTimersByTimeAsync(20_000);
      await outcome;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats a reply without an answer as malformed", async () => {
    fetchMock.mockResolvedValue(new Response("<html>", { status: 200 }));
    await expect(classifyLead(input)).rejects.toMatchObject({ retryable: true, code: "AI_RESPONSE_MALFORMED" });
  });

  it("never includes redacted lead data verbatim in a way that loses fields", async () => {
    fetchMock.mockResolvedValue(respondWithContent(JSON.stringify({ label: "Warm", confidence: 0.5, reason: "Some interest" })));
    await classifyLead(input);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { messages: Array<{ content: string }> };
    expect(body.messages[1].content).toContain("50 lakh");
    expect(body.messages[1].content).toContain("Spring Sale");
  });

  it("throws a retryable error on a non-2xx response", async () => {
    fetchMock.mockResolvedValue(new Response("error", { status: 503 }));
    await expect(classifyLead(input)).rejects.toMatchObject({ retryable: true, code: "AI_GATEWAY_HTTP_503" });
  });

  it("throws a retryable error when the response body is not valid JSON", async () => {
    fetchMock.mockResolvedValue(respondWithContent("not json"));
    await expect(classifyLead(input)).rejects.toMatchObject({ retryable: true, code: "AI_RESPONSE_NOT_JSON" });
  });

  it.each([
    ["a lowercase label", { label: "hot", confidence: 0.8, reason: "x" }, { label: "Hot", confidence: 0.8 }],
    ["an upper-case, padded label", { label: " WARM ", confidence: 0.5, reason: "x" }, { label: "Warm", confidence: 0.5 }],
    ["a confidence sent as a string", { label: "Cold", confidence: "0.7", reason: "x" }, { label: "Cold", confidence: 0.7 }],
  ])("accepts %s", async (_case, reply, expected) => {
    fetchMock.mockResolvedValue(respondWithContent(JSON.stringify(reply)));
    await expect(classifyLead(input)).resolves.toMatchObject(expected);
  });

  it("extracts the JSON object when the model adds text around it", async () => {
    fetchMock.mockResolvedValue(respondWithContent('Here is the result: {"label": "Hot", "confidence": 0.9, "reason": "Ready"} Hope this helps.'));
    await expect(classifyLead(input)).resolves.toEqual({ label: "Hot", confidence: 0.9, reason: "Ready" });
  });

  it.each([
    ["a non-numeric confidence string", { label: "Hot", confidence: "high", reason: "x" }],
    ["an empty confidence string", { label: "Hot", confidence: "", reason: "x" }],
    ["a label outside Hot/Warm/Cold", { label: "Not Interested", confidence: 0.9, reason: "x" }],
  ])("still rejects %s", async (_case, reply) => {
    fetchMock.mockResolvedValue(respondWithContent(JSON.stringify(reply)));
    await expect(classifyLead(input)).rejects.toMatchObject({ retryable: true, code: "AI_RESPONSE_SCHEMA_INVALID" });
  });

  it("throws a retryable error when the JSON does not match the expected schema (belt-and-suspenders against a guardrail misconfiguration)", async () => {
    fetchMock.mockImplementation(() => respondWithContent(JSON.stringify({ label: "Very Hot", confidence: 2, reason: "x" })));
    const error = await classifyLead(input).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiClassificationError);
    expect(error).toMatchObject({ retryable: true, code: "AI_RESPONSE_SCHEMA_INVALID" });
  });

  it("throws a retryable error when the network call itself fails", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    await expect(classifyLead(input)).rejects.toMatchObject({ retryable: true, code: "AI_NETWORK_FAILURE" });
  });
});
