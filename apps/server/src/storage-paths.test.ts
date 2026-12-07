import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase } from "@workbench/database";
import {
  migrateStoredPaths,
  resolveStoredPath,
  rewriteSessionPathReferences,
  toStoredPath,
} from "./storage-paths.ts";

describe("storage paths", () => {
  it("stores data-root-relative POSIX paths and resolves them against the current root", () => {
    expect(toStoredPath("/srv/data", "/srv/data/sessions/team/a.jsonl")).toBe("sessions/team/a.jsonl");
    expect(toStoredPath("/srv/data", "/Users/old/app/data/uploads/u/s/f.png")).toBe("uploads/u/s/f.png");
    expect(toStoredPath("/srv/data", "workspaces/team/s1")).toBe("workspaces/team/s1");
    expect(toStoredPath("/srv/data", "workspaces\\team\\s1")).toBe("workspaces/team/s1");
    expect(toStoredPath("/srv/data", "/opt/other/file")).toBe("/opt/other/file");

    expect(resolveStoredPath("/srv/data", "sessions/team/a.jsonl")).toBe("/srv/data/sessions/team/a.jsonl");
    expect(resolveStoredPath("/srv/data", "/tmp/a.jsonl")).toBe("/tmp/a.jsonl");
    expect(resolveStoredPath("/srv/data", null)).toBeNull();
  });

  it("migrates legacy absolute paths in SQLite and is idempotent", () => {
    const dir = mkdtempSync(join(tmpdir(), "workbench-paths-test-"));
    const database = createDatabase({ file: join(dir, "test.db") });
    try {
      const now = new Date().toISOString();
      database.sqlite.prepare("INSERT INTO workspaces (id, name, created_at) VALUES ('team', 'Team', ?)").run(now);
      database.sqlite
        .prepare(
          "INSERT INTO agent_sessions (id, workspace_id, cwd, session_file, created_at, updated_at) VALUES ('s1', 'team', ?, ?, ?, ?)",
        )
        .run(
          "/Users/old/app/data/workspaces/team/s1",
          "/Users/old/app/data/sessions/team/a.jsonl",
          now,
          now,
        );
      database.sqlite
        .prepare(
          "INSERT INTO uploads (id, workspace_id, user_id, filename, stored_path, mime_type, size_bytes, created_at) VALUES ('u1', 'team', 'user1', 'f.png', ?, 'image/png', 3, ?)",
        )
        .run("/Users/old/app/data/uploads/user1/s1/u1-f.png", now);

      const first = migrateStoredPaths(database, join(dir, "data"));
      expect(first).toMatchObject({ sessions: 1, uploads: 1, unresolved: [] });

      const session = database.sqlite
        .prepare("SELECT session_file, cwd FROM agent_sessions WHERE id = 's1'")
        .get() as { session_file: string; cwd: string };
      expect(session.session_file).toBe("sessions/team/a.jsonl");
      expect(session.cwd).toBe("workspaces/team/s1");
      const upload = database.sqlite
        .prepare("SELECT stored_path FROM uploads WHERE id = 'u1'")
        .get() as { stored_path: string };
      expect(upload.stored_path).toBe("uploads/user1/s1/u1-f.png");

      const second = migrateStoredPaths(database, join(dir, "data"));
      expect(second).toMatchObject({ sessions: 0, uploads: 0 });
    } finally {
      database.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rewrites old skill/data roots inside Pi session JSONL", () => {
    const dir = mkdtempSync(join(tmpdir(), "workbench-session-paths-test-"));
    const database = createDatabase({ file: join(dir, "test.db") });
    try {
      const now = new Date().toISOString();
      const sessionFile = join(dir, "data", "sessions", "team", "a.jsonl");
      mkdirSync(join(dir, "data", "sessions", "team"), { recursive: true });
      writeFileSync(
        sessionFile,
        [
          JSON.stringify({ type: "session", cwd: "/Users/old/app/data/workspaces/team/s1" }),
          JSON.stringify({
            type: "message",
            message: {
              role: "system",
              sections: {
                skills:
                  "<location>/Users/old/app/resources/skills/playbook-distill/SKILL.md</location>",
              },
            },
          }),
        ].join("\n") + "\n",
      );
      database.sqlite.prepare("INSERT INTO workspaces (id, name, created_at) VALUES ('team', 'Team', ?)").run(now);
      database.sqlite
        .prepare(
          "INSERT INTO agent_sessions (id, workspace_id, cwd, session_file, created_at, updated_at) VALUES ('s1', 'team', 'workspaces/team/s1', 'sessions/team/a.jsonl', ?, ?)",
        )
        .run(now, now);

      const first = rewriteSessionPathReferences(database, {
        dataRoot: join(dir, "data"),
        skillsRoot: join(dir, "resources", "skills"),
      });
      expect(first).toMatchObject({ files: 1, changed: 1, warnings: [] });
      const content = readFileSync(sessionFile, "utf8");
      expect(content).toContain(`${dir}/resources/skills/playbook-distill/SKILL.md`);
      expect(content).toContain(`${dir}/data/workspaces/team/s1`);
      expect(content).not.toContain("/Users/old");

      const second = rewriteSessionPathReferences(database, {
        dataRoot: join(dir, "data"),
        skillsRoot: join(dir, "resources", "skills"),
      });
      expect(second).toMatchObject({ files: 1, changed: 0 });
      expect(existsSync(join(dir, "resources", "skills"))).toBe(false);
    } finally {
      database.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
