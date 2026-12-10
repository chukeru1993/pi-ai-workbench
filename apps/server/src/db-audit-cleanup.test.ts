import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, Repository, type WorkbenchDatabase } from "@workbench/database";
import { cleanupOldDbQueryAudits } from "./db-audit-cleanup.ts";

describe("db query audit retention", () => {
  let dir: string;
  let database: WorkbenchDatabase;
  let repo: Repository;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "workbench-db-audit-retention-"));
    database = createDatabase({ file: join(dir, "test.db") });
    repo = new Repository(database);
    repo.createWorkspace("team", "Team");
  });

  afterEach(() => {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function insertAudit(id: string, createdAt: string) {
    repo.recordDbQueryAudit({
      workspaceId: "team",
      sessionId: "s1",
      userId: null,
      connectionId: "db-1",
      sqlText: "SELECT 1",
      status: "ok",
      errorCode: null,
      durationMs: 1,
      rowCount: 0,
      truncated: false,
    });
    database.sqlite.prepare("UPDATE db_query_audits SET id = ?, created_at = ? WHERE rowid = last_insert_rowid()").run(id, createdAt);
  }

  it("removes rows older than the retention window and keeps recent rows", () => {
    const now = new Date("2026-06-01T00:00:00.000Z");
    insertAudit("old", "2026-02-01T00:00:00.000Z");
    insertAudit("recent", "2026-05-31T00:00:00.000Z");

    expect(cleanupOldDbQueryAudits(database, 90, now)).toBe(1);
    const ids = database.sqlite.prepare("SELECT id FROM db_query_audits ORDER BY id").all() as Array<{ id: string }>;
    expect(ids).toEqual([{ id: "recent" }]);
  });
});
