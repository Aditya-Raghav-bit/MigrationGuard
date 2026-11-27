import test from "node:test";
import assert from "node:assert/strict";
import { analyzeMigration, summarizeFindings } from "../src/lib/analysis.ts";
import { defaultPreset, migrationPresets } from "../src/lib/presets.ts";

test("all migration presets are non-empty and within size limits", () => {
  assert.ok(migrationPresets.length >= 3);
  assert.equal(defaultPreset.id, "safe");

  for (const preset of migrationPresets) {
    assert.ok(preset.sql.trim().length > 0);
    assert.ok(new TextEncoder().encode(preset.sql).length <= 102_400);
  }
});

test("safe preset produces zero static findings", () => {
  const safe = migrationPresets.find((preset) => preset.id === "safe");
  assert.ok(safe);
  assert.deepEqual(analyzeMigration(safe.sql), []);
});

test("locking preset triggers locking findings", () => {
  const locking = migrationPresets.find((preset) => preset.id === "locking");
  assert.ok(locking);

  const summary = summarizeFindings(analyzeMigration(locking.sql));
  assert.equal(summary.total, 3);
  assert.equal(summary.byCategory.locking, 3);
});

test("destructive preset triggers destructive and data-integrity findings", () => {
  const destructive = migrationPresets.find((preset) => preset.id === "destructive");
  assert.ok(destructive);

  const summary = summarizeFindings(analyzeMigration(destructive.sql));
  assert.equal(summary.total, 4);
  assert.equal(summary.byCategory.destructive, 2);
  assert.equal(summary.byCategory["data-integrity"], 2);
});
