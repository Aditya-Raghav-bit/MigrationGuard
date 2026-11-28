import {
  summarizeFindings,
  type AnalysisSummary,
  type MigrationFinding,
} from "../analysis.ts";
import type { ExecutionObservation } from "../execution/docker-runner.ts";

export type ReportVerdict =
  | "verified-failed"
  | "high-risk"
  | "caution"
  | "static-pass";

export type SafetyReport = {
  generatedAt: string;
  migrationBytes: number;
  lineCount: number;
  overallVerdict: ReportVerdict;
  staticAnalysis: {
    source: "inferred-static-rules";
    summary: AnalysisSummary;
    findings: MigrationFinding[];
  };
  execution: {
    source: "measured-docker-sandbox" | "not-executed";
    observation: ExecutionObservation | null;
  };
  recommendedActions: string[];
  disclaimers: string[];
};

function determineVerdict(
  summary: AnalysisSummary,
  observation: ExecutionObservation | null
): ReportVerdict {
  if (
    observation &&
    (observation.status === "failed" || observation.status === "timeout")
  ) {
    return "verified-failed";
  }
  if (summary.bySeverity.high > 0) {
    return "high-risk";
  }
  if (summary.total > 0) {
    return "caution";
  }
  return "static-pass";
}

/**
 * Builds an evidence-based safety report that strictly separates inferred
 * static analysis findings from measured Docker execution observations.
 */
export function buildSafetyReport(input: {
  sql: string;
  findings: MigrationFinding[];
  observation: ExecutionObservation | null;
}): SafetyReport {
  const summary = summarizeFindings(input.findings);
  const migrationBytes = new TextEncoder().encode(input.sql).length;
  const lineCount = input.sql.length === 0 ? 0 : input.sql.split(/\r?\n/).length;
  const overallVerdict = determineVerdict(summary, input.observation);

  const recommendedActions: string[] = [];
  const seenActions = new Set<string>();

  for (const finding of input.findings) {
    if (!seenActions.has(finding.recommendation)) {
      seenActions.add(finding.recommendation);
      recommendedActions.push(finding.recommendation);
    }
  }

  if (!input.observation || input.observation.status === "docker-unavailable") {
    recommendedActions.push(
      "Test this migration against a disposable PostgreSQL instance populated with representative data before deploying."
    );
  } else if (
    input.observation.status === "failed" ||
    input.observation.status === "timeout"
  ) {
    recommendedActions.push(
      "Resolve the PostgreSQL execution error or timeout observed in the sandbox container before re-testing."
    );
  }

  const executionSource =
    input.observation &&
    input.observation.status !== "docker-unavailable" &&
    input.observation.status !== "invalid-input"
      ? "measured-docker-sandbox"
      : "not-executed";

  return {
    generatedAt: new Date().toISOString(),
    migrationBytes,
    lineCount,
    overallVerdict,
    staticAnalysis: {
      source: "inferred-static-rules",
      summary,
      findings: input.findings,
    },
    execution: {
      source: executionSource,
      observation: input.observation,
    },
    recommendedActions,
    disclaimers: [
      "Static findings are inferred from deterministic local SQL rules and do not guarantee runtime safety.",
      "Sandbox execution results reflect a disposable container with sample baseline data, not production table sizes or traffic.",
    ],
  };
}

const verdictLabels: Record<ReportVerdict, string> = {
  "verified-failed": "Execution Failed (Sandbox)",
  "high-risk": "High Static Risk",
  caution: "Caution (Static Warnings)",
  "static-pass": "Static Check Passed",
};

/**
 * Formats a SafetyReport into a clean Markdown document suitable for PR reviews.
 */
export function formatReportAsMarkdown(report: SafetyReport): string {
  const lines: string[] = [
    "# MigrationGuard Safety Report",
    "",
    `- **Verdict:** ${verdictLabels[report.overallVerdict]}`,
    `- **Generated:** ${report.generatedAt}`,
    `- **Migration Size:** ${report.migrationBytes} bytes (${report.lineCount} lines)`,
    "",
    "## 1. Static Analysis (Inferred Local Rules)",
    "",
    `Detected **${report.staticAnalysis.summary.total}** finding(s): ` +
      `${report.staticAnalysis.summary.bySeverity.high} high, ` +
      `${report.staticAnalysis.summary.bySeverity.medium} medium, ` +
      `${report.staticAnalysis.summary.bySeverity.low} low.`,
    "",
  ];

  if (report.staticAnalysis.findings.length === 0) {
    lines.push("No deterministic risk patterns matched.", "");
  } else {
    for (const finding of report.staticAnalysis.findings) {
      lines.push(
        `### [${finding.severity.toUpperCase()}] ${finding.title} (${finding.category})`,
        `- **Line ${finding.line}:** \`${finding.evidence}\``,
        `- **Explanation:** ${finding.explanation}`,
        `- **Recommendation:** ${finding.recommendation}`,
        ""
      );
    }
  }

  lines.push("## 2. Execution Observations (Measured Sandbox Facts)", "");

  if (!report.execution.observation) {
    lines.push("Migration was not executed in a sandbox container.", "");
  } else {
    const obs = report.execution.observation;
    lines.push(
      `- **Status:** ${obs.status}`,
      `- **Measured Duration:** ${obs.durationMs !== null ? `${obs.durationMs}ms` : "Not measured"}`,
      `- **Baseline Applied:** ${obs.baselineApplied ? "Yes" : "No"}`,
      `- **Container Cleaned Up:** ${obs.containerCleanedUp ? "Yes" : "No"}`,
      `- **Environment:** ${obs.environment.image} (network isolated: ${obs.environment.isolatedNetwork ? "yes" : "no"})`
    );
    if (obs.error) {
      lines.push(`- **Error Output:** \`${obs.error}\``);
    }
    lines.push("");
  }

  if (report.recommendedActions.length > 0) {
    lines.push("## 3. Recommended Actions", "");
    for (const action of report.recommendedActions) {
      lines.push(`- ${action}`);
    }
    lines.push("");
  }

  lines.push("## Notes & Boundaries", "");
  for (const disclaimer of report.disclaimers) {
    lines.push(`- ${disclaimer}`);
  }

  return lines.join("\n");
}
