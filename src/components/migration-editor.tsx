"use client";

import { useState } from "react";
import {
  summarizeFindings,
  type FindingSeverity,
  type MigrationFinding,
  type RiskCategory,
} from "@/lib/analysis";

type SeverityFilter = "all" | FindingSeverity;

const categoryLabels: Record<RiskCategory, string> = {
  destructive: "Destructive",
  locking: "Locking",
  "data-integrity": "Data integrity",
};

const sampleMigration = `ALTER TABLE customers
  ADD COLUMN preferred_name TEXT;

CREATE INDEX CONCURRENTLY customers_preferred_name_idx
  ON customers (preferred_name);`;

const maximumMigrationLength = 102_400;

export function MigrationEditor() {
  const [migrationSql, setMigrationSql] = useState(sampleMigration);
  const [findings, setFindings] = useState<MigrationFinding[] | null>(null);
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>("all");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const remainingCharacters = maximumMigrationLength - migrationSql.length;
  const isMigrationEmpty = migrationSql.trim().length === 0;
  const summary = findings ? summarizeFindings(findings) : null;
  const visibleFindings = findings
    ? severityFilter === "all"
      ? findings
      : findings.filter((finding) => finding.severity === severityFilter)
    : [];

  function clearMigration() {
    setMigrationSql("");
    setFindings(null);
    setSeverityFilter("all");
    setErrorMessage(null);
  }

  function restoreSampleMigration() {
    setMigrationSql(sampleMigration);
    setFindings(null);
    setSeverityFilter("all");
    setErrorMessage(null);
  }

  async function runAnalysis() {
    if (isMigrationEmpty || isAnalyzing) {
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
        <p className="draft-status" aria-live="polite">
          {isMigrationEmpty ? "Empty draft" : isAnalyzing ? "Analyzing..." : "Unsaved draft"}
        </p>
      </div>

      <div className="editor-grid">
        <div className="sql-panel">
          <div className="panel-toolbar">
            <label htmlFor="migration-sql">Migration SQL</label>
            <span className="language-tag">PostgreSQL</span>
          </div>

          <textarea
            id="migration-sql"
            className="sql-input"
            value={migrationSql}
            onChange={(event) => {
              setMigrationSql(event.target.value);
              if (errorMessage) setErrorMessage(null);
            }}
            maxLength={maximumMigrationLength}
            spellCheck="false"
            aria-describedby="migration-help migration-count"
            placeholder="ALTER TABLE ..."
            disabled={isAnalyzing}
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
              onClick={restoreSampleMigration}
              disabled={isAnalyzing}
            >
              Restore sample
            </button>
            <button
              className="button button-secondary"
              type="button"
              onClick={clearMigration}
              disabled={isMigrationEmpty || isAnalyzing}
            >
              Clear draft
            </button>
            <button
              className="button button-primary"
              type="button"
              onClick={runAnalysis}
              disabled={isMigrationEmpty || isAnalyzing}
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
                <dd>Future Docker tests will report measured facts only.</dd>
              </div>
              <div>
                <dt>AI guidance</dt>
                <dd>Future explanations will never replace evidence.</dd>
              </div>
            </dl>
          )}
        </aside>
      </div>
    </section>
  );
}
