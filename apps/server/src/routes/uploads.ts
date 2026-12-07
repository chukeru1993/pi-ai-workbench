import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Repository, type WorkbenchDatabase } from "@workbench/database";
import type { ServerConfig } from "../config.ts";
import { resolveStoredPath, toStoredPath } from "../storage-paths.ts";

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_PER_SESSION = 20;

/** Phase-1 attachment whitelist (requirements §5.3): images + plain-text kinds. */
const ALLOWED: Record<string, string[]> = {
  png: ["image/png"],
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  webp: ["image/webp"],
  log: ["text/plain"],
  txt: ["text/plain"],
  sql: ["text/plain", "application/sql"],
  md: ["text/plain", "text/markdown"],
  csv: ["text/csv", "text/plain"],
  json: ["application/json", "text/plain"],
};

function fail(reply: FastifyReply, status: number, message: string) {
  return reply.status(status).send({ error: message });
}

function workspaceOf(request: FastifyRequest, config: ServerConfig): string {
  const principal = request.principal;
  if (principal && !principal.dev) return principal.workspaceId ?? config.teamWorkspaceId;
  const header = request.headers["x-workspace-id"];
  return (Array.isArray(header) ? header[0] : header) ?? config.defaultWorkspaceId;
}

function ownerId(request: FastifyRequest): string {
  return request.principal?.userId ?? "dev";
}

function canOwn(request: FastifyRequest, row: { userId: string | null }): boolean {
  const principal = request.principal;
  if (!principal || principal.dev) return true;
  return row.userId === principal.userId;
}

/** Strip directories and unsafe characters; the stored name is always <uuid>-<safe>. */
function safeFilename(filename: string): string {
  const base = filename.replace(/^.*[\\/]/, "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
  const clean = base.replace(/^\.+/, "") || "file";
  return clean;
}

export function registerUploadRoutes(deps: { server: FastifyInstance; config: ServerConfig; database: WorkbenchDatabase }): void {
  const { server, config, database } = deps;
  const repo = new Repository(database);

  server.post("/api/workspaces/:wid/sessions/:sid/uploads", { bodyLimit: 32 * 1024 * 1024 }, async (request, reply) => {
    const { wid, sid } = request.params as { wid: string; sid: string };
    const body = request.body as { filename?: string; mimeType?: string; dataBase64?: string };
    if (!body?.filename || !body?.dataBase64) return fail(reply, 400, "filename and dataBase64 are required");
    let session;
    try {
      session = repo.getSession(wid, sid);
    } catch {
      return fail(reply, 404, `Session ${sid} not found`);
    }
    if (!canOwn(request, session)) return fail(reply, 404, `Session ${sid} not found`);
    if (repo.listUploads(wid, sid).length >= MAX_PER_SESSION) return fail(reply, 400, `单会话附件上限 ${MAX_PER_SESSION} 个`);

    const ext = (body.filename.match(/\.([a-zA-Z0-9]+)$/)?.[1] ?? "").toLowerCase();
    const mimes = ALLOWED[ext];
    if (!mimes) return fail(reply, 400, `不支持的文件类型：.${ext || "(无扩展名)"}（一期支持 png/jpg/webp/log/txt/sql/md/csv/json）`);
    const mime = body.mimeType || mimes[0];
    if (!mimes.includes(mime)) return fail(reply, 400, `文件类型与扩展名不符：${mime}`);

    const buffer = Buffer.from(body.dataBase64, "base64");
    if (buffer.length === 0) return fail(reply, 400, "空文件");
    if (buffer.length > MAX_BYTES) return fail(reply, 400, `文件超过 ${MAX_BYTES / 1024 / 1024}MB 上限`);

    const id = randomUUID();
    const dir = join(config.uploadRoot, ownerId(request), sid);
    mkdirSync(dir, { recursive: true });
    const absolutePath = join(dir, `${id}-${safeFilename(body.filename)}`);
    writeFileSync(absolutePath, buffer);
    const info = repo.createUpload({
      id,
      workspaceId: wid,
      userId: ownerId(request),
      sessionId: sid,
      filename: body.filename,
      storedPath: toStoredPath(config.dataRoot, absolutePath),
      mimeType: mime,
      sizeBytes: buffer.length,
    });
    repo.appendAudit({ workspaceId: wid, userId: request.principal?.userId, action: "upload.create", resourceType: "upload", resourceId: id, detail: body.filename.slice(0, 120) });
    return reply.status(201).send(info);
  });

  server.get("/api/workspaces/:wid/sessions/:sid/uploads", async (request, reply) => {
    const { wid, sid } = request.params as { wid: string; sid: string };
    try {
      const session = repo.getSession(wid, sid);
      if (!canOwn(request, session)) return fail(reply, 404, `Session ${sid} not found`);
    } catch {
      return fail(reply, 404, `Session ${sid} not found`);
    }
    return repo.listUploads(wid, sid);
  });

  server.get("/api/uploads/:id/content", async (request, reply) => {
    const { id } = request.params as { id: string };
    const upload = repo.getUpload(id);
    const principal = request.principal;
    const allowed = upload && (canOwn(request, upload) || principal?.role === "admin");
    if (!allowed) return fail(reply, 404, `Upload ${id} not found`);
    try {
      const storedPath = resolveStoredPath(config.dataRoot, upload!.storedPath);
      if (!storedPath) return fail(reply, 404, "Stored file missing");
      const buffer = readFileSync(storedPath);
      reply.header("Cache-Control", "no-store");
      return reply.type(upload!.mimeType).send(buffer);
    } catch {
      return fail(reply, 404, "Stored file missing");
    }
  });
}