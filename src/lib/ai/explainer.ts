import type { MigrationFinding } from "../analysis.ts";
import { getServerConfig } from "../config.ts";
import type { ExecutionObservation } from "../execution/docker-runner.ts";

export type AiGuidanceStatus = "available" | "unconfigured" | "error";

export type AiGuidanceResult = {
  status: AiGuidanceStatus;
  source: "ai-guidance";
  model: string | null;
  summary: string;
  saferAlternativeSql: string | null;
  notes: string[];
  error: string | null;
};

export type AiExplanationInput = {
  sql: string;
  findings: MigrationFinding[];
  observation: ExecutionObservation | null;
};

export type AiDependencies = {
  fetchFn?: typeof fetch;
  apiKey?: string;
};

const DEFAULT_MODEL = "gpt-4o-mini";

/**
 * Builds a strict prompt grounded only in deterministic findings and
 * measured sandbox observations so the model never invents database facts.
 */
export function buildExplanationPrompt(input: AiExplanationInput): {
  system: string;
  user: string;
} {
  const system = [
    "You are a senior PostgreSQL database engineer assisting MigrationGuard.",
    "Explain detected migration risks clearly for a developer and suggest safer PostgreSQL alternatives when applicable.",
    "STRICT RULE: Only reference facts present in the provided SQL, static findings, and execution observation.",
    "Never fabricate execution times, table row counts, or production guarantees.",
    'Respond with valid JSON matching: {"summary": string, "saferAlternativeSql": string | null, "notes": string[]}.',
  ].join(" ");

  const findingsBlock =
    input.findings.length === 0
      ? "Static findings: None matched."
      : input.findings
          .map(
            (f) =>
              `- [${f.severity.toUpperCase()}] ${f.title} (line ${f.line}, ${f.category}): ${f.evidence} -> ${f.explanation}`
          )
          .join("\n");

  const observationBlock = !input.observation
    ? "Execution observation: Not executed in sandbox."
    : [
        `Status: ${input.observation.status}`,
        `Measured duration: ${input.observation.durationMs !== null ? `${input.observation.durationMs}ms` : "Not measured"}`,
        `Error: ${input.observation.error ?? "None"}`,
      ].join(" | ");

  const user = [
    "Submitted PostgreSQL migration:",
    "```sql",
    input.sql,
    "```",
    "",
    findingsBlock,
    "",
    observationBlock,
  ].join("\n");

  return { system, user };
}

/**
 * Generates optional AI guidance for a migration review.
 * Degrades gracefully when OPENAI_API_KEY is unset or the provider fails.
 */
export async function generateAiGuidance(
  input: AiExplanationInput,
  deps: AiDependencies = {}
): Promise<AiGuidanceResult> {
  const apiKey = deps.apiKey !== undefined ? deps.apiKey : getServerConfig().openAiApiKey;

  if (!apiKey) {
    return {
      status: "unconfigured",
      source: "ai-guidance",
      model: null,
      summary:
        "AI explanations are unavailable because OPENAI_API_KEY is not configured on the server. Deterministic static analysis and Docker sandbox testing remain fully functional.",
      saferAlternativeSql: null,
      notes: [],
      error: null,
    };
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const { system, user } = buildExplanationPrompt(input);

  try {
    const response = await fetchFn("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: DEFAULT_MODEL,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      return {
        status: "error",
        source: "ai-guidance",
        model: DEFAULT_MODEL,
        summary: "AI explanation request failed.",
        saferAlternativeSql: null,
        notes: [],
        error: `AI provider returned HTTP ${response.status}.`,
      };
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content;

    if (!content) {
      return {
        status: "error",
        source: "ai-guidance",
        model: DEFAULT_MODEL,
        summary: "AI provider returned an empty response.",
        saferAlternativeSql: null,
        notes: [],
        error: "Empty completion content.",
      };
    }

    const parsed = JSON.parse(content) as {
      summary?: unknown;
      saferAlternativeSql?: unknown;
      notes?: unknown;
    };

    const summary =
      typeof parsed.summary === "string" && parsed.summary.trim().length > 0
        ? parsed.summary.trim()
        : "No summary provided.";

    const saferAlternativeSql =
      typeof parsed.saferAlternativeSql === "string" &&
      parsed.saferAlternativeSql.trim().length > 0
        ? parsed.saferAlternativeSql.trim()
        : null;

    const notes = Array.isArray(parsed.notes)
      ? parsed.notes.filter((n): n is string => typeof n === "string" && n.trim().length > 0)
      : [];

    return {
      status: "available",
      source: "ai-guidance",
      model: DEFAULT_MODEL,
      summary,
      saferAlternativeSql,
      notes,
      error: null,
    };
  } catch (error) {
    const err = error as Error;
    return {
      status: "error",
      source: "ai-guidance",
      model: DEFAULT_MODEL,
      summary: "Could not generate AI explanation.",
      saferAlternativeSql: null,
      notes: [],
      error: err.message || "Unexpected error calling AI provider.",
    };
  }
}
