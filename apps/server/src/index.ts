import { createApp } from "./app.ts";

const instance = await createApp();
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
