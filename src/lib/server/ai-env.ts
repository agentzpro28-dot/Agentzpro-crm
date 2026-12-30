import "server-only";

import { z } from "zod";
import { AppError } from "@/lib/server/app-error";

// Separate from env.ts deliberately: the label-classification pipeline is
// entirely additive, and this keeps it from touching the existing env
// schemas at all. The key's spending limit, allowed models and redaction are
// a guardrail in the OpenRouter dashboard; the models themselves and their
// order are in label-ai-client.ts.
const aiEnvironmentSchema = z.object({
  OPENROUTER_API_KEY: z.string().trim().min(1),
});

export type AiEnvironment = z.infer<typeof aiEnvironmentSchema>;

let cachedAiEnvironment: AiEnvironment | undefined;

export function getAiEnv(): AiEnvironment {
  if (cachedAiEnvironment) {
    return cachedAiEnvironment;
  }

  const result = aiEnvironmentSchema.safeParse(process.env);
  if (!result.success) {
    throw new AppError("AI classification server configuration is incomplete.", {
      status: 503,
      code: "AI_CONFIGURATION_ERROR",
    });
  }

  cachedAiEnvironment = result.data;
  return cachedAiEnvironment;
}
