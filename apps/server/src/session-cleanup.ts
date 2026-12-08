import { existsSync, rmSync, unlinkSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { UploadInfo } from "@workbench/shared";
import { resolveStoredPath } from "./storage-paths.ts";

/** True when `target` stays inside `root` (both resolved, no `..` escape). */
function insideRoot(root: string, target: string): boolean {
  const normalizedRoot = resolve(root).replace(/[\\/]+$/, "");
  return resolve(target).startsWith(`${normalizedRoot}/`);
}

export interface SessionCleanupResult {
  /** Attachment files removed from `data/uploads/`. */
  deletedFiles: number;
  /** Directories removed (uploads session dir, per-session workspace dir). */
  removedDirs: string[];
}

/**
 * Remove every on-disk artifact a session owns. Only paths that resolve inside the
 * data root are touched, and directory names must equal the session id — so a
 * malformed id can never widen the blast radius.
 *
 * Knowledge entries are intentionally untouched: attachments are copied into
 * `data/knowledge/<playbookId>/` when the entry is distilled (and a one-off script
 * backfilled existing entries), so published knowledge outlives its session.
 */
export function deleteSessionFiles(input: {
  dataRoot: string;
  workspaceId: string;
  sessionId: string;
  uploads: UploadInfo[];
}): SessionCleanupResult {
  const { dataRoot, workspaceId, sessionId } = input;
  const result: SessionCleanupResult = { deletedFiles: 0, removedDirs: [] };

  for (const upload of input.uploads) {
    const file = resolveStoredPath(dataRoot, upload.storedPath);
    if (!file || !insideRoot(dataRoot, file) || !existsSync(file)) continue;
    try {
      unlinkSync(file);
      result.deletedFiles += 1;
    } catch (error) {
      console.warn(`[server] could not delete upload file ${file}`, error);
    }
  }

  // Upload directory: `data/uploads/<userId>/<sessionId>`. Derived from the rows we
  // just unlinked, so it matches reality instead of assuming a layout.
  const uploadDirs = new Set(
    input.uploads
      .map((upload) => resolveStoredPath(dataRoot, upload.storedPath))
      .filter((file): file is string => Boolean(file))
      .map((file) => dirname(file)),
  );
  for (const dir of uploadDirs) {
    if (!insideRoot(dataRoot, dir) || !basenameEquals(dir, sessionId) || !existsSync(dir)) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
      result.removedDirs.push(dir);
    } catch (error) {
      console.warn(`[server] could not delete upload dir ${dir}`, error);
    }
  }

  // Per-session agent working directory. `resolve()` collapses `..` segments, so the
  // containment check alone would let `sessionId: ".."` widen the target to
  // `data/workspaces` — the last segment must still be the session id itself.
  const workspaceDir = resolve(dataRoot, "workspaces", workspaceId, sessionId);
  if (insideRoot(dataRoot, workspaceDir) && basenameEquals(workspaceDir, sessionId) && existsSync(workspaceDir)) {
    try {
      rmSync(workspaceDir, { recursive: true, force: true });
      result.removedDirs.push(workspaceDir);
    } catch (error) {
      console.warn(`[server] could not delete workspace dir ${workspaceDir}`, error);
    }
  }

  return result;
}

/** The directory being removed must be named after the session, not its parent. */
function basenameEquals(dir: string, sessionId: string): boolean {
  const parts = resolve(dir).split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] === sessionId;
}
