import { existsSync, readdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import type { WorkbenchDatabase } from "@workbench/database";
import { normalizeStoredPath } from "./storage-paths.ts";

/**
 * Orphan detection. The authoritative link between a session and its files is the
 * database — `agent_sessions.session_file` for the transcript and `cwd` for the
 * working directory. Nothing is ever inferred from file names: a JSONL whose name
 * embeds a Pi-side session id (uuid7) has **no** relation to `agent_sessions.id`
 * (the app's row key, uuid4), and conflating the two once deleted 15 live
 * transcripts (2026-12-08 incident).
 */
export interface OrphanItem {
  /** Absolute path on disk. */
  path: string;
  /** Path relative to the data root (stable display value). */
  displayPath: string;
  sizeBytes: number;
  files: number;
}

export interface OrphanReport {
  sessionFiles: OrphanItem[];
  workspaceDirs: OrphanItem[];
  uploadDirs: OrphanItem[];
  /** `uploads` rows pointing at sessions that no longer exist. */
  danglingUploadRows: number;
  /** `knowledge_feedback` rows pointing at sessions that no longer exist. */
  danglingFeedbackRows: number;
}

function item(dataRoot: string, absolute: string): OrphanItem {
  let sizeBytes = 0;
  let files = 0;
  if (existsSync(absolute)) {
    const stat = statSync(absolute);
    if (stat.isFile()) {
      sizeBytes = stat.size;
      files = 1;
    } else {
      const walk = (dir: string): void => {
        for (const entry of readdirSync(dir)) {
          const child = resolve(dir, entry);
          const childStat = statSync(child);
          if (childStat.isDirectory()) walk(child);
          else {
            sizeBytes += childStat.size;
            files += 1;
          }
        }
      };
      walk(absolute);
    }
  }
  const root = resolve(dataRoot).replace(/[\\/]+$/, "");
  const displayPath = resolve(absolute).startsWith(`${root}/`)
    ? resolve(absolute).slice(root.length + 1)
    : absolute;
  return { path: absolute, displayPath, sizeBytes, files };
}

function childDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((entry) => resolve(dir, entry))
    .filter((entry) => statSync(entry).isDirectory());
}

export function scanOrphans(database: WorkbenchDatabase, dataRoot: string): OrphanReport {
  const root = resolve(dataRoot);
  const rows = database.sqlite
    .prepare("SELECT id, workspace_id, session_file, cwd FROM agent_sessions")
    .all() as Array<{ id: string; workspace_id: string; session_file: string | null; cwd: string | null }>;

  /** Absolute transcript paths the database still owns. */
  const ownedFiles = new Set<string>();
  /** Absolute working directories the database still owns. */
  const ownedDirs = new Set<string>();
  const liveSessionIds = new Set<string>();

  for (const row of rows) {
    liveSessionIds.add(row.id);
    const file = row.session_file ? resolve(root, normalizeStoredPath(row.session_file)) : null;
    if (file) ownedFiles.add(file);
    // `cwd` IS the owned working directory (shared dirs like
    // `workspaces/<wid>/default` must be protected, not their parent).
    const cwd = row.cwd ? resolve(root, normalizeStoredPath(row.cwd)) : null;
    if (cwd) ownedDirs.add(cwd);
    // New sessions also use `workspaces/<wid>/<sessionId>` (see session-cleanup.ts).
    ownedDirs.add(resolve(root, "workspaces", row.workspace_id, row.id));
  }

  const sessionFiles: OrphanItem[] = [];
  for (const workspaceId of ["default", "team"]) {
    const dir = resolve(root, "sessions", workspaceId);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir)) {
      const file = resolve(dir, entry);
      if (!statSync(file).isFile() || !entry.endsWith(".jsonl")) continue;
      if (!ownedFiles.has(file)) sessionFiles.push(item(root, file));
    }
  }

  const workspaceRoot = resolve(root, "workspaces");
  const workspaceDirs: OrphanItem[] = [];
  for (const dir of childDirs(workspaceRoot)) {
    for (const child of childDirs(dir)) {
      if (!ownedDirs.has(child)) workspaceDirs.push(item(root, child));
    }
  }

  const uploadRoot = resolve(root, "uploads");
  const uploadDirs: OrphanItem[] = [];
  for (const userDir of childDirs(uploadRoot)) {
    for (const child of childDirs(userDir)) {
      // Upload directories are named after the session id; a name that is not a
      // live session id (and has no rows either) belongs to a deleted session.
      if (!liveSessionIds.has(child.split(/[\\/]/).pop() ?? "")) uploadDirs.push(item(root, child));
    }
  }

  const liveIds = [...liveSessionIds];
  const countDangling = (table: string): number => {
    if (liveIds.length === 0) {
      return (
        database.sqlite.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE session_id IS NOT NULL`).get() as { c: number }
      ).c;
    }
    return (
      database.sqlite
        .prepare(
          `SELECT COUNT(*) AS c FROM ${table} WHERE session_id IS NOT NULL AND session_id NOT IN (${liveIds.map(() => "?").join(",")})`,
        )
        .get(...liveIds) as { c: number }
    ).c;
  };

  return {
    sessionFiles,
    workspaceDirs,
    uploadDirs,
    danglingUploadRows: countDangling("uploads"),
    danglingFeedbackRows: countDangling("knowledge_feedback"),
  };
}

export interface CleanupResult {
  deletedFiles: number;
  deletedDirs: number;
  freedBytes: number;
  danglingUploadRows: number;
  danglingFeedbackRows: number;
}

/**
 * Re-scan and remove everything currently considered orphan. Re-running the scan
 * (instead of trusting a client-supplied list) keeps the delete path and the report
 * from drifting apart.
 */
export function cleanOrphans(database: WorkbenchDatabase, dataRoot: string): CleanupResult {
  const report = scanOrphans(database, dataRoot);
  const result: CleanupResult = {
    deletedFiles: 0,
    deletedDirs: 0,
    freedBytes: 0,
    danglingUploadRows: 0,
    danglingFeedbackRows: 0,
  };

  for (const group of [report.sessionFiles, report.workspaceDirs, report.uploadDirs]) {
    for (const entry of group) {
      if (!existsSync(entry.path)) continue;
      const stat = statSync(entry.path);
      if (stat.isFile()) {
        unlinkSync(entry.path);
        result.deletedFiles += 1;
      } else {
        rmSync(entry.path, { recursive: true, force: true });
        result.deletedDirs += 1;
      }
      result.freedBytes += entry.sizeBytes;
    }
  }

  const rows = database.sqlite
    .prepare("SELECT id, workspace_id, session_file, cwd FROM agent_sessions")
    .all() as Array<{ id: string; workspace_id: string; session_file: string | null; cwd: string | null }>;
  const liveIds = rows.map((row) => row.id);
  if (liveIds.length > 0) {
    const placeholders = liveIds.map(() => "?").join(",");
    const uploadsResult = database.sqlite
      .prepare(`DELETE FROM uploads WHERE session_id IS NOT NULL AND session_id NOT IN (${placeholders})`)
      .run(...liveIds);
    const feedbackResult = database.sqlite
      .prepare(`DELETE FROM knowledge_feedback WHERE session_id IS NOT NULL AND session_id NOT IN (${placeholders})`)
      .run(...liveIds);
    result.danglingUploadRows = uploadsResult.changes;
    result.danglingFeedbackRows = feedbackResult.changes;
  }

  return result;
}
