import { readFileSync } from "node:fs";

/** Application version comes from apps/server/package.json (dist/../package.json). */
export const APP_VERSION = (() => {
  try {
    const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version?: string;
    };
    return packageJson.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
})();
