"use client";

import { useEffect, useState } from "react";
import {
  summarizeFindings,
  type FindingSeverity,
  type MigrationFinding,
  type RiskCategory,
} from "@/lib/analysis";
import type { AiGuidanceResult } from "@/lib/ai/explainer";
import type { ExecutionObservation } from "@/lib/execution/docker-runner";
import { defaultPreset, migrationPresets, type MigrationPreset } from "@/lib/presets";
import {
  buildSafetyReport,
  formatReportAsMarkdown,
  type ReportVerdict,
} from "@/lib/reports/report-builder";

type SeverityFilter = "all" | FindingSeverity;

const verdictLabels: Record<ReportVerdict, string> = {
  "verified-failed": "Execution failed",
  "high-risk": "High static risk",
  caution: "Static warnings",
  "static-pass": "Static check passed",
};

type SystemHealthState =
  | { status: "checking" }
  | { status: "ready"; dbConnected: boolean; dockerAvailable: boolean }
  | { status: "error" };

const categoryLabels: Record<RiskCategory, string> = {
  destructive: "Destructive",
  locking: "Locking",
  "data-integrity": "Data integrity",
};

const maximumMigrationLength = 102_400;

export function MigrationEditor() {
  const [migrationSql, setMigrationSql] = useState(defaultPreset.sql);
  const [activePresetId, setActivePresetId] = useState<string | null>(defaultPreset.id);
  const [findings, setFindings] = useState<MigrationFinding[] | null>(null);
  const [observation, setObservation] = useState<ExecutionObservation | null>(null);
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>("all");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [isExplaining, setIsExplaining] = useState(false);
  const [aiGuidance, setAiGuidance] = useState<AiGuidanceResult | null>(null);
  const [reportCopied, setReportCopied] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [systemHealth, setSystemHealth] = useState<SystemHealthState>({ status: "checking" });

  useEffect(() => {
    const controller = new AbortController();

    async function checkHealth() {
      try {
        const response = await fetch("/api/health", { signal: controller.signal });
        if (!response.ok) {
          setSystemHealth({ status: "error" });
          return;
        }
        const data = (await response.json()) as {
          database?: { connected?: boolean };
          docker?: { available?: boolean };
        };
        setSystemHealth({
          status: "ready",
          dbConnected: Boolean(data.database?.connected),
          dockerAvailable: Boolean(data.docker?.available),
        });
      } catch (error) {
        if ((error as Error).name !== "AbortError") {
          setSystemHealth({ status: "error" });
        }
      }
    }

    void checkHealth();
    return () => controller.abort();
  }, []);

  const remainingCharacters = maximumMigrationLength - migrationSql.length;
  const isMigrationEmpty = migrationSql.trim().length === 0;
  const isBusy = isAnalyzing || isExecuting || isExplaining;
  const summary = findings ? summarizeFindings(findings) : null;
  const visibleFindings = findings
    ? severityFilter === "all"
      ? findings
      : findings.filter((finding) => finding.severity === severityFilter)
    : [];

  function clearMigration() {
    setMigrationSql("");
    setActivePresetId(null);
    setFindings(null);
    setObservation(null);
    setAiGuidance(null);
    setSeverityFilter("all");
    setReportCopied(false);
    setErrorMessage(null);
  }

  function applyPreset(preset: MigrationPreset) {
    setMigrationSql(preset.sql);
    setActivePresetId(preset.id);
    setFindings(null);
    setObservation(null);
    setAiGuidance(null);
    setSeverityFilter("all");
    setReportCopied(false);
    setErrorMessage(null);
  }

  async function requestAiGuidance() {
    if (isMigrationEmpty || isBusy) {
      return;
    }

    setIsExplaining(true);
    setErrorMessage(null);

    try {
      const response = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sql: migrationSql,
          findings: findings ?? [],
          observation,
        }),
      });

      const data = (await response.json()) as {
        error?: string;
        guidance?: AiGuidanceResult;
      };

      if (!response.ok) {
        setErrorMessage(data.error || `AI explanation failed (${response.status})`);
        return;
      }

      if (data.guidance) {
        setAiGuidance(data.guidance);
      }
    } catch {
      setErrorMessage("Network error: Could not reach the AI explanation endpoint.");
    } finally {
      setIsExplaining(false);
    }
  }

  const safetyReport =
    findings !== null
      ? buildSafetyReport({
          sql: migrationSql,
          findings,
          observation,
        })
      : null;

  async function copyMarkdownReport() {
    if (!safetyReport) return;
    try {
      await navigator.clipboard.writeText(formatReportAsMarkdown(safetyReport));
      setReportCopied(true);
      setTimeout(() => setReportCopied(false), 2_000);
    } catch {
      setErrorMessage("Could not copy report to clipboard in this browser.");
    }
  }

  function downloadMarkdownReport() {
    if (!safetyReport) return;
    const markdown = formatReportAsMarkdown(safetyReport);
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "migrationguard-report.md";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function runAnalysis() {
    if (isMigrationEmpty || isBusy) {
      return;
    }

    setIsAnalyzing(true);
    setErrorMessage(null);
    setSeverityFilter("all");

    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ sql: migrationSql }),
      });

      const data = await response.json();

      if (!response.ok) {
        setErrorMessage(data.error || `Server returned error status ${response.status}`);
        return;
      }

      setFindings(data.findings);
    } catch {
      setErrorMessage("Network error: Could not reach the analysis server. Please check your connection.");
    } finally {
      setIsAnalyzing(false);
    }
  }

  async function runSandboxTest() {
    if (isMigrationEmpty || isBusy) {
      return;
    }

    setIsExecuting(true);
    setErrorMessage(null);

    try {
      const response = await fetch("/api/execute", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ sql: migrationSql }),
      });

      const data = (await response.json()) as {
        error?: string;
        observation?: ExecutionObservation;
      };

      if (data.observation) {
        setObservation(data.observation);
        return;
      }

      if (!response.ok) {
        setErrorMessage(data.error || `Execution endpoint returned error status ${response.status}`);
      }
    } catch {
      setErrorMessage("Network error: Could not reach the sandbox execution endpoint.");
    } finally {
      setIsExecuting(false);
    }
  }

  function renderHealthText() {
    if (systemHealth.status === "checking") {
      return "API: checking";
    }
    if (systemHealth.status === "error") {
      return "API: unreachable";
    }
    const dbPart = systemHealth.dbConnected ? "DB connected" : "DB offline";
    const dockerPart = systemHealth.dockerAvailable ? "Docker ready" : "Docker offline";
    return `API ready · ${dbPart} · ${dockerPart}`;
  }

  return (
    <section className="editor-shell" aria-labelledby="migration-editor-title">
      <div className="editor-heading">
        <div>
          <p className="eyebrow">New review</p>
          <h1 id="migration-editor-title">Inspect a PostgreSQL migration</h1>
          <p className="editor-introduction">
            Paste one migration file. MigrationGuard will keep inferred risks,
            execution evidence, and AI guidance clearly separated.
          </p>
        </div>
        <div className="status-group">
          <p
            className={`system-status system-status-${systemHealth.status}`}
            aria-live="polite"
            title="Backend API, PostgreSQL database, and Docker sandbox status"
          >
            {renderHealthText()}
          </p>
          <p className="draft-status" aria-live="polite">
            {isMigrationEmpty
              ? "Empty draft"
              : isAnalyzing
                ? "Analyzing..."
                : isExecuting
                  ? "Testing in Docker..."
                  : "Unsaved draft"}
          </p>
        </div>
      </div>

      <div className="editor-grid">
        <div className="sql-panel">
          <div className="panel-toolbar">
            <label htmlFor="migration-sql">Migration SQL</label>
            <span className="language-tag">PostgreSQL</span>
          </div>

          <div className="preset-bar" role="group" aria-label="Load sample migration presets">
            <span className="preset-label">Samples:</span>
            {migrationPresets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="preset-button"
                aria-pressed={activePresetId === preset.id}
                onClick={() => applyPreset(preset)}
                disabled={isBusy}
                title={preset.description}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <textarea
            id="migration-sql"
            className="sql-input"
            value={migrationSql}
            onChange={(event) => {
              setMigrationSql(event.target.value);
              setActivePresetId(null);
              if (errorMessage) setErrorMessage(null);
            }}
            maxLength={maximumMigrationLength}
            spellCheck="false"
            aria-describedby="migration-help migration-count"
            placeholder="ALTER TABLE ..."
            disabled={isBusy}
          />

          {errorMessage && (
            <div className="alert-error" role="alert">
              <strong>Error:</strong> {errorMessage}
            </div>
          )}

          <div className="editor-footer">
            <p id="migration-help">
              SQL is analyzed via backend API with strict payload boundaries.
            </p>
            <p id="migration-count" aria-live="polite">
              {migrationSql.length.toLocaleString()} characters ·{" "}
              {remainingCharacters.toLocaleString()} remaining
            </p>
          </div>

          <div className="editor-actions">
            <button
              className="button button-secondary"
              type="button"
              onClick={() => applyPreset(defaultPreset)}
              disabled={isBusy}
            >
              Restore sample
            </button>
            <button
              className="button button-secondary"
              type="button"
              onClick={clearMigration}
              disabled={isMigrationEmpty || isBusy}
            >
              Clear draft
            </button>
            <button
              className="button button-secondary"
              type="button"
              onClick={runSandboxTest}
              disabled={isMigrationEmpty || isBusy}
            >
              {isExecuting ? "Testing in Docker..." : "Test in Docker"}
            </button>
            <button
              className="button button-primary"
              type="button"
              onClick={runAnalysis}
              disabled={isMigrationEmpty || isBusy}
            >
              {isAnalyzing ? "Analyzing migration..." : "Analyze migration"}
            </button>
          </div>
        </div>

        <aside className="review-note" aria-labelledby="review-note-title">
          <p className="eyebrow">Static analysis</p>
          <h2 id="review-note-title">
            {isAnalyzing
              ? "Running analysis..."
              : findings === null
                ? "No result yet"
                : findings.length === 0
                  ? "No rule matches"
                  : `${findings.length} finding${findings.length === 1 ? "" : "s"}`}
          </h2>
          <p>
            {isAnalyzing
              ? "Inspecting migration statements against deterministic risk rules..."
              : findings === null
                ? "Analyze this draft to identify deterministic risks without executing the SQL."
                : findings.length === 0
                  ? "The current rules found no known risk patterns. This is not a production-safety guarantee."
                  : "These are inferred risks from local rules, not observations from a test database."}
          </p>

          {findings && findings.length === 0 && !isAnalyzing && (
            <div className="status-clear" role="status">
              Static check passed (0 matched rules). Execution testing is still recommended before production deployment.
            </div>
          )}

          {findings && findings.length > 0 && summary ? (
            <>
              <div className="severity-summary" role="group" aria-label="Filter findings by severity">
                <button
                  type="button"
                  className="filter-chip"
                  aria-pressed={severityFilter === "all"}
                  onClick={() => setSeverityFilter("all")}
                >
                  All ({summary.total})
                </button>
                <button
                  type="button"
                  className="filter-chip filter-chip-high"
                  aria-pressed={severityFilter === "high"}
                  onClick={() => setSeverityFilter("high")}
                  disabled={summary.bySeverity.high === 0}
                >
                  High ({summary.bySeverity.high})
                </button>
                <button
                  type="button"
                  className="filter-chip filter-chip-medium"
                  aria-pressed={severityFilter === "medium"}
                  onClick={() => setSeverityFilter("medium")}
                  disabled={summary.bySeverity.medium === 0}
                >
                  Medium ({summary.bySeverity.medium})
                </button>
                <button
                  type="button"
                  className="filter-chip filter-chip-low"
                  aria-pressed={severityFilter === "low"}
                  onClick={() => setSeverityFilter("low")}
                  disabled={summary.bySeverity.low === 0}
                >
                  Low ({summary.bySeverity.low})
                </button>
              </div>

              <ul className="finding-list">
                {visibleFindings.map((finding, index) => (
                  <li
                    className={`finding finding-${finding.severity}`}
                    key={`${finding.id}-${finding.line}-${index}`}
                  >
                    <div className="finding-heading">
                      <strong>{finding.title}</strong>
                      <div className="finding-meta">
                        <span className="category-tag">{categoryLabels[finding.category]}</span>
                        <span className={`severity-badge severity-badge-${finding.severity}`}>
                          {finding.severity}
                        </span>
                      </div>
                    </div>
                    <p className="finding-evidence">
                      Line {finding.line}: <code>{finding.evidence}</code>
                    </p>
                    <p>{finding.explanation}</p>
                    <p className="finding-recommendation">{finding.recommendation}</p>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <dl>
              <div>
                <dt>Static findings</dt>
                <dd>Rules inspect SQL without executing it.</dd>
              </div>
              <div>
                <dt>Test observations</dt>
                <dd>Docker tests report measured facts only.</dd>
              </div>
              <div>
                <dt>AI guidance</dt>
                <dd>Future explanations will never replace evidence.</dd>
              </div>
            </dl>
          )}

          <div className="observation-section" aria-labelledby="execution-observation-title">
            <p className="eyebrow">Execution observations</p>
            <h3 id="execution-observation-title" className="observation-title">
              {isExecuting
                ? "Running in isolated container..."
                : observation === null
                  ? "Not executed yet"
                  : observation.status === "passed"
                    ? "Executed successfully"
                    : observation.status === "docker-unavailable"
                      ? "Docker unavailable"
                      : observation.status === "timeout"
                        ? "Execution timed out"
                        : "Execution failed"}
            </h3>

            {observation === null && !isExecuting && (
              <p className="observation-note">
                Run &ldquo;Test in Docker&rdquo; to execute this SQL against a disposable{" "}
                <code>postgres:16-alpine</code> container with no network access.
              </p>
            )}

            {observation && !isExecuting && (
              <div className={`observation-card observation-${observation.status}`}>
                <div className="observation-facts">
                  <span>
                    Duration:{" "}
                    <strong>
                      {observation.durationMs !== null ? `${observation.durationMs}ms` : "Not measured"}
                    </strong>
                  </span>
                  <span>
                    Baseline: <strong>{observation.baselineApplied ? "Applied" : "Not applied"}</strong>
                  </span>
                  <span>
                    Cleanup: <strong>{observation.containerCleanedUp ? "Removed" : "Pending"}</strong>
                  </span>
                </div>

                {observation.error && (
                  <p className="observation-error">
                    <code>{observation.error}</code>
                  </p>
                )}

                {observation.notices.length > 0 && (
                  <p className="observation-notices">
                    Output: <code>{observation.notices.join(" · ")}</code>
                  </p>
                )}

                <p className="observation-disclaimer">
                  {observation.status === "passed"
                    ? "Succeeded against sample baseline schema only. Not a production-safety guarantee."
                    : observation.status === "docker-unavailable"
                      ? "Static analysis remains fully functional without Docker."
                      : "Measured failure from disposable container execution."}
                </p>
              </div>
            )}
          </div>

          {safetyReport && (
            <div className="report-section" aria-labelledby="safety-report-title">
              <div className="report-header">
                <div>
                  <p className="eyebrow">Safety report</p>
                  <h3 id="safety-report-title" className="observation-title">
                    {verdictLabels[safetyReport.overallVerdict]}
                  </h3>
                </div>
              </div>
              <p className="observation-note">
                Export an evidence-based Markdown summary for pull requests (keeps inferred rules separate from measured facts).
              </p>
              <div className="report-actions">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={copyMarkdownReport}
                >
                  {reportCopied ? "Copied!" : "Copy Markdown"}
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={downloadMarkdownReport}
                >
                  Download .md
                </button>
              </div>
            </div>
          )}

          <div className="ai-section" aria-labelledby="ai-guidance-title">
            <p className="eyebrow">AI guidance (optional)</p>
            <h3 id="ai-guidance-title" className="observation-title">
              {isExplaining
                ? "Generating guidance..."
                : aiGuidance === null
                  ? "Not requested yet"
                  : aiGuidance.status === "available"
                    ? "Contextual explanation"
                    : aiGuidance.status === "unconfigured"
                      ? "AI provider not configured"
                      : "AI request failed"}
            </h3>

            {aiGuidance === null && !isExplaining && (
              <p className="observation-note">
                Request an optional explanation grounded strictly in the static rules and measured observations above.
              </p>
            )}

            {aiGuidance && !isExplaining && (
              <div className={`observation-card ai-card-${aiGuidance.status}`}>
                <p className="ai-summary">{aiGuidance.summary}</p>

                {aiGuidance.notes.length > 0 && (
                  <ul className="ai-notes">
                    {aiGuidance.notes.map((note, idx) => (
                      <li key={idx}>{note}</li>
                    ))}
                  </ul>
                )}

                {aiGuidance.saferAlternativeSql && (
                  <pre className="ai-sql-alternative">
                    <code>{aiGuidance.saferAlternativeSql}</code>
                  </pre>
                )}

                {aiGuidance.error && (
                  <p className="observation-error">
                    <code>{aiGuidance.error}</code>
                  </p>
                )}

                <p className="observation-disclaimer">
                  AI output is advisory guidance only and never overrides deterministic analysis or real test results.
                </p>
              </div>
            )}

            <div className="report-actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={requestAiGuidance}
                disabled={isMigrationEmpty || isBusy}
              >
                {isExplaining ? "Generating guidance..." : "Explain with AI"}
              </button>
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}
