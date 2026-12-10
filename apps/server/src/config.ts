import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

export interface ServerConfig {
  host: string;
  port: number;
  dataRoot: string;
  dbFile: string;
  sessionRoot: string;
  workspaceRoot: string;
  /** Isolated attachment storage: <uploadRoot>/<userId>/<sessionId>/. */
  uploadRoot: string;
  /** Imported knowledge images: <knowledgeRoot>/<playbookId>/<file>. */
  knowledgeRoot: string;
  authPath: string;
  modelsPath: string | undefined;
  /** Absolute path to resources/skills (contains skill dirs with SKILL.md). */
  skillsRoot: string;
  /** Absolute path to resources/extensions (contains extension dirs with extension.json). */
  extensionsRoot: string;
  /** Absolute path to the server-side .env file (B3 credential refresh). */
  envFile: string;
  /** Oracle Instant Client directory for thick mode (required by Oracle 11g). */
  oracleClientLibDir: string | undefined;
  defaultWorkspaceId: string;
  defaultWorkspaceName: string;
  /** Single shared workspace in team mode; user isolation is by userId. */
  teamWorkspaceId: string;
  /** Login session lifetime. */
  sessionTtlHours: number;
  /** Seed admin credentials for first startup (password generated when unset). */
  adminUsername: string;
  adminPassword: string | undefined;
  model: { provider: string; modelId: string } | undefined;
  /** Dev-only single-user mode. Must never be exposed to the public internet. */
  devAuth: boolean;
}

export function loadConfig(): ServerConfig {
  // B2: resolve every relative path against the PROJECT ROOT, not process.cwd().
  // The server is launched via `pnpm --filter`, whose cwd is apps/server; using
  // cwd made "data" resolve to apps/server/data while docs/tools assumed root data.
  const projectRoot = resolve(import.meta.dirname, "../../..");
  const fromRoot = (value: string) => resolve(projectRoot, value);
  const dataRoot = fromRoot(process.env.WORKBENCH_DATA_ROOT ?? "data");
  const config: ServerConfig = {
    host: process.env.HOST ?? "127.0.0.1",
    port: Number(process.env.PORT ?? 3001),
    dataRoot,
    dbFile: fromRoot(process.env.WORKBENCH_DB_FILE ?? `${dataRoot}/workbench.db`),
    sessionRoot: `${dataRoot}/sessions`,
    workspaceRoot: `${dataRoot}/workspaces`,
    uploadRoot: `${dataRoot}/uploads`,
    knowledgeRoot: `${dataRoot}/knowledge`,
    authPath: fromRoot(process.env.WORKBENCH_AUTH_PATH ?? `${dataRoot}/secure/auth.json`),
    modelsPath: process.env.WORKBENCH_MODELS_PATH ? fromRoot(process.env.WORKBENCH_MODELS_PATH) : undefined,
    skillsRoot: fromRoot("resources/skills"),
    extensionsRoot: fromRoot("resources/extensions"),
    envFile: fromRoot(".env"),
    oracleClientLibDir: process.env.ORACLE_CLIENT_LIB_DIR,
    defaultWorkspaceId: process.env.WORKBENCH_DEFAULT_WORKSPACE ?? "default",
    defaultWorkspaceName: process.env.WORKBENCH_WORKSPACE_NAME ?? "Personal Workspace",
    teamWorkspaceId: process.env.WORKBENCH_TEAM_WORKSPACE ?? "team",
    sessionTtlHours: Number(process.env.WORKBENCH_SESSION_TTL_HOURS ?? 168),
    adminUsername: process.env.WORKBENCH_ADMIN_USERNAME ?? "admin",
    adminPassword: process.env.WORKBENCH_ADMIN_PASSWORD,
    model:
      process.env.WORKBENCH_MODEL_PROVIDER && process.env.WORKBENCH_MODEL_ID
        ? { provider: process.env.WORKBENCH_MODEL_PROVIDER, modelId: process.env.WORKBENCH_MODEL_ID }
        : undefined,
    devAuth: process.env.WORKBENCH_DEV_AUTH !== "false",
  };
  for (const dir of [dataRoot, config.sessionRoot, config.workspaceRoot, config.uploadRoot, resolve(config.authPath, "..")]) {
    mkdirSync(dir, { recursive: true });
  }
  return config;
}
