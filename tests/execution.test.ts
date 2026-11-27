import test from "node:test";
import assert from "node:assert/strict";
import { BASELINE_SCHEMA_SQL } from "../src/lib/execution/baseline.ts";
import {
  checkDockerAvailability,
  runMigrationInSandbox,
  type CommandResult,
  type DockerRunnerDependencies,
} from "../src/lib/execution/docker-runner.ts";
import { POST as executePost } from "../src/app/api/execute/route.ts";

function createMockDeps(
  handler: (
    command: string,
    args: string[],
    options?: { input?: string; timeoutMs?: number }
  ) => CommandResult
): { deps: DockerRunnerDependencies; calls: Array<{ command: string; args: string[]; input?: string }> } {
  const calls: Array<{ command: string; args: string[]; input?: string }> = [];
  return {
    calls,
    deps: {
      runCommand: async (command, args, options) => {
        calls.push({ command, args, input: options?.input });
        return handler(command, args, options);
      },
    },
  };
}

test("BASELINE_SCHEMA_SQL defines expected sample tables", () => {
  assert.match(BASELINE_SCHEMA_SQL, /CREATE TABLE users/);
  assert.match(BASELINE_SCHEMA_SQL, /CREATE TABLE customers/);
  assert.match(BASELINE_SCHEMA_SQL, /CREATE TABLE orders/);
});

test("checkDockerAvailability reports available when docker info succeeds", async () => {
  const { deps } = createMockDeps(() => ({
    exitCode: 0,
    stdout: "27.3.1\n",
    stderr: "",
  }));

  const status = await checkDockerAvailability(deps);
  assert.equal(status.available, true);
  assert.match(status.message, /27\.3\.1/);
});

test("runMigrationInSandbox rejects empty and oversized SQL without invoking docker", async () => {
  const { deps, calls } = createMockDeps(() => ({
    exitCode: 0,
    stdout: "",
    stderr: "",
  }));

  const emptyResult = await runMigrationInSandbox("   \n ", deps);
  assert.equal(emptyResult.status, "invalid-input");
  assert.equal(calls.length, 0);

  const oversizedResult = await runMigrationInSandbox("A".repeat(102_401), deps);
  assert.equal(oversizedResult.status, "invalid-input");
  assert.equal(calls.length, 0);
});

test("runMigrationInSandbox reports docker-unavailable cleanly when daemon is missing", async () => {
  const { deps } = createMockDeps(() => ({
    exitCode: 1,
    stdout: "",
    stderr: "docker: command not found",
  }));

  const observation = await runMigrationInSandbox("ALTER TABLE customers ADD COLUMN nick TEXT;", deps);
  assert.equal(observation.status, "docker-unavailable");
  assert.equal(observation.durationMs, null);
  assert.equal(observation.baselineApplied, false);
  assert.match(observation.error ?? "", /command not found/);
});

test("runMigrationInSandbox runs baseline + migration with network isolation and cleans up", async () => {
  const { deps, calls } = createMockDeps((_cmd, args) => {
    if (args[0] === "info") {
      return { exitCode: 0, stdout: "27.3.1", stderr: "" };
    }
    if (args[0] === "run") {
      return { exitCode: 0, stdout: "container-id", stderr: "" };
    }
    return { exitCode: 0, stdout: "ALTER TABLE\n", stderr: "" };
  });

  const sql = "ALTER TABLE customers ADD COLUMN nick TEXT;";
  const observation = await runMigrationInSandbox(sql, deps);

  assert.equal(observation.status, "passed");
  assert.equal(observation.baselineApplied, true);
  assert.equal(observation.error, null);
  assert.equal(observation.containerCleanedUp, true);
  assert.equal(observation.environment.isolatedNetwork, true);
  assert.equal(typeof observation.durationMs, "number");

  const runCall = calls.find((c) => c.args[0] === "run");
  assert.ok(runCall);
  assert.ok(runCall.args.includes("--network"));
  assert.ok(runCall.args.includes("none"));

  const rmCall = calls.find((c) => c.args[0] === "rm");
  assert.ok(rmCall, "Container cleanup rm -f must always be called");
});

test("runMigrationInSandbox captures SQL execution failure and still cleans up container", async () => {
  const { deps, calls } = createMockDeps((_cmd, args, options) => {
    if (args[0] === "info") {
      return { exitCode: 0, stdout: "27.3.1", stderr: "" };
    }
    if (args[0] === "exec" && options?.input && !options.input.includes("CREATE TABLE users")) {
      return {
        exitCode: 3,
        stdout: "",
        stderr: "ERROR: column \"missing_col\" does not exist",
      };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  });

  const observation = await runMigrationInSandbox("ALTER TABLE users DROP COLUMN missing_col;", deps);

  assert.equal(observation.status, "failed");
  assert.equal(observation.baselineApplied, true);
  assert.match(observation.error ?? "", /missing_col/);
  assert.equal(observation.containerCleanedUp, true);
  assert.ok(calls.some((c) => c.args[0] === "rm"));
});

test("runMigrationInSandbox handles timeout and still cleans up container", async () => {
  const { deps, calls } = createMockDeps((_cmd, args, options) => {
    if (args[0] === "info") {
      return { exitCode: 0, stdout: "27.3.1", stderr: "" };
    }
    if (args[0] === "exec" && options?.input && !options.input.includes("CREATE TABLE users")) {
      return { exitCode: 137, stdout: "", stderr: "", timedOut: true };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  });

  const observation = await runMigrationInSandbox("SELECT pg_sleep(60);", deps);

  assert.equal(observation.status, "timeout");
  assert.match(observation.error ?? "", /timeout/i);
  assert.equal(observation.containerCleanedUp, true);
  assert.ok(calls.some((c) => c.args[0] === "rm"));
});

test("POST /api/execute validates JSON, missing sql, and oversized payloads", async () => {
  const resInvalid = await executePost(
    new Request("http://localhost/api/execute", {
      method: "POST",
      body: "not-json",
    })
  );
  assert.equal(resInvalid.status, 400);

  const resMissing = await executePost(
    new Request("http://localhost/api/execute", {
      method: "POST",
      body: JSON.stringify({}),
    })
  );
  assert.equal(resMissing.status, 400);

  const resOversized = await executePost(
    new Request("http://localhost/api/execute", {
      method: "POST",
      body: JSON.stringify({ sql: "A".repeat(102_401) }),
    })
  );
  assert.equal(resOversized.status, 413);
});
