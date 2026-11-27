import { execFile as execFileCallback, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { getServerConfig } from "../config.ts";
import { BASELINE_SCHEMA_SQL } from "./baseline.ts";

const execFile = promisify(execFileCallback);

export type ExecutionStatus =
  | "passed"
  | "failed"
  | "timeout"
  | "docker-unavailable"
  | "invalid-input";

export type ExecutionObservation = {
  status: ExecutionStatus;
  durationMs: number | null;
  baselineApplied: boolean;
  error: string | null;
  notices: string[];
  containerCleanedUp: boolean;
  environment: {
    image: string;
    isolatedNetwork: boolean;
  };
};

export type CommandResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
};

export type DockerRunnerDependencies = {
  runCommand: (
    command: string,
    args: string[],
    options?: { input?: string; timeoutMs?: number }
  ) => Promise<CommandResult>;
};

async function defaultRunCommand(
  command: string,
  args: string[],
  options?: { input?: string; timeoutMs?: number }
): Promise<CommandResult> {
  if (options?.input !== undefined) {
    return new Promise((resolve) => {
      const child = spawn(command, args, {
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      let timedOut = false;

      const timer = options.timeoutMs
        ? setTimeout(() => {
            timedOut = true;
            child.kill("SIGKILL");
          }, options.timeoutMs)
        : null;

      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });

      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });

      child.on("error", (err) => {
        if (timer) clearTimeout(timer);
        resolve({
          exitCode: 1,
          stdout,
          stderr: err.message,
          timedOut,
        });
      });

      child.on("close", (code) => {
        if (timer) clearTimeout(timer);
        resolve({
          exitCode: code ?? 1,
          stdout,
          stderr,
          timedOut,
        });
      });

      child.stdin.write(options.input);
      child.stdin.end();
    });
  }

  try {
    const result = await execFile(command, args, {
      timeout: options?.timeoutMs ?? 5_000,
      windowsHide: true,
    });
    return {
      exitCode: 0,
      stdout: result.stdout,
      stderr: result.stderr,
    };
  } catch (error) {
    const err = error as { code?: number | string; stdout?: string; stderr?: string; message?: string; killed?: boolean };
    return {
      exitCode: typeof err.code === "number" ? err.code : 1,
      stdout: err.stdout ?? "",
      stderr: err.stderr || err.message || "Command failed",
      timedOut: Boolean(err.killed),
    };
  }
}

const defaultDeps: DockerRunnerDependencies = {
  runCommand: defaultRunCommand,
};

export type DockerAvailability = {
  available: boolean;
  message: string;
};

/**
 * Checks whether the Docker CLI and daemon are reachable on the host machine.
 */
export async function checkDockerAvailability(
  deps: DockerRunnerDependencies = defaultDeps
): Promise<DockerAvailability> {
  const result = await deps.runCommand("docker", ["info", "--format", "{{.ServerVersion}}"], {
    timeoutMs: 3_000,
  });

  if (result.exitCode === 0 && result.stdout.trim().length > 0) {
    return {
      available: true,
      message: `Docker daemon ready (v${result.stdout.trim()}).`,
    };
  }

  return {
    available: false,
    message: result.stderr.trim() || "Docker CLI or daemon is unavailable.",
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForPostgresReady(
  containerName: string,
  deps: DockerRunnerDependencies
): Promise<boolean> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const readyCheck = await deps.runCommand(
      "docker",
      ["exec", containerName, "pg_isready", "-U", "testuser", "-d", "migration_test"],
      { timeoutMs: 2_000 }
    );

    if (readyCheck.exitCode === 0) {
      return true;
    }

    await sleep(500);
  }

  return false;
}

/**
 * Executes a SQL migration inside an isolated, disposable PostgreSQL Docker container.
 * Uses argument arrays (never shell interpolation) and always cleans up the container.
 */
export async function runMigrationInSandbox(
  sql: string,
  deps: DockerRunnerDependencies = defaultDeps
): Promise<ExecutionObservation> {
  const config = getServerConfig();
  const environment = {
    image: config.postgresTestImage,
    isolatedNetwork: true,
  };

  if (sql.trim().length === 0) {
    return {
      status: "invalid-input",
      durationMs: null,
      baselineApplied: false,
      error: "Migration SQL cannot be empty.",
      notices: [],
      containerCleanedUp: true,
      environment,
    };
  }

  const byteLength = new TextEncoder().encode(sql).length;
  if (byteLength > config.maxMigrationSizeBytes) {
    return {
      status: "invalid-input",
      durationMs: null,
      baselineApplied: false,
      error: `Migration SQL exceeds maximum size of ${config.maxMigrationSizeBytes} bytes.`,
      notices: [],
      containerCleanedUp: true,
      environment,
    };
  }

  const dockerStatus = await checkDockerAvailability(deps);
  if (!dockerStatus.available) {
    return {
      status: "docker-unavailable",
      durationMs: null,
      baselineApplied: false,
      error: dockerStatus.message,
      notices: [],
      containerCleanedUp: true,
      environment,
    };
  }

  const containerName = `migrationguard-test-${randomUUID().slice(0, 12)}`;
  let containerCreated = false;
  let baselineApplied = false;
  let containerCleanedUp = true;

  try {
    const startResult = await deps.runCommand(
      "docker",
      [
        "run",
        "-d",
        "--name",
        containerName,
        "--network",
        "none",
        "--memory",
        "256m",
        "--cpus",
        "1",
        "-e",
        "POSTGRES_USER=testuser",
        "-e",
        "POSTGRES_PASSWORD=testpass",
        "-e",
        "POSTGRES_DB=migration_test",
        config.postgresTestImage,
      ],
      { timeoutMs: 15_000 }
    );

    if (startResult.exitCode !== 0) {
      return {
        status: "failed",
        durationMs: null,
        baselineApplied: false,
        error: `Failed to start disposable PostgreSQL container: ${startResult.stderr.trim()}`,
        notices: [],
        containerCleanedUp: true,
        environment,
      };
    }

    containerCreated = true;

    const isReady = await waitForPostgresReady(containerName, deps);
    if (!isReady) {
      return {
        status: "timeout",
        durationMs: null,
        baselineApplied: false,
        error: "Disposable PostgreSQL container did not become ready in time.",
        notices: [],
        containerCleanedUp: true,
        environment,
      };
    }

    const baselineResult = await deps.runCommand(
      "docker",
      [
        "exec",
        "-i",
        containerName,
        "psql",
        "-U",
        "testuser",
        "-d",
        "migration_test",
        "-v",
        "ON_ERROR_STOP=1",
      ],
      {
        input: BASELINE_SCHEMA_SQL,
        timeoutMs: 10_000,
      }
    );

    if (baselineResult.exitCode !== 0) {
      return {
        status: "failed",
        durationMs: null,
        baselineApplied: false,
        error: `Failed to initialize baseline schema: ${baselineResult.stderr.trim()}`,
        notices: [],
        containerCleanedUp: true,
        environment,
      };
    }

    baselineApplied = true;

    const startedAt = Date.now();
    const migrationResult = await deps.runCommand(
      "docker",
      [
        "exec",
        "-i",
        containerName,
        "psql",
        "-U",
        "testuser",
        "-d",
        "migration_test",
        "-v",
        "ON_ERROR_STOP=1",
      ],
      {
        input: sql,
        timeoutMs: config.migrationTimeoutMs,
      }
    );
    const durationMs = Date.now() - startedAt;

    const notices = migrationResult.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (migrationResult.timedOut) {
      return {
        status: "timeout",
        durationMs,
        baselineApplied,
        error: `Migration exceeded execution timeout of ${config.migrationTimeoutMs}ms.`,
        notices,
        containerCleanedUp: true,
        environment,
      };
    }

    if (migrationResult.exitCode !== 0) {
      return {
        status: "failed",
        durationMs,
        baselineApplied,
        error: migrationResult.stderr.trim() || "Migration failed with a non-zero exit code.",
        notices,
        containerCleanedUp: true,
        environment,
      };
    }

    return {
      status: "passed",
      durationMs,
      baselineApplied,
      error: null,
      notices,
      containerCleanedUp: true,
      environment,
    };
  } finally {
    if (containerCreated) {
      const cleanupResult = await deps.runCommand(
        "docker",
        ["rm", "-f", containerName],
        { timeoutMs: 5_000 }
      );
      containerCleanedUp = cleanupResult.exitCode === 0;
    }
  }
}
