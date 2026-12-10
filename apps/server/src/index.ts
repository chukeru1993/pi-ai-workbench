import { createApp } from "./app.ts";
import { cleanupOldDbQueryAudits } from "./db-audit-cleanup.ts";
import { migrateStoredPaths, rewriteSessionPathReferences } from "./storage-paths.ts";

const instance = await createApp();
try {
  const removedAudits = cleanupOldDbQueryAudits(instance.database);
  if (removedAudits > 0) {
    console.log(`[server] removed ${removedAudits} expired database query audit row(s)`);
  }
} catch (error) {
  console.warn("[server] database query audit cleanup failed", error);
}
const auditCleanupTimer = setInterval(() => {
  try {
    const removed = cleanupOldDbQueryAudits(instance.database);
    if (removed > 0) console.log(`[server] removed ${removed} expired database query audit row(s)`);
  } catch (error) {
    console.warn("[server] database query audit cleanup failed", error);
  }
}, 24 * 60 * 60 * 1000);
auditCleanupTimer.unref();
// Keep stored paths portable: legacy absolute paths -> paths relative to data root.
const migratedPaths = migrateStoredPaths(instance.database, instance.config.dataRoot);
if (migratedPaths.sessions || migratedPaths.uploads) {
  console.log(
    `[server] normalized stored paths to data-root-relative: sessions=${migratedPaths.sessions} uploads=${migratedPaths.uploads}`,
  );
}
if (migratedPaths.unresolved.length > 0) {
  console.warn(
    `[server] ${migratedPaths.unresolved.length} absolute path(s) could not be normalized; copy the matching data files or update them manually:`,
    migratedPaths.unresolved.slice(0, 5),
  );
}
// Pi keeps the system prompt (including skill <location> paths) inside the JSONL.
// Rewrite old deployment roots so resumed sessions read the current files.
const rewrittenSessionPaths = rewriteSessionPathReferences(instance.database, {
  dataRoot: instance.config.dataRoot,
  skillsRoot: instance.config.skillsRoot,
});
if (rewrittenSessionPaths.changed > 0) {
  console.log(
    `[server] rewrote session path references: ${rewrittenSessionPaths.changed}/${rewrittenSessionPaths.files} files`,
  );
}
if (rewrittenSessionPaths.warnings.length > 0) {
  console.warn("[server] could not rewrite some session files:", rewrittenSessionPaths.warnings.slice(0, 5));
}
// M1: seed the first admin on startup (no-op once any admin exists).
const seeded = instance.auth.seedAdmin(instance.config.adminUsername, instance.config.adminPassword);
if (seeded) {
  console.log(`[server] seeded admin account "${seeded.user.username}"`);
  if (seeded.generatedPassword) {
    console.log(`[server] initial admin password: ${seeded.generatedPassword} (change it on first login; set WORKBENCH_ADMIN_PASSWORD to choose your own)`);
  }
}
try {
  await instance.app.listen({ host: instance.config.host, port: instance.config.port });
  console.log(`[server] Workbench API listening on http://${instance.config.host}:${instance.config.port}`);
} catch (error) {
  console.error("[server] failed to start", error);
  await instance.close();
  process.exit(1);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await instance.close();
    process.exit(0);
  });
}
