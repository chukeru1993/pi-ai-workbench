import { Repository, type WorkbenchDatabase } from "@workbench/database";

/** Keep query audit rows for 90 days unless explicitly overridden. */
export const DB_QUERY_AUDIT_RETENTION_DAYS = 90;

/**
 * Delete audit rows older than the retention window. The caller owns the
 * schedule; the server runs this at startup and once per day.
 */
export function cleanupOldDbQueryAudits(
  database: WorkbenchDatabase,
  retentionDays = DB_QUERY_AUDIT_RETENTION_DAYS,
  now = new Date(),
): number {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  return new Repository(database).deleteDbQueryAuditsBefore(cutoff);
}
