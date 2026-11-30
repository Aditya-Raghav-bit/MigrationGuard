import test from "node:test";
import assert from "node:assert/strict";
import { analyzeMigration } from "../src/lib/analysis.ts";
import { isLikelyProductionUrl } from "../src/lib/config.ts";
import {
  runMigrationInSandbox,
  type DockerRunnerDependencies,
} from "../src/lib/execution/docker-runner.ts";
import { POST as analyzePost } from "../src/app/api/analyze/route.ts";
import { POST as executePost } from "../src/app/api/execute/route.ts";

test("runMigrationInSandbox never passes submitted SQL inside CLI argument arrays", async () => {
  const capturedCalls: Array<{ command: string; args: string[]; input?: string }> = [];

  const deps: DockerRunnerDependencies = {
    runCommand: async (command, args, options) => {
      capturedCalls.push({ command, args, input: options?.input });
      if (args[0] === "info") {
        return { exitCode: 0, stdout: "27.3.1", stderr: "" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    },
  };

  const maliciousLookingSql =
    "SELECT '$(whoami)' AS a, `id`; -- ; rm -rf / && echo pwned";

  const observation = await runMigrationInSandbox(maliciousLookingSql, deps);
  assert.equal(observation.status, "passed");

  for (const call of capturedCalls) {
    for (const arg of call.args) {
      assert.equal(
        arg.includes("whoami"),
        false,
        "User SQL must never appear in CLI arguments"
      );
      assert.equal(
        arg.includes("rm -rf"),
        false,
        "User SQL must never appear in CLI arguments"
      );
    }
  }

  const execMigrationCall = capturedCalls.find(
    (c) => c.args[0] === "exec" && c.input === maliciousLookingSql
  );
  assert.ok(execMigrationCall, "SQL must be passed strictly via stdin");
});

test("analyzeMigration handles comment-only and large valid SQL within 100 KB limit", async () => {
  const commentOnly = "-- Just a comment\n/* Another comment */";
  assert.deepEqual(analyzeMigration(commentOnly), []);

  // Build a valid SQL payload under 102,400 bytes
  const statement = "SELECT 1;\n";
  const largeValidSql = statement.repeat(5_000); // 50,000 bytes
  assert.ok(new TextEncoder().encode(largeValidSql).length < 102_400);

  const res = await analyzePost(
    new Request("http://localhost/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sql: largeValidSql }),
    })
  );
  assert.equal(res.status, 200);
});

test("POST /api/execute rejects empty/whitespace SQL with 400", async () => {
  const res = await executePost(
    new Request("http://localhost/api/execute", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sql: "   \n\t  " }),
    })
  );
  assert.equal(res.status, 400);
});

test("isLikelyProductionUrl handles invalid URLs and IPv6 loopback safely", () => {
  assert.equal(isLikelyProductionUrl("postgresql://user:pass@[::1]:5432/db"), false);
  assert.equal(isLikelyProductionUrl("not-a-valid-url"), false);
  assert.equal(isLikelyProductionUrl("postgresql://user:pass@prod-db.internal.company.com:5432/app"), true);
});
