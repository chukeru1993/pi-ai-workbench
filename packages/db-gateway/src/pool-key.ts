import { createHash } from "node:crypto";
import type { DbConnectionConfig } from "./types.ts";

/**
 * Prefer the stable connection id so config edits can explicitly close the old
 * pool. Configs without an id (tests/manual calls) get a credential-aware hash.
 */
export function connectionPoolKey(config: DbConnectionConfig): string {
  if (config.connectionId) return `id:${config.connectionId}`;
  return createHash("sha256")
    .update(
      JSON.stringify({
        kind: config.kind,
        host: config.host,
        port: config.port,
        databaseName: config.databaseName,
        username: config.username,
        password: config.password,
        options: config.options,
      }),
    )
    .digest("hex");
}
