import { getServerConfig } from "../../../lib/config.ts";
import { runMigrationInSandbox } from "../../../lib/execution/docker-runner.ts";

export async function POST(request: Request) {
  try {
    const config = getServerConfig();

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json(
        { error: "Invalid JSON body. Please provide a JSON object with a 'sql' string." },
        { status: 400 }
      );
    }

    if (!body || typeof body !== "object" || !("sql" in body) || typeof (body as { sql: unknown }).sql !== "string") {
      return Response.json(
        { error: "Missing or invalid 'sql' field. Expected a string." },
        { status: 400 }
      );
    }

    const { sql } = body as { sql: string };
    const byteLength = new TextEncoder().encode(sql).length;
    if (byteLength > config.maxMigrationSizeBytes) {
      return Response.json(
        {
          error: `Migration SQL exceeds maximum allowed size of ${config.maxMigrationSizeBytes} bytes (${byteLength} bytes received).`,
        },
        { status: 413 }
      );
    }

    const observation = await runMigrationInSandbox(sql);

    if (observation.status === "invalid-input") {
      return Response.json({ error: observation.error, observation }, { status: 400 });
    }

    if (observation.status === "docker-unavailable") {
      return Response.json({ error: observation.error, observation }, { status: 503 });
    }

    return Response.json({
      observation,
      executedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Execution endpoint error:", error);
    return Response.json(
      { error: "Internal server error occurred during isolated migration testing." },
      { status: 500 }
    );
  }
}
