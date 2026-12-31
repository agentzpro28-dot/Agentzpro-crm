// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyLead } from "@/lib/server/label-ai-client";
import { AiRequestError } from "@/lib/server/openrouter-client";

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
    fetchMock.mockResolvedValue(respondWithContent(JSON.stringify({ score: 82, confidence: 0.87, reasons: ["Ready to buy"] })));
    const result = await classifyLead(input);
    expect(result).toEqual({ label: "Hot", score: 82, confidence: 0.87, reasons: ["Ready to buy"] });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer test-key");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      models: ["google/gemini-3.6-flash", "openai/gpt-5.6-luna"],
      reasoning: { effort: "low" },
      max_tokens: 4_000,
      provider: { only: ["google-vertex", "google-ai-studio", "openai"], data_collection: "deny", require_parameters: true },
      response_format: { type: "json_schema", json_schema: { strict: true, schema: { required: ["label", "confidence", "reason", "score", "reasons"], additionalProperties: false } } },
    });
    // Google Vertex and OpenAI do not take a temperature: with require_parameters it would rule them out.
    expect(Object.keys(body).sort()).toEqual(["max_tokens", "messages", "models", "provider", "reasoning", "response_format"]);
  });

  it("starts with the other model on every second try", async () => {
    fetchMock.mockImplementation(async () => respondWithContent(JSON.stringify({ score: 80, confidence: 0.9, reasons: ["x"] })));
    for (const attempt of [1, 2, 3, 4]) await classifyLead(input, attempt);
    const first = fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string).models[0]);
    expect(first).toEqual(["google/gemini-3.6-flash", "openai/gpt-5.6-luna", "google/gemini-3.6-flash", "openai/gpt-5.6-luna"]);
  });

  it.each([
    ["at the top", { error: { code: 429, message: "slow down" } }, "AI_GATEWAY_HTTP_429"],
    ["on the answer, next to half a reply", { choices: [{ error: { code: 503 }, message: { content: '{"score":80' } }] }, "AI_GATEWAY_HTTP_503"],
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
    fetchMock.mockResolvedValue(respondWithContent(JSON.stringify({ score: 45, confidence: 0.5, reasons: ["Some interest"] })));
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

  it.each([[100, "Hot"], [60, "Hot"], [59.6, "Hot"], [59, "Warm"], [30, "Warm"], [29, "Cold"], [0, "Cold"]])("works out the label from the score: %s is %s", async (score, label) => {
    fetchMock.mockResolvedValue(respondWithContent(JSON.stringify({ score, confidence: 0.8, reasons: ["x"], label: "Not Interested" })));
    await expect(classifyLead(input)).resolves.toMatchObject({ label, score: Math.round(score) });
  });

  it("accepts numbers sent as strings, and cuts reasons that are too many or too long", async () => {
    fetchMock.mockResolvedValue(respondWithContent(JSON.stringify({ score: "72", confidence: "0.7", reasons: [" a ", "", "b".repeat(300), "c", "d", "e"] })));
    await expect(classifyLead(input)).resolves.toEqual({ label: "Hot", score: 72, confidence: 0.7, reasons: ["a", "b".repeat(100), "c", "d"] });
  });

  it("extracts the JSON object when the model adds text around it", async () => {
    fetchMock.mockResolvedValue(respondWithContent('Here is the result: {"score": 90, "confidence": 0.9, "reasons": ["Ready"]} Hope this helps.'));
    await expect(classifyLead(input)).resolves.toEqual({ label: "Hot", score: 90, confidence: 0.9, reasons: ["Ready"] });
  });

  it.each([
    ["a score that is not a number", { score: "high", confidence: 0.9, reasons: ["x"] }],
    ["an empty score", { score: "", confidence: 0.9, reasons: ["x"] }],
    ["a score above 100", { score: 101, confidence: 0.9, reasons: ["x"] }],
    ["the old reply with only a label", { label: "Hot", confidence: 0.9, reason: "x" }],
  ])("still rejects %s", async (_case, reply) => {
    fetchMock.mockResolvedValue(respondWithContent(JSON.stringify(reply)));
    await expect(classifyLead(input)).rejects.toMatchObject({ retryable: true, code: "AI_RESPONSE_SCHEMA_INVALID" });
  });

  it("logs each call with its result, cost and time, never the lead's answers or the reply", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ model: "google/gemini-3.6-flash", usage: { cost: 0.0004, prompt_tokens: 500, completion_tokens: 60 }, choices: [{ message: { content: JSON.stringify({ score: 80, confidence: 1, reasons: ["Secret reason"] }) } }] })));
    await classifyLead(input);
    fetchMock.mockResolvedValueOnce(new Response("", { status: 402 }));
    await classifyLead(input).catch(() => {});
    const lines = log.mock.calls.map(([line]) => JSON.parse(String(line)));
    expect(lines[0]).toMatchObject({ operation: "ai_call", feature: "lead_label", result: "ok", model: "google/gemini-3.6-flash", cost: 0.0004, input_tokens: 500, output_tokens: 60, duration_ms: expect.any(Number) });
    expect(lines[1]).toMatchObject({ result: "AI_GATEWAY_HTTP_402", cost: null });
    expect(JSON.stringify(lines)).not.toMatch(/50 lakh|Spring Sale|Secret reason/);
    log.mockRestore();
  });

  it("throws a retryable error when the JSON does not match the expected schema (belt-and-suspenders against a guardrail misconfiguration)", async () => {
    fetchMock.mockImplementation(() => respondWithContent(JSON.stringify({ score: 80, confidence: 2, reasons: ["x"] })));
    const error = await classifyLead(input).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiRequestError);
    expect(error).toMatchObject({ retryable: true, code: "AI_RESPONSE_SCHEMA_INVALID" });
  });

  it("throws a retryable error when the network call itself fails", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    await expect(classifyLead(input)).rejects.toMatchObject({ retryable: true, code: "AI_NETWORK_FAILURE" });
  });
});
