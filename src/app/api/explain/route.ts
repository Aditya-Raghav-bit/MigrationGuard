import type { MigrationFinding } from "../../../lib/analysis.ts";
import { generateAiGuidance } from "../../../lib/ai/explainer.ts";
import { getServerConfig } from "../../../lib/config.ts";
import type { ExecutionObservation } from "../../../lib/execution/docker-runner.ts";

export async function POST(request: Request) {
  try {
    const config = getServerConfig();

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json(
        { error: "Invalid JSON body. Expected { sql, findings, observation? }." },
        { status: 400 }
      );
    }

    if (
      !body ||
      typeof body !== "object" ||
      !("sql" in body) ||
      typeof (body as { sql: unknown }).sql !== "string"
    ) {
      return Response.json(
        { error: "Missing or invalid 'sql' field. Expected a string." },
        { status: 400 }
      );
    }

    const payload = body as {
      sql: string;
      findings?: unknown;
      observation?: unknown;
    };

    const byteLength = new TextEncoder().encode(payload.sql).length;
    if (byteLength > config.maxMigrationSizeBytes) {
      return Response.json(
        {
          error: `Migration SQL exceeds maximum allowed size of ${config.maxMigrationSizeBytes} bytes (${byteLength} bytes received).`,
        },
        { status: 413 }
      );
    }

    const findings = Array.isArray(payload.findings)
      ? (payload.findings as MigrationFinding[])
      : [];
    const observation =
      payload.observation && typeof payload.observation === "object"
        ? (payload.observation as ExecutionObservation)
        : null;

    const guidance = await generateAiGuidance({
      sql: payload.sql,
      findings,
      observation,
    });

    return Response.json({
      guidance,
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("AI explanation endpoint error:", error);
    return Response.json(
      { error: "Internal server error occurred while generating AI guidance." },
      { status: 500 }
    );
  }
}
