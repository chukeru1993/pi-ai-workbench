import { chmodSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { copyFile, cp, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { WorkbenchDatabase } from "@workbench/database";

/**
 * Manual data backup (工作台「数据维护」页触发). Packages the irreplaceable content
 * of `data/` — the SQLite database (consistent copy via the SQLite backup API, safe
 * with WAL), session transcripts, knowledge images, uploads and agent workspace
 * files — into one self-contained folder under `data/backups/`.
 *
 * Deliberately excluded: `logs/` (disposable), `backups/` itself, `secure/` (legacy,
 * runtime-unused). No compression for now: keep the format transparent so a restore
 * is a plain copy-back.
 */

const BACKUP_DIRNAME = "backups";
const PARTS = ["sessions", "knowledge", "uploads", "workspaces"] as const;
const NAME_PATTERN = /^backup-\d{8}-\d{6}/;

export function backupRootFor(dataRoot: string): string {
  return resolve(dataRoot, BACKUP_DIRNAME);
}

export interface BackupPartStats {
  files: number;
  sizeBytes: number;
}

export interface BackupEntry {
  /** Folder name inside `data/backups/`, e.g. `backup-20261208-203000`. */
  name: string;
  createdAt: string;
  sizeBytes: number;
  databaseSizeBytes: number;
  parts: Record<(typeof PARTS)[number], BackupPartStats>;
}

function walkStats(dir: string): BackupPartStats {
  let files = 0;
  let sizeBytes = 0;
  const walk = (current: string): void => {
    for (const entry of readdirSync(current)) {
      const child = join(current, entry);
      const info = statSync(child);
      if (info.isDirectory()) walk(child);
      else {
        files += 1;
        sizeBytes += info.size;
      }
    }
  };
  if (existsSync(dir)) walk(dir);
  return { files, sizeBytes };
}

function localStamp(date = new Date()): string {
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export async function createBackup(database: WorkbenchDatabase, dataRoot: string): Promise<BackupEntry> {
  const backupRoot = backupRootFor(dataRoot);
  await mkdir(backupRoot, { recursive: true });

  // Same-second runs (e.g. retries) must not overwrite each other.
  let name = `backup-${localStamp()}`;
  let target = resolve(backupRoot, name);
  for (let suffix = 2; existsSync(target); suffix += 1) {
    name = `backup-${localStamp()}-${suffix}`;
    target = resolve(backupRoot, name);
  }
  await mkdir(target, { recursive: true });

  // Consistent snapshot of the database (works with WAL journal mode).
  const databaseTarget = join(target, "workbench.db");
  await database.sqlite.backup(databaseTarget);
  const databaseSizeBytes = statSync(databaseTarget).size;

  // DB connection passwords are encrypted with this key. Without it a restore
  // cannot decrypt existing db_connections rows, so it is part of the backup.
  const keySource = join(dataRoot, ".db-connection-key");
  let databaseKeySizeBytes = 0;
  const databaseKeyIncluded = existsSync(keySource);
  if (databaseKeyIncluded) {
    const keyTarget = join(target, ".db-connection-key");
    await copyFile(keySource, keyTarget);
    chmodSync(keyTarget, 0o600);
    databaseKeySizeBytes = statSync(keyTarget).size;
  }

  const parts = {} as Record<(typeof PARTS)[number], BackupPartStats>;
  for (const part of PARTS) {
    const source = resolve(dataRoot, part);
    const stats = walkStats(source);
    parts[part] = stats;
    if (stats.files > 0) {
      await cp(source, join(target, part), { recursive: true });
    }
  }

  const manifest = {
    createdAt: new Date().toISOString(),
    databaseSizeBytes,
    databaseKeyIncluded,
    databaseKeySizeBytes,
    parts,
    notes:
      "Restore = stop the server, copy these folders and .db-connection-key (if present) over data/, restart.",
  };
  writeFileSync(join(target, "manifest.json"), JSON.stringify(manifest, null, 2));

  const sizeBytes =
    databaseSizeBytes +
    databaseKeySizeBytes +
    Object.values(parts).reduce((sum, part) => sum + part.sizeBytes, 0);
  return { name, createdAt: manifest.createdAt, sizeBytes, databaseSizeBytes, parts };
}

export async function listBackups(dataRoot: string): Promise<BackupEntry[]> {
  const backupRoot = backupRootFor(dataRoot);
  if (!existsSync(backupRoot)) return [];
  const entries: BackupEntry[] = [];
  for (const name of readdirSync(backupRoot).sort().reverse()) {
    if (!NAME_PATTERN.test(name)) continue;
    const dir = resolve(backupRoot, name);
    if (!statSync(dir).isDirectory()) continue;
    const manifestPath = join(dir, "manifest.json");
    if (existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
          createdAt: string;
          databaseSizeBytes: number;
          databaseKeySizeBytes?: number;
          parts: Record<string, BackupPartStats>;
        };
        const parts = {} as Record<(typeof PARTS)[number], BackupPartStats>;
        for (const part of PARTS) parts[part] = manifest.parts?.[part] ?? { files: 0, sizeBytes: 0 };
        const sizeBytes =
          manifest.databaseSizeBytes +
          (manifest.databaseKeySizeBytes ?? 0) +
          Object.values(parts).reduce((sum, part) => sum + part.sizeBytes, 0);
        entries.push({
          name,
          createdAt: manifest.createdAt,
          sizeBytes,
          databaseSizeBytes: manifest.databaseSizeBytes,
          parts,
        });
        continue;
      } catch {
        // Corrupt manifest: fall through to recomputing from disk.
      }
    }
    const parts = {} as Record<(typeof PARTS)[number], BackupPartStats>;
    for (const part of PARTS) parts[part] = walkStats(join(dir, part));
    const databaseSizeBytes = existsSync(join(dir, "workbench.db"))
      ? statSync(join(dir, "workbench.db")).size
      : 0;
    const keyPath = join(dir, ".db-connection-key");
    const databaseKeySizeBytes = existsSync(keyPath) ? statSync(keyPath).size : 0;
    const sizeBytes =
      databaseSizeBytes +
      databaseKeySizeBytes +
      Object.values(parts).reduce((sum, part) => sum + part.sizeBytes, 0);
    entries.push({
      name,
      createdAt: `${name.slice(7, 11)}-${name.slice(11, 13)}-${name.slice(13, 15)}`,
      sizeBytes,
      databaseSizeBytes,
      parts,
    });
  }
  return entries;
}

export { BACKUP_DIRNAME, PARTS };
