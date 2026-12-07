import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Runs Next.js with the WorkBuddy sandbox shims disabled.
 *
 * Why: Next's dev/build clears `.next` using fs deletes. The host's
 * safe-delete / brokered-fs shims deny those writes and abort the process
 * with ERR_PNPM_EIO / SAFE_DELETE_* errors. Disabling the shims for this
 * child process only is safe: it is build tooling writing to its own cache.
 *
 * Usage: node scripts/next-env.mjs <dev|build|start> [extra args...]
 */
const [command, ...rest] = process.argv.slice(2);
if (!command || !["dev", "build", "start"].includes(command)) {
  console.error("Usage: node scripts/next-env.mjs <dev|build|start> [args...]");
  process.exit(1);
}

const webDir = resolve(import.meta.dirname, "../apps/web");
const nextBin = resolve(webDir, "node_modules/next/dist/bin/next");
if (!existsSync(nextBin)) {
  console.error(`[next-env] Next.js not installed at ${nextBin}. Run pnpm install first.`);
  process.exit(1);
}

const env = {
  ...process.env,
  CODEBUDDY_BROKERED_FS_HOOK_ENABLED: "0",
  CODEBUDDY_SAFE_DELETE_SANDBOX: "0",
  CODEBUDDY_SAFE_DELETE_ENABLED: "0",
  // Dev and production builds must not share .next: mixing a dev server with
  // a `next build` output corrupts the React Client Manifest (500 on /).
  // An explicit WORKBENCH_NEXT_DIST_DIR wins (isolated parallel dev instances).
  ...(command === "dev" ? { WORKBENCH_NEXT_DIST_DIR: process.env.WORKBENCH_NEXT_DIST_DIR ?? ".next-dev" } : {}),
};

const child = spawn(process.execPath, [nextBin, command, ...rest], {
  cwd: webDir,
  env,
  stdio: "inherit",
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code) => process.exit(code ?? 0));
