import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, type WorkbenchDatabase } from "@workbench/database";
import { scanOrphans, cleanOrphans } from "./maintenance.ts";

/**
 * The id inside a Pi transcript file name (uuid7) is NOT `agent_sessions.id` (the
 * app row key, uuid4). This suite pins the authoritative rule — orphan status comes
 * from `session_file` / `cwd` / the session-id-named layout — because getting it
 * wrong once deleted 15 live transcripts (2026-12-08).
 */
describe("maintenance: orphan scan & cleanup", () => {
  let dir: string;
  let db: WorkbenchDatabase;

  const LIVE_ROW_ID = "3cf24379-50d9-43b7-955e-1bcb5641ecec"; // app row key (uuid4)
  const LIVE_PI_ID = "01a23449-fc29-7269-8311-5f39fbdbd1a0"; // id inside the file name (uuid7)
  const LIVE_FILE = `sessions/team/2026-12-02T01-06-33-641Z_${LIVE_PI_ID}.jsonl`;
  const ORPHAN_PI_ID = "01a2399b-d6e8-7106-a647-fd87ea4a0174";
  const ORPHAN_FILE = `sessions/team/2026-12-03T01-54-04-137Z_${ORPHAN_PI_ID}.jsonl`;
  const DEAD_SESSION_DIR = "559e16ff-e0eb-4298-b8c4-4b1aa37b82c5";

  const insertSession = (db: WorkbenchDatabase, fields: { id: string; sessionFile: string; cwd: string }): void => {
    db.sqlite
      .prepare(
        `INSERT INTO agent_sessions (id, workspace_id, session_file, cwd, status, created_at, updated_at)
         VALUES (?, 'team', ?, ?, 'completed', '2026-12-08T00:00:00Z', '2026-12-08T00:00:00Z')`,
      )
      .run(fields.id, fields.sessionFile, fields.cwd);
  };

  const write = (relative: string, content = "x"): void => {
    const absolute = join(dir, relative);
    mkdirSync(join(absolute, ".."), { recursive: true });
    writeFileSync(absolute, content);
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "workbench-maintenance-"));
    db = createDatabase({ file: join(dir, "test.db") });
    db.sqlite
      .prepare("INSERT INTO workspaces (id, name, created_at) VALUES ('team', 'Team', '2026-12-08T00:00:00Z')")
      .run();
    // A live session: row key (uuid4) ≠ file-name id (uuid7), cwd shared dir.
    insertSession(db, {
      id: LIVE_ROW_ID,
      sessionFile: LIVE_FILE,
      cwd: "workspaces/team/default",
    });
    write(LIVE_FILE, "transcript");
    write("workspaces/team/default/scratch.txt", "shared");
    write(`workspaces/team/${LIVE_ROW_ID}/scratch.txt`, "new-layout");
    // Orphans: a deleted session's transcript, its workspace dir and uploads dir.
    write(ORPHAN_FILE, "orphan transcript");
    write(`workspaces/team/${DEAD_SESSION_DIR}/scratch.txt`, "orphan dir");
    write(`uploads/user-1/${DEAD_SESSION_DIR}/shot.png`, "png");
    // Dangling rows referencing the deleted session.
    db.sqlite
      .prepare(
        `INSERT INTO uploads (id, workspace_id, user_id, session_id, filename, stored_path, mime_type, size_bytes, created_at)
         VALUES ('up-dangling', 'team', 'user-1', '${DEAD_SESSION_DIR}', 'shot.png', 'uploads/user-1/${DEAD_SESSION_DIR}/shot.png', 'image/png', 3, '2026-12-08T00:00:00Z')`,
      )
      .run();
    db.sqlite
      .prepare(
        `INSERT INTO knowledge_feedback (id, workspace_id, playbook_id, session_id, helpful, created_at)
         VALUES ('fb-dangling', 'team', 'kb-x', '${DEAD_SESSION_DIR}', 1, '2026-12-08T00:00:00Z')`,
      )
      .run();
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("classifies orphans by session_file/cwd, never by file-name id vs row id", () => {
    const report = scanOrphans(db, dir);

    const paths = (items: { displayPath: string }[]) => items.map((entry) => entry.displayPath);
    // The uuid7 file name must NOT make the live transcript look orphaned.
    expect(paths(report.sessionFiles)).toEqual([ORPHAN_FILE]);
    // `default` is a shared cwd; the row-key dir is the new-layout session dir.
    expect(paths(report.workspaceDirs)).toEqual([`workspaces/team/${DEAD_SESSION_DIR}`]);
    expect(paths(report.uploadDirs)).toEqual([`uploads/user-1/${DEAD_SESSION_DIR}`]);
    expect(report.danglingUploadRows).toBe(1);
    expect(report.danglingFeedbackRows).toBe(1);
  });

  it("removes exactly the orphans and dangling rows, keeps everything owned", () => {
    const result = cleanOrphans(db, dir);

    expect(result.deletedFiles).toBe(1); // orphan transcript
    expect(result.deletedDirs).toBe(2); // orphan workspace dir + orphan uploads dir
    expect(result.danglingUploadRows).toBe(1);
    expect(result.danglingFeedbackRows).toBe(1);

    expect(existsSync(join(dir, ORPHAN_FILE))).toBe(false);
    expect(existsSync(join(dir, "workspaces/team", DEAD_SESSION_DIR))).toBe(false);
    expect(existsSync(join(dir, "uploads/user-1", DEAD_SESSION_DIR))).toBe(false);

    // Owned data untouched.
    expect(existsSync(join(dir, LIVE_FILE))).toBe(true);
    expect(existsSync(join(dir, "workspaces/team/default"))).toBe(true);
    expect(existsSync(join(dir, "workspaces/team", LIVE_ROW_ID))).toBe(true);

    const danglingUploads = db.sqlite
      .prepare("SELECT COUNT(*) AS c FROM uploads WHERE session_id = ?")
      .get(DEAD_SESSION_DIR) as { c: number };
    expect(danglingUploads.c).toBe(0);
    const danglingFeedback = db.sqlite
      .prepare("SELECT COUNT(*) AS c FROM knowledge_feedback WHERE session_id = ?")
      .get(DEAD_SESSION_DIR) as { c: number };
    expect(danglingFeedback.c).toBe(0);

    // Idempotent: a second pass finds nothing.
    const second = scanOrphans(db, dir);
    expect(second.sessionFiles).toHaveLength(0);
    expect(second.workspaceDirs).toHaveLength(0);
    expect(second.uploadDirs).toHaveLength(0);
  });
});
