export type FindingSeverity = "high" | "medium" | "low";

export type RiskCategory = "destructive" | "locking" | "data-integrity";

export type MigrationFinding = {
  id: string;
  severity: FindingSeverity;
  category: RiskCategory;
  title: string;
  evidence: string;
  line: number;
  explanation: string;
  recommendation: string;
};

export type AnalysisSummary = {
  total: number;
  bySeverity: Record<FindingSeverity, number>;
  byCategory: Record<RiskCategory, number>;
};

type Rule = Omit<MigrationFinding, "evidence" | "line"> & {
  pattern: RegExp;
};

const rules: Rule[] = [
  {
    id: "drop-table",
    severity: "high",
    category: "destructive",
    title: "Table deletion",
    pattern: /\bDROP\s+TABLE\b/i,
    explanation: "Dropping a table removes its data and dependent objects.",
    recommendation: "Confirm the table is no longer needed and take a verified backup before applying this change.",
  },
  {
    id: "drop-schema",
    severity: "high",
    category: "destructive",
    title: "Schema deletion",
    pattern: /\bDROP\s+SCHEMA\b/i,
    explanation: "Dropping a schema can remove multiple tables, views, and functions at once.",
    recommendation: "Verify all objects inside the schema are unused and back up affected data beforehand.",
  },
  {
    id: "truncate-table",
    severity: "high",
    category: "destructive",
    title: "Table truncation",
    pattern: /\bTRUNCATE\b/i,
    explanation: "TRUNCATE immediately deletes all rows and acquires an ACCESS EXCLUSIVE lock.",
    recommendation: "Confirm all rows should be removed, or use batched DELETE statements on live tables.",
  },
  {
    id: "drop-column",
    severity: "high",
    category: "destructive",
    title: "Column deletion",
    pattern: /\bDROP\s+COLUMN\b/i,
    explanation: "Dropping a column permanently removes the values stored in it.",
    recommendation: "Check all readers and writers first, then use a staged deprecation before removal.",
  },
  {
    id: "alter-column-type",
    severity: "high",
    category: "locking",
    title: "Column type change",
    pattern: /\bALTER\s+(?:TABLE\s+\S+\s+)?ALTER\s+COLUMN\b[\s\S]*?\bTYPE\b/i,
    explanation: "Changing a column type can rewrite a table or fail for existing values.",
    recommendation: "Measure the table and conversion cost, and consider a backfill into a new column.",
  },
  {
    id: "set-not-null",
    severity: "medium",
    category: "data-integrity",
    title: "NOT NULL enforcement",
    pattern: /\b(?:ADD\s+COLUMN[\s\S]*?\bNOT\s+NULL\b|ALTER\s+COLUMN[\s\S]*?\bSET\s+NOT\s+NULL\b)/i,
    explanation: "Existing rows must satisfy the new NOT NULL requirement.",
    recommendation: "Backfill and verify null values before enforcing the constraint.",
  },
  {
    id: "volatile-column-default",
    severity: "medium",
    category: "locking",
    title: "Volatile default forces table rewrite",
    pattern: /\bADD\s+(?:COLUMN\s+)?\S+[\s\S]*?\bDEFAULT\s+(?:random|clock_timestamp|timeofday|gen_random_uuid|uuid_generate_v4)\s*\(/i,
    explanation: "A volatile DEFAULT expression forces PostgreSQL to rewrite every existing row under an exclusive lock.",
    recommendation: "Add the column without the default first, set the default, and backfill existing rows in batches.",
  },
  {
    id: "unvalidated-constraint",
    severity: "medium",
    category: "locking",
    title: "Constraint validation during migration",
    pattern: /\bADD\s+CONSTRAINT\b(?![\s\S]*\bNOT\s+VALID\b)/i,
    explanation: "A new constraint without NOT VALID may scan existing rows while it is added.",
    recommendation: "For large tables, consider adding it as NOT VALID and validating it separately.",
  },
  {
    id: "non-concurrent-index",
    severity: "medium",
    category: "locking",
    title: "Index creation may block writes",
    pattern: /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b(?!\s+CONCURRENTLY\b)/i,
    explanation: "A regular index build can block writes to the table for its duration.",
    recommendation: "Use CREATE INDEX CONCURRENTLY when the migration runs against a live table.",
  },
  {
    id: "disable-trigger",
    severity: "low",
    category: "data-integrity",
    title: "Trigger disabled during migration",
    pattern: /\bDISABLE\s+TRIGGER\b/i,
    explanation: "Disabling triggers can bypass referential checks or audit logic while active.",
    recommendation: "Ensure triggers are re-enabled in the same migration and verify data consistency afterward.",
  },
];

/**
 * Replaces SQL comments, quoted strings/identifiers, and PostgreSQL dollar-quoted
 * blocks (e.g. $$...$$ or $tag$...$tag$) with spaces while preserving line breaks.
 * Keeping the exact string length ensures line numbers and evidence offsets match the original SQL.
 */
function maskCommentsAndStrings(sql: string): string {
  const tokenPattern =
    /'(?:''|[^'])*'|"(?:[^"]|"")*"|--[^\r\n]*|\/\*[\s\S]*?\*\/|\$\$[\s\S]*?\$\$|\$([A-Za-z_][A-Za-z0-9_]*)\$[\s\S]*?\$\1\$/g;

  return sql.replace(tokenPattern, (match) => match.replace(/[^\r\n]/g, " "));
}

type SqlStatement = {
  text: string;
  start: number;
};

function splitStatements(sanitizedSql: string): SqlStatement[] {
  const statements: SqlStatement[] = [];

  for (const match of sanitizedSql.matchAll(/[^;]+;?/g)) {
    const text = match[0];
    if (text.trim().length === 0) {
      continue;
    }

    statements.push({
      text,
      start: match.index ?? 0,
    });
  }

  return statements;
}

function lineAt(sql: string, index: number): number {
  return sql.slice(0, index).split("\n").length;
}

function evidenceAt(sql: string, index: number): string {
  const lineStart = index <= 0 ? 0 : sql.lastIndexOf("\n", index - 1) + 1;
  const lineEnd = sql.indexOf("\n", index);
  const rawLine = lineEnd === -1 ? sql.slice(lineStart) : sql.slice(lineStart, lineEnd);
  const line = rawLine.replace(/\r$/, "").trim();
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}

export function analyzeMigration(sql: string): MigrationFinding[] {
  const sanitizedSql = maskCommentsAndStrings(sql);
  const statements = splitStatements(sanitizedSql);
  const findings: MigrationFinding[] = [];

  for (const statement of statements) {
    for (const rule of rules) {
      const match = rule.pattern.exec(statement.text);
      if (match && match.index !== undefined) {
        const matchIndex = statement.start + match.index;
        findings.push({
          id: rule.id,
          severity: rule.severity,
          category: rule.category,
          title: rule.title,
          evidence: evidenceAt(sql, matchIndex),
          line: lineAt(sql, matchIndex),
          explanation: rule.explanation,
          recommendation: rule.recommendation,
        });
      }
    }
  }

  return findings.sort((left, right) => left.line - right.line);
}

/**
 * Counts findings by severity and category for reporting and UI filtering.
 */
export function summarizeFindings(findings: MigrationFinding[]): AnalysisSummary {
  const summary: AnalysisSummary = {
    total: findings.length,
    bySeverity: {
      high: 0,
      medium: 0,
      low: 0,
    },
    byCategory: {
      destructive: 0,
      locking: 0,
      "data-integrity": 0,
    },
  };

  for (const finding of findings) {
    summary.bySeverity[finding.severity] += 1;
    summary.byCategory[finding.category] += 1;
  }

  return summary;
}
