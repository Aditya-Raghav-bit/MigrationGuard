import { checkDatabaseHealth } from "../../../lib/db.ts";
import { checkDockerAvailability } from "../../../lib/execution/docker-runner.ts";

export async function GET() {
  const [dbHealth, dockerHealth] = await Promise.all([
    checkDatabaseHealth(),
    checkDockerAvailability(),
  ]);

  return Response.json({
    status: "ok",
    service: "MigrationGuard",
    version: "0.1.0",
    timestamp: new Date().toISOString(),
    database: dbHealth,
    docker: dockerHealth,
  });
}
