import Fastify from "fastify";
import cors from "@fastify/cors";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createDatabase, Repository, type WorkbenchDatabase } from "@workbench/database";
import { DbGateway, type DbGatewayApi } from "@workbench/db-gateway";
import { EnvCredentialStore, PiAdapter, type AgentRuntime } from "@workbench/agent-runtime";
import { stage1Tools, createPlaybookTools, createDbTools } from "@workbench/extensions";
import { createDbToolDeps, wantsDbTools } from "./db-agent.ts";
import { loadConfig, type ServerConfig } from "./config.ts";
import { EventBus } from "./event-bus.ts";
import { ExtensionManager } from "./extension-manager.ts";
import { AuthService } from "./auth/auth-service.ts";
import { registerAuthRoutes } from "./auth/routes.ts";
import { registerCapabilityRoutes } from "./routes/capabilities.ts";
import { registerPlaybookRoutes } from "./routes/playbooks.ts";
import { registerTaxonomyRoutes } from "./routes/taxonomy.ts";
import { registerStatsRoutes } from "./routes/stats.ts";
import { registerUploadRoutes } from "./routes/uploads.ts";
import { registerDbConnectionRoutes } from "./routes/db-connections.ts";
import { registerRoutes } from "./routes/index.ts";
import { imageMimeType, readKnowledgeImage } from "./knowledge-images.ts";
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
  dbGateway: DbGatewayApi;
  logFile: string;
  close: () => Promise<void>;
}

export interface CreateAppOptions {
  config?: ServerConfig;
  runtime?: AgentRuntime;
  database?: WorkbenchDatabase;
  credentials?: EnvCredentialStore;
  dbGateway?: DbGatewayApi;
}

export async function createApp(options: CreateAppOptions = {}): Promise<AppInstance> {
  const config = options.config ?? loadConfig();
  const database = options.database ?? createDatabase({ file: config.dbFile });
  const eventBus = new EventBus();
  const extensions = new ExtensionManager(config.extensionsRoot);
  const repo = new Repository(database);
  const credentials = options.credentials ?? new EnvCredentialStore();
  const dbGateway =
    options.dbGateway ??
    new DbGateway({
      keyFile: join(config.dataRoot, ".db-connection-key"),
      oracleLibDir: config.oracleClientLibDir,
    });
  /** Per-session query throttle; deliberate in-memory state (single-instance app). */
  const dbQueryWindows = new Map<string, number[]>();
  const allowDbQuery = (sessionId: string): boolean => {
    const now = Date.now();
    const hits = (dbQueryWindows.get(sessionId) ?? []).filter((time) => now - time < 60_000);
    if (hits.length >= 30) {
      dbQueryWindows.set(sessionId, hits);
      return false;
    }
    hits.push(now);
    dbQueryWindows.set(sessionId, hits);
    return true;
  };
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
      // Tools are rebuilt per session so every query is workspace/capability scoped.
      customToolsForWorkspace: ({ workspaceId, sessionId, profile }) => {
        const dbDeps = createDbToolDeps({
          repo,
          gateway: dbGateway,
          workspaceId,
          sessionId,
          capabilityId: profile?.capabilityId ?? null,
          allowQuery: allowDbQuery,
        });

        return [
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
            loadImage: (playbookId, file) => {
              const playbook = repo.getPlaybook(workspaceId, playbookId);
              if (!playbook || playbook.status !== "published") return null;
              const bytes = readKnowledgeImage(config.knowledgeRoot, playbookId, file, playbook.images);
              if (!bytes) return null;
              const recorded = playbook.images.find((image) => image.file === file);
              return {
                data: bytes.toString("base64"),
                mimeType: imageMimeType(file),
                caption: recorded?.caption ?? null,
              };
            },
          }),
          ...(wantsDbTools(profile?.tools) && dbDeps.listConnections().length
            ? createDbTools(dbDeps)
            : []),
        ];
      },
    });
  const logDir = join(config.dataRoot, "logs");
  mkdirSync(logDir, { recursive: true });
  const logLevel = process.env.WORKBENCH_LOG_LEVEL ?? "info";
  const levelValue: Record<string, number> = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 };
  const threshold = levelValue[logLevel] ?? 30;
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  // 统一用服务器本地时间，并带上时区偏移；避免 UTC 日志看起来"慢 8 小时"。
  const localTimestamp = (date: Date) => {
    const offset = -date.getTimezoneOffset();
    const sign = offset >= 0 ? "+" : "-";
    const abs = Math.abs(offset);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)} ${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
  };
  const localDateStamp = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const logFile = join(logDir, `workbench-${localDateStamp(new Date())}.log`);
  const levelName = (level: unknown) => {
    if (typeof level === "number") {
      const name = Object.keys(levelValue).find((key) => levelValue[key] === level);
      return (name ?? String(level)).toUpperCase();
    }
    return String(level ?? "info").toUpperCase();
  };
  const levelNumber = (level: unknown) =>
    typeof level === "number" ? level : (levelValue[String(level ?? "info")] ?? 30);
  const formatValue = (value: unknown): string => {
    if (value === null || value === undefined) return "-";
    if (typeof value === "string") return /[\s"=]/.test(value) ? JSON.stringify(value) : value;
    if (typeof value === "object") return JSON.stringify(value);
    return String(value);
  };
  const formatEntry = (entry: Record<string, unknown>) => {
    const time = typeof entry.time === "number" ? new Date(entry.time) : new Date();
    const rest = { ...entry };
    delete rest.time;
    delete rest.level;
    delete rest.msg;
    const message = typeof entry.msg === "string" ? entry.msg : entry.msg === undefined ? "-" : JSON.stringify(entry.msg);
    const fields = Object.entries(rest)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => `${key}=${formatValue(value)}`)
      .join(" ");
    return `${localTimestamp(time)} ${levelName(entry.level).padEnd(5)} ${message}${fields ? ` ${fields}` : ""}`;
  };
  const writeLog = (entry: Record<string, unknown>) => {
    if (levelNumber(entry.level) < threshold) return;
    const line = formatEntry(entry);
    try {
      appendFileSync(logFile, `${line}\n`);
    } catch (error) {
      console.error("[server] log write error", error);
    }
    process.stdout.write(`${line}\n`);
  };
  const app = Fastify({
    // 请求日志只保留下面 onResponse 里的单行摘要，避免和 Fastify 默认的
    // incoming request / request completed 三行重复。
    disableRequestLogging: true,
    logger: {
      level: logLevel,
      base: null,
      timestamp: false,
      // Fastify/pino 的输出也走同一套格式化，控制台和文件里不再出现原始 JSON 行。
      stream: {
        write(line: string) {
          try {
            writeLog(JSON.parse(line) as Record<string, unknown>);
          } catch {
            process.stdout.write(line);
          }
        },
      },
    },
  });
  writeLog({ level: "info", msg: "workbench starting", version: APP_VERSION, logFile });
  app.addHook("onResponse", async (request, reply) => {
    writeLog({
      level: "info",
      msg: "request",
      method: request.method,
      url: request.url,
      status: reply.statusCode,
      ms: Math.round(reply.elapsedTime),
      ip: request.ip,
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
  registerStatsRoutes({ server: app, config, database });
  registerUploadRoutes({ server: app, config, database });
  registerDbConnectionRoutes({ server: app, config, database, gateway: dbGateway });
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
    dbGateway,
    logFile,
    close: async () => {
      await app.close();
      await dbGateway.close?.();
      database.close();
    },
  };
}
