import test from "node:test";
import assert from "node:assert/strict";
import { analyzeMigration } from "../src/lib/analysis.ts";
import {
  buildSafetyReport,
  formatReportAsMarkdown,
} from "../src/lib/reports/report-builder.ts";

test("buildSafetyReport marks static-pass when no findings and no execution", () => {
  const sql = "ALTER TABLE customers ADD COLUMN nick TEXT;";
  const findings = analyzeMigration(sql);

  const report = buildSafetyReport({
    sql,
    findings,
    observation: null,
  });

  assert.equal(report.overallVerdict, "static-pass");
  assert.equal(report.staticAnalysis.source, "inferred-static-rules");
  assert.equal(report.execution.source, "not-executed");
  assert.equal(report.lineCount, 1);
  assert.ok(report.recommendedActions.length >= 1);
  assert.ok(report.disclaimers.length >= 2);
});

test("buildSafetyReport deduplicates recommended actions for repeated findings", () => {
  const sql = "DROP TABLE a;\nDROP TABLE b;";
  const findings = analyzeMigration(sql);

  const report = buildSafetyReport({
    sql,
    findings,
    observation: null,
  });

  assert.equal(report.overallVerdict, "high-risk");
  assert.equal(report.staticAnalysis.summary.bySeverity.high, 2);
  // 1 deduplicated DROP TABLE action + 1 sandbox testing action
  assert.equal(report.recommendedActions.length, 2);
});

test("buildSafetyReport prioritizes verified-failed when sandbox execution fails", () => {
  const sql = "ALTER TABLE customers ADD COLUMN nick TEXT;";
  const findings = analyzeMigration(sql);

  const report = buildSafetyReport({
    sql,
    findings,
    observation: {
      status: "failed",
      durationMs: 412,
      baselineApplied: true,
      error: 'ERROR: relation "customers" does not exist',
      notices: [],
      containerCleanedUp: true,
      environment: {
        image: "postgres:16-alpine",
        isolatedNetwork: true,
      },
    },
  });

  assert.equal(report.overallVerdict, "verified-failed");
  assert.equal(report.execution.source, "measured-docker-sandbox");
  assert.equal(report.execution.observation?.durationMs, 412);
});

test("buildSafetyReport treats docker-unavailable as not-executed", () => {
  const sql = "CREATE INDEX idx_users_email ON users (email);";
  const findings = analyzeMigration(sql);

  const report = buildSafetyReport({
    sql,
    findings,
    observation: {
      status: "docker-unavailable",
      durationMs: null,
      baselineApplied: false,
      error: "Docker CLI or daemon is unavailable.",
      notices: [],
      containerCleanedUp: true,
      environment: {
        image: "postgres:16-alpine",
        isolatedNetwork: true,
      },
    },
  });

  assert.equal(report.overallVerdict, "caution");
  assert.equal(report.execution.source, "not-executed");
});

test("formatReportAsMarkdown clearly separates inferred rules from measured facts", () => {
  const sql = "DROP TABLE legacy_sessions;";
  const findings = analyzeMigration(sql);
  const report = buildSafetyReport({
    sql,
    findings,
    observation: {
      status: "passed",
      durationMs: 185,
      baselineApplied: true,
      error: null,
      notices: ["DROP TABLE"],
      containerCleanedUp: true,
      environment: {
        image: "postgres:16-alpine",
        isolatedNetwork: true,
      },
    },
  });

  const markdown = formatReportAsMarkdown(report);

  assert.match(markdown, /# MigrationGuard Safety Report/);
  assert.match(markdown, /Static Analysis \(Inferred Local Rules\)/);
  assert.match(markdown, /Execution Observations \(Measured Sandbox Facts\)/);
  assert.match(markdown, /Measured Duration:\*\* 185ms/);
  assert.match(markdown, /DROP TABLE legacy_sessions;/);
});
