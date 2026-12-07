import Fastify from "fastify";
import cors from "@fastify/cors";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createDatabase, Repository, type WorkbenchDatabase } from "@workbench/database";
import { EnvCredentialStore, PiAdapter, type AgentRuntime } from "@workbench/agent-runtime";
import { stage1Tools, createPlaybookTools } from "@workbench/extensions";
import { loadConfig, type ServerConfig } from "./config.ts";
import { EventBus } from "./event-bus.ts";
import { ExtensionManager } from "./extension-manager.ts";
import { AuthService } from "./auth/auth-service.ts";
import { registerAuthRoutes } from "./auth/routes.ts";
import { registerCapabilityRoutes } from "./routes/capabilities.ts";
import { registerPlaybookRoutes } from "./routes/playbooks.ts";
import { registerTaxonomyRoutes } from "./routes/taxonomy.ts";
import { registerUploadRoutes } from "./routes/uploads.ts";
import { registerRoutes } from "./routes/index.ts";
import { APP_VERSION } from "./version.ts";

export interface AppInstance {
  app: ReturnType<typeof Fastify>;
  config: ServerConfig;
  database: WorkbenchDatabase;
  runtime: AgentRuntime;
  eventBus: EventBus;
  extensions: ExtensionManager;
  credentials: EnvCredentialStore;
  auth: AuthService;
  logFile: string;
  close: () => Promise<void>;
}

export interface CreateAppOptions {
  config?: ServerConfig;
  runtime?: AgentRuntime;
  database?: WorkbenchDatabase;
  credentials?: EnvCredentialStore;
}

export async function createApp(options: CreateAppOptions = {}): Promise<AppInstance> {
  const config = options.config ?? loadConfig();
  const database = options.database ?? createDatabase({ file: config.dbFile });
  const eventBus = new EventBus();
  const extensions = new ExtensionManager(config.extensionsRoot);
  const repo = new Repository(database);
  const credentials = options.credentials ?? new EnvCredentialStore();
  const runtime =
    options.runtime ??
    new PiAdapter({
      sessionRoot: config.sessionRoot,
      authPath: config.authPath,
      modelsPath: config.modelsPath,
      model: config.model,
      credentials,
      skillsRoot: config.skillsRoot,
      // A1: enabled extensions are resolved per workspace and injected at
      // session creation/restoration time.
      extensionPathsFor: (workspaceId: string) => extensions.enabledPaths(repo, workspaceId),
      tools: ["read", "grep", "find", "ls"],
      // M4/Phase 0: knowledge base search tools, DB access injected via
      // callbacks so the extensions package stays free of database imports.
      // Tools are rebuilt per workspace so every query is workspace-scoped.
      customToolsForWorkspace: (workspaceId) => [
        ...stage1Tools,
        ...createPlaybookTools({
          search: (query, limit) => {
            const hits = repo.searchKnowledge(workspaceId, query, { limit });
            try {
              repo.recordKnowledgeSearch({
                workspaceId,
                query,
                hitCount: hits.length,
                topPlaybookId: hits[0]?.id ?? null,
              });
            } catch {
              // Telemetry must never break the agent tool.
            }
            return hits;
          },
          get: (id) => repo.getPlaybook(workspaceId, id),
        }),
      ],
    });
  const logDir = join(config.dataRoot, "logs");
  mkdirSync(logDir, { recursive: true });
  const logFile = join(logDir, `workbench-${new Date().toISOString().slice(0, 10)}.log`);
  const logLevel = process.env.WORKBENCH_LOG_LEVEL ?? "info";
  const levelValue: Record<string, number> = { trace: 10, debug: 20, info: 30, warn: 40, error: 50 };
  const threshold = levelValue[logLevel] ?? 30;
  const writeLog = (entry: Record<string, unknown>) => {
    if ((levelValue[String(entry.level)] ?? 30) < threshold) return;
    try {
      appendFileSync(logFile, `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);
    } catch (error) {
      console.error("[server] log write error", error);
    }
  };
  const app = Fastify({ logger: { level: logLevel } });
  writeLog({ level: "info", msg: "workbench starting", version: APP_VERSION, logFile });
  app.addHook("onResponse", async (request, reply) => {
    writeLog({
      level: "info",
      msg: "request",
      method: request.method,
      url: request.url,
      status: reply.statusCode,
      ms: Math.round(reply.elapsedTime),
    });
  });
  app.addHook("onError", async (request, _reply, error) => {
    writeLog({
      level: "error",
      msg: "request error",
      method: request.method,
      url: request.url,
      error: error.message,
    });
  });
  await app.register(cors, { origin: true });
  const auth = new AuthService(repo, {
    teamWorkspaceId: config.teamWorkspaceId,
    sessionTtlMs: config.sessionTtlHours * 3_600_000,
  });
  // Auth hooks must be registered before business routes so they run first.
  registerAuthRoutes({ server: app, config, database, auth });
  registerCapabilityRoutes({ server: app, config, database, credentials });
  registerPlaybookRoutes({ server: app, config, database });
  registerTaxonomyRoutes({ server: app, config, database });
  registerUploadRoutes({ server: app, config, database });
  registerRoutes({ server: app, config, database, runtime, eventBus, extensions, credentials });
  return {
    app,
    config,
    database,
    runtime,
    eventBus,
    extensions,
    credentials,
    auth,
    logFile,
    close: async () => {
      await app.close();
      database.close();
    },
  };
}
