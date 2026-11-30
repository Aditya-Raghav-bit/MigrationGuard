import test from "node:test";
import assert from "node:assert/strict";
import { analyzeMigration } from "../src/lib/analysis.ts";
import {
  buildExplanationPrompt,
  generateAiGuidance,
} from "../src/lib/ai/explainer.ts";
import { POST as explainPost } from "../src/app/api/explain/route.ts";

test("buildExplanationPrompt includes static findings and execution status", () => {
  const sql = "DROP TABLE legacy_sessions;";
  const findings = analyzeMigration(sql);

  const promptWithoutExec = buildExplanationPrompt({
    sql,
    findings,
    observation: null,
  });

  assert.match(promptWithoutExec.system, /Never fabricate execution times/);
  assert.match(promptWithoutExec.user, /Table deletion/);
  assert.match(promptWithoutExec.user, /Not executed in sandbox/);

  const promptWithExec = buildExplanationPrompt({
    sql,
    findings,
    observation: {
      status: "passed",
      durationMs: 92,
      baselineApplied: true,
      error: null,
      notices: [],
      containerCleanedUp: true,
      environment: { image: "postgres:16-alpine", isolatedNetwork: true },
    },
  });

  assert.match(promptWithExec.user, /Measured duration: 92ms/);
});

test("generateAiGuidance returns unconfigured when API key is missing", async () => {
  let called = false;
  const result = await generateAiGuidance(
    { sql: "SELECT 1;", findings: [], observation: null },
    {
      apiKey: "",
      fetchFn: async () => {
        called = true;
        return new Response("{}");
      },
    }
  );

  assert.equal(called, false);
  assert.equal(result.status, "unconfigured");
  assert.equal(result.source, "ai-guidance");
  assert.equal(result.saferAlternativeSql, null);
});

test("generateAiGuidance parses structured JSON from AI provider", async () => {
  const sql = "CREATE INDEX idx_users_email ON users (email);";
  const findings = analyzeMigration(sql);

  const result = await generateAiGuidance(
    { sql, findings, observation: null },
    {
      apiKey: "test-key",
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: "Building an index without CONCURRENTLY locks writes.",
                    saferAlternativeSql:
                      "CREATE INDEX CONCURRENTLY idx_users_email ON users (email);",
                    notes: ["Run outside a transaction block when using CONCURRENTLY."],
                  }),
                },
              },
            ],
          }),
          { status: 200 }
        ),
    }
  );

  assert.equal(result.status, "available");
  assert.match(result.summary, /CONCURRENTLY/);
  assert.match(result.saferAlternativeSql ?? "", /CREATE INDEX CONCURRENTLY/);
  assert.equal(result.notes.length, 1);
});

test("generateAiGuidance handles provider HTTP errors and malformed JSON gracefully", async () => {
  const errorResult = await generateAiGuidance(
    { sql: "SELECT 1;", findings: [], observation: null },
    {
      apiKey: "test-key",
      fetchFn: async () => new Response("rate limited", { status: 429 }),
    }
  );

  assert.equal(errorResult.status, "error");
  assert.match(errorResult.error ?? "", /429/);

  const malformedResult = await generateAiGuidance(
    { sql: "SELECT 1;", findings: [], observation: null },
    {
      apiKey: "test-key",
      fetchFn: async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: "not-json" } }] }),
          { status: 200 }
        ),
    }
  );

  assert.equal(malformedResult.status, "error");
  assert.ok(malformedResult.error);
});

test("POST /api/explain validates payloads and returns guidance", async () => {
  const invalidRes = await explainPost(
    new Request("http://localhost/api/explain", {
      method: "POST",
      body: "not-json",
    })
  );
  assert.equal(invalidRes.status, 400);

  const oversizedRes = await explainPost(
    new Request("http://localhost/api/explain", {
      method: "POST",
      body: JSON.stringify({ sql: "A".repeat(102_401) }),
    })
  );
  assert.equal(oversizedRes.status, 413);

  const validRes = await explainPost(
    new Request("http://localhost/api/explain", {
      method: "POST",
      body: JSON.stringify({
        sql: "DROP TABLE legacy_sessions;",
        findings: [],
        observation: null,
      }),
    })
  );
  assert.equal(validRes.status, 200);
  const data = (await validRes.json()) as { guidance: { source: string; status: string } };
  assert.equal(data.guidance.source, "ai-guidance");
  assert.ok(["available", "unconfigured", "error"].includes(data.guidance.status));
});
