import { existsSync, readFileSync, writeFileSync } from "node:fs";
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

export interface SessionPathRewriteResult {
  files: number;
  changed: number;
  warnings: string[];
}

function walkStrings(value: unknown, visit: (text: string) => void): void {
  if (typeof value === "string") {
    visit(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) walkStrings(item, visit);
    return;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) walkStrings(item, visit);
  }
}

function replaceRoot(text: string, oldRoot: string, newRoot: string): string {
  let next = text;
  for (const variant of new Set([oldRoot, oldRoot.replace(/\//g, "\\")])) {
    const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Require a path boundary before the old root so a mangled drive prefix like
    // "E:\Users\..." is not turned into "E:E:/...". Backticks/punctuation before
    // a path in prose are allowed.
    const boundary = new RegExp(`(^|[^A-Za-z0-9:/\\\\])${escaped}(?=[/\\\\\\s"'<>)]|$)`, "g");
    next = next.replace(boundary, (_match, lead: string) => `${lead}${newRoot}`);
  }
  return next;
}

function rewriteStrings(value: unknown, pairs: Array<[string, string]>, state: { changed: boolean }): unknown {
  if (typeof value === "string") {
    if (value.length > 200_000) return value;
    let next = value;
    for (const [oldRoot, newRoot] of pairs) {
      const replaced = replaceRoot(next, oldRoot, newRoot);
      if (replaced !== next) {
        next = replaced;
        state.changed = true;
      }
    }
    return next;
  }
  if (Array.isArray(value)) return value.map((item) => rewriteStrings(item, pairs, state));
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) record[key] = rewriteStrings(record[key], pairs, state);
    return record;
  }
  return value;
}

/**
 * Pi stores the full system prompt in each session JSONL. When data is copied
 * from another machine/folder, skill `<location>` tags and historical paths
 * still point at the old root. Rewrite those references to the current
 * deployment roots so resumed sessions read the right files.
 */
export function rewriteSessionPathReferences(
  database: WorkbenchDatabase,
  options: { dataRoot: string; skillsRoot: string },
): SessionPathRewriteResult {
  const newDataRoot = normalizeStoredPath(options.dataRoot).replace(/\/+$/, "");
  const newProjectRoot = normalizeStoredPath(resolve(options.skillsRoot, "../..")).replace(/\/+$/, "");
  const rows = database.sqlite
    .prepare("SELECT session_file FROM agent_sessions WHERE session_file IS NOT NULL")
    .all() as Array<{ session_file: string }>;
  const result: SessionPathRewriteResult = { files: 0, changed: 0, warnings: [] };

  for (const row of rows) {
    const file = resolveStoredPath(options.dataRoot, row.session_file);
    if (!file || !existsSync(file)) continue;
    result.files += 1;
    try {
      const content = readFileSync(file, "utf8");
      const lines = content.split("\n");
      const parsed = lines.map((line) => {
        if (!line.trim()) return null;
        try {
          return JSON.parse(line) as unknown;
        } catch {
          return null;
        }
      });

      const projectRoots = new Set<string>();
      const dataRoots = new Set<string>();
      for (const value of parsed) {
        if (value === null) continue;
        walkStrings(value, (text) => {
          if (text.length > 200_000) return;
          const normalized = normalizeStoredPath(text);
          for (const match of normalized.matchAll(
            /((?:\/|[A-Za-z]:\/)[^\s"'<>]*?)\/resources\/skills\//g,
          )) {
            const prefix = match[1].replace(/\/+$/, "");
            if (prefix) projectRoots.add(prefix);
          }
          for (const match of normalized.matchAll(
            /((?:\/|[A-Za-z]:\/)[^\s"'<>]*?)\/data\/(?:sessions|workspaces|uploads)\//g,
          )) {
            const prefix = match[1].replace(/\/+$/, "");
            if (prefix) dataRoots.add(`${prefix}/data`);
          }
        });
      }

      const pairs: Array<[string, string]> = [];
      if (newDataRoot) {
        for (const oldRoot of dataRoots) {
          if (oldRoot && oldRoot !== newDataRoot) pairs.push([oldRoot, newDataRoot]);
        }
      }
      if (newProjectRoot) {
        for (const oldRoot of projectRoots) {
          if (oldRoot && oldRoot !== newProjectRoot) pairs.push([oldRoot, newProjectRoot]);
        }
      }
      if (pairs.length === 0) continue;
      pairs.sort((left, right) => right[0].length - left[0].length);

      const state = { changed: false };
      const nextLines = lines.map((line, index) => {
        const value = parsed[index];
        return value === null ? line : JSON.stringify(rewriteStrings(value, pairs, state));
      });
      if (state.changed) {
        writeFileSync(file, nextLines.join("\n"));
        result.changed += 1;
      }
    } catch (error) {
      result.warnings.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return result;
}
