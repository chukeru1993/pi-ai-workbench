import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { createDatabase } from "./client.ts";

/**
 * Versioned migration runner. Each *.sql file under migrations/ is applied once,
 * tracked in __migrations. Safe to re-run. CLI: pnpm --filter @workbench/database migrate
 */
export function runMigrations(file?: string): string[] {
  const instance = createDatabase({ file, autoMigrate: false });
  const applied: string[] = [];
  try {
    instance.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS __migrations (
        version TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);
    // migrations/ lives one level above src/ (source) or dist/ (build).
    const candidates = [
      resolve(import.meta.dirname, "../migrations"),
      resolve(import.meta.dirname, "../../migrations"),
    ];
    const dir = candidates.find((candidate) => {
      try { return readdirSync(candidate).some((f) => f.endsWith(".sql")); } catch { return false; }
    });
    if (!dir) throw new Error("migrations directory not found");
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    for (const filename of files) {
      const version = filename.replace(/\.sql$/, "");
      const exists = instance.sqlite.prepare("SELECT 1 FROM __migrations WHERE version = ?").get(version);
      if (exists) continue;
      const sql = readFileSync(resolve(dir, filename), "utf-8");
      try {
        instance.sqlite.exec(sql);
      } catch (error) {
        // bootstrapSchema() applies the same incremental columns on every server
        // start, so a database that has been bootstrapped already satisfies these
        // migrations. SQLite has no "ADD COLUMN IF NOT EXISTS"; treat the duplicate
        // as already-applied and record the version instead of failing the run.
        if (!String(error).includes("duplicate column name")) throw error;
        console.warn(`[database] ${version}: columns already present (bootstrapped database), marked applied`);
      }
      instance.sqlite.prepare("INSERT INTO __migrations (version, applied_at) VALUES (?, ?)").run(version, new Date().toISOString());
      applied.push(version);
    }
  } finally {
    instance.close();
  }
  return applied;
}

// Run as CLI when invoked directly.
if (process.argv[1]?.endsWith("migrate.ts") || process.argv[1]?.endsWith("migrate.js")) {
  const applied = runMigrations();
  console.log(`[database] migrations applied: ${applied.length ? applied.join(", ") : "(none, already current)"}`);
}
