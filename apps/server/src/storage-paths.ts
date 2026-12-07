import { isAbsolute, resolve } from "node:path";
import type { WorkbenchDatabase } from "@workbench/database";

/**
 * Persistent paths (session JSONL, per-session cwd, upload files) are stored
 * relative to WORKBENCH_DATA_ROOT so the whole data directory can be copied to
 * another folder/machine. Legacy databases containing absolute paths are
 * normalized on startup where the old data directory can be recognized.
 */

const DATA_SUBDIR_RE = /\/data\/(sessions|workspaces|uploads)\/(.+)$/;

/** Normalize separators so values are portable between Windows and POSIX. */
export function normalizeStoredPath(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
}

/** Convert an absolute path to a data-root-relative POSIX path when possible. */
export function toStoredPath(dataRoot: string, value: string): string {
  if (!value) return value;
  const normalized = normalizeStoredPath(value);
  if (!isAbsolute(value)) return normalized.replace(/^\.\/+/, "");

  const root = normalizeStoredPath(dataRoot).replace(/\/+$/, "");
  if (normalized === root) return "";
  if (normalized.startsWith(`${root}/`)) return normalized.slice(root.length + 1);

  // Legacy DB copied from another folder/machine: salvage the known data subdirectory.
  const match = normalized.match(DATA_SUBDIR_RE);
  return match ? `${match[1]}/${match[2]}` : normalized;
}

/** Resolve a DB-stored path against the current data root. */
export function resolveStoredPath(dataRoot: string, stored: string | null | undefined): string | null {
  if (!stored) return null;
  return isAbsolute(stored) ? stored : resolve(dataRoot, stored);
}

export interface StoredPathMigrationResult {
  sessions: number;
  uploads: number;
  unresolved: string[];
}

/** Idempotent startup migration: absolute legacy paths -> data-root-relative paths. */
export function migrateStoredPaths(database: WorkbenchDatabase, dataRoot: string): StoredPathMigrationResult {
  const sessionRows = database.sqlite
    .prepare("SELECT id, session_file, cwd FROM agent_sessions")
    .all() as Array<{ id: string; session_file: string | null; cwd: string }>;
  const uploadRows = database.sqlite
    .prepare("SELECT id, stored_path FROM uploads")
    .all() as Array<{ id: string; stored_path: string }>;
  const updateSession = database.sqlite.prepare(
    "UPDATE agent_sessions SET session_file = ?, cwd = ? WHERE id = ?",
  );
  const updateUpload = database.sqlite.prepare("UPDATE uploads SET stored_path = ? WHERE id = ?");

  const result: StoredPathMigrationResult = { sessions: 0, uploads: 0, unresolved: [] };
  const migrate = database.sqlite.transaction(() => {
    for (const row of sessionRows) {
      const sessionFile = row.session_file ? toStoredPath(dataRoot, row.session_file) : null;
      const cwd = row.cwd ? toStoredPath(dataRoot, row.cwd) : row.cwd;
      if (sessionFile && isAbsolute(sessionFile)) result.unresolved.push(`session ${row.id}: ${sessionFile}`);
      if (cwd && isAbsolute(cwd)) result.unresolved.push(`session ${row.id} cwd: ${cwd}`);
      if (sessionFile !== row.session_file || cwd !== row.cwd) {
        updateSession.run(sessionFile, cwd, row.id);
        result.sessions += 1;
      }
    }
    for (const row of uploadRows) {
      const storedPath = toStoredPath(dataRoot, row.stored_path);
      if (isAbsolute(storedPath)) result.unresolved.push(`upload ${row.id}: ${storedPath}`);
      if (storedPath !== row.stored_path) {
        updateUpload.run(storedPath, row.id);
        result.uploads += 1;
      }
    }
  });
  migrate();
  return result;
}
