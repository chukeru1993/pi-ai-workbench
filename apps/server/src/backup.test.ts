import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, type WorkbenchDatabase } from "@workbench/database";
import { createBackup, listBackups, backupRootFor } from "./backup.ts";

describe("backup (数据维护页)", () => {
  let dir: string;
  let db: WorkbenchDatabase;
  const PI_SESSION_ID = "01a254f3-39c2-75ef-9860-c0bfd9fd5190"; // uuid7 in the file name
  const ROW_ID = "1838804a-e832-495a-9e04-a73113da0f8f"; // app row key (uuid4)

  const write = (relative: string, content = "x"): void => {
    const absolute = join(dir, relative);
    mkdirSync(join(absolute, ".."), { recursive: true });
    writeFileSync(absolute, content);
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "workbench-backup-test-"));
    db = createDatabase({ file: join(dir, "workbench.db") });
    db.sqlite
      .prepare("INSERT INTO workspaces (id, name, created_at) VALUES ('team', 'Team', '2026-12-08T00:00:00Z')")
      .run();
    db.sqlite
      .prepare(
        `INSERT INTO agent_sessions (id, workspace_id, session_file, cwd, status, created_at, updated_at)
         VALUES (?, 'team', ?, ?, 'completed', '2026-12-08T00:00:00Z', '2026-12-08T00:00:00Z')`,
      )
      .run(ROW_ID, `sessions/team/2026-12-08T09-19-15-908Z_${PI_SESSION_ID}.jsonl`, "workspaces/team/default");
    write(`sessions/team/2026-12-08T09-19-15-908Z_${PI_SESSION_ID}.jsonl`, "transcript");
    write("knowledge/kb-x/01-1.png", "png");
    write("uploads/user-1/sess-1/shot.png", "png");
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("creates a self-contained backup folder with db, parts and manifest", async () => {
    write(".db-connection-key", "secret-key");
    const entry = await createBackup(db, dir);

    expect(entry.name).toMatch(/^backup-\d{8}-\d{6}$/);
    const folder = join(backupRootFor(dir), entry.name);
    expect(existsSync(join(folder, "workbench.db"))).toBe(true);
    expect(existsSync(join(folder, "sessions/team", `2026-12-08T09-19-15-908Z_${PI_SESSION_ID}.jsonl`))).toBe(true);
    expect(existsSync(join(folder, "knowledge/kb-x/01-1.png"))).toBe(true);
    expect(existsSync(join(folder, "manifest.json"))).toBe(true);
    const backupKey = join(folder, ".db-connection-key");
    expect(existsSync(backupKey)).toBe(true);
    expect(statSync(backupKey).mode & 0o777).toBe(0o600);

    // The copied database is a real, queryable snapshot (consistent-copy, not a file clone).
    const { createDatabase: reopen } = await import("@workbench/database");
    const restored = reopen({ file: join(folder, "workbench.db") });
    const rows = restored.sqlite.prepare("SELECT COUNT(*) AS c FROM agent_sessions WHERE id = ?").get(ROW_ID) as { c: number };
    expect(rows.c).toBe(1);
    restored.close();

    const listing = await listBackups(dir);
    expect(listing).toHaveLength(1);
    expect(listing[0].name).toBe(entry.name);
    expect(listing[0].parts.sessions.files).toBe(1);
    expect(listing[0].parts.knowledge.sizeBytes).toBeGreaterThan(0);
    expect(listing[0].sizeBytes).toBeGreaterThan(0);
  });

  it("keeps separate folders for consecutive backups and skips non-backup entries", async () => {
    const first = await createBackup(db, dir);
    const second = await createBackup(db, dir);
    expect(first.name).not.toBe(second.name);

    // Stray files/dirs inside data/backups must not appear in the listing.
    writeFileSync(join(backupRootFor(dir), "notes.txt"), "not a backup");
    mkdirSync(join(backupRootFor(dir), "tmp"), { recursive: true });

    const listing = await listBackups(dir);
    expect(listing.map((entry) => entry.name).sort()).toEqual([first.name, second.name].sort());
    expect(readdirSync(backupRootFor(dir))).toContain("notes.txt");
  });
});
