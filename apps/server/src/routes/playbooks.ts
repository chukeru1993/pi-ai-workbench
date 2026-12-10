import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { imageMimeType, readKnowledgeImage, storeKnowledgeFile, writeKnowledgeImage } from "../knowledge-images.ts";
import { resolveStoredPath } from "../storage-paths.ts";
import { ConflictError, NotFoundError, Repository, type WorkbenchDatabase } from "@workbench/database";
import {
  KNOWLEDGE_TYPES,
  parseKnowledgeEntry,
  renderKnowledgeMd,
  validateKnowledge,
} from "@workbench/shared";
import type {
  KnowledgeEvidence,
  KnowledgeEvidenceMessage,
  KnowledgeEvidenceUpload,
  KnowledgeImage,
  KnowledgeSimilarMatch,
  PlaybookDraft,
  PlaybookInfo,
} from "@workbench/shared";
import type { ServerConfig } from "../config.ts";

function fail(reply: FastifyReply, status: number, message: string) {
  return reply.status(status).send({ error: message });
}

function workspaceOf(request: FastifyRequest, config: ServerConfig): string {
  const principal = request.principal;
  if (principal && !principal.dev) return principal.workspaceId ?? config.teamWorkspaceId;
  const header = request.headers["x-workspace-id"];
  return (Array.isArray(header) ? header[0] : header) ?? config.defaultWorkspaceId;
}

function canAccess(request: FastifyRequest, playbook: PlaybookInfo): boolean {
  const principal = request.principal;
  if (!principal || principal.dev) return true;
  if (playbook.status === "published") return true;
  if (principal.role === "admin") return true;
  return playbook.createdBy === principal.userId;
}

function playbookBody(body: Record<string, unknown> | undefined, workspaceId: string, createdBy: string | null) {
  return {
    workspaceId,
    title: typeof body?.title === "string" ? body.title.trim() : "",
    symptom: typeof body?.symptom === "string" ? body.symptom.trim() : null,
    scope: typeof body?.scope === "string" ? body.scope.trim() : null,
    rootCause: typeof body?.rootCause === "string" ? body.rootCause.trim() : null,
    steps: Array.isArray(body?.steps) ? (body!.steps as unknown[]).map((step) => String(step).trim()).filter(Boolean) : [],
    solution: typeof body?.solution === "string" ? body.solution.trim() : null,
    commands: typeof body?.commands === "string" ? body.commands.trim() : null,
    notes: typeof body?.notes === "string" ? body.notes.trim() : null,
    createdBy,
  };
}

function asStringArray(value: unknown, max = 20): string[] {
  const items = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,，、\s]+/)
      : [];
  return [...new Set(items.map((item) => String(item).trim()).filter(Boolean))].slice(0, max);
}

function uploadKind(mimeType: string): KnowledgeEvidenceUpload["kind"] {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("text/") || mimeType === "application/json" || mimeType === "application/sql") return "text";
  return "other";
}

/** Pull error codes such as 208, ORA-00942, HTTP 500 from title/symptom/root cause. */
function extractErrorCodes(text: string): string[] {
  const matches = text.match(/[A-Za-z]{2,}[-_]?\d{2,}|\d{3,}/g) ?? [];
  return [...new Set(matches.map((match) => match.toUpperCase()))].slice(0, 10);
}

function draftOf(data: ReturnType<typeof playbookBody>): PlaybookDraft {
  return {
    title: data.title,
    symptom: data.symptom,
    scope: data.scope,
    rootCause: data.rootCause,
    steps: data.steps,
    solution: data.solution,
    commands: data.commands,
    notes: data.notes,
  };
}

/** Validate client evidence and rebuild upload metadata from the database. */
function buildEvidence(
  raw: unknown,
  ctx: {
    repo: Repository;
    workspaceId: string;
    sessionId: string;
    userId: string | null;
    isDev: boolean;
    capabilityId: string | null;
    draft: PlaybookDraft;
  },
): { evidence: KnowledgeEvidence | null; error: string | null } {
  if (!raw || typeof raw !== "object") return { evidence: null, error: null };
  const body = raw as Record<string, unknown>;
  const problemText = typeof body.problemText === "string" ? body.problemText.trim().slice(0, 2000) : "";
  if (!problemText) return { evidence: null, error: "问题原文不能为空" };

  const uploadIds = asStringArray(
    Array.isArray(body.uploads)
      ? body.uploads.map((item) => (typeof item === "string" ? item : (item as { id?: unknown } | null)?.id ?? ""))
      : [],
    20,
  );
  const uploads: KnowledgeEvidenceUpload[] = [];
  for (const id of uploadIds) {
    const upload = ctx.repo.getUpload(id);
    const allowed =
      upload &&
      upload.workspaceId === ctx.workspaceId &&
      upload.sessionId === ctx.sessionId &&
      (ctx.isDev || upload.userId === ctx.userId);
    if (!allowed) return { evidence: null, error: `附件不存在：${id}` };
    uploads.push({
      id: upload.id,
      filename: upload.filename,
      mimeType: upload.mimeType,
      kind: uploadKind(upload.mimeType),
    });
  }

  const keyMessages: KnowledgeEvidenceMessage[] = [];
  if (Array.isArray(body.keyMessages)) {
    for (const item of body.keyMessages.slice(0, 3)) {
      if (!item || typeof item !== "object") continue;
      const message = item as { role?: unknown; excerpt?: unknown };
      if (message.role !== "user" && message.role !== "assistant") continue;
      if (typeof message.excerpt !== "string" || !message.excerpt.trim()) continue;
      keyMessages.push({ role: message.role, excerpt: message.excerpt.trim().slice(0, 300) });
    }
  }

  return {
    evidence: { problemText, capabilityId: ctx.capabilityId, uploads, keyMessages, aiDraft: ctx.draft },
    error: null,
  };
}

/** Generic tokens that must not make two unrelated playbooks look similar. */
const SIMILAR_STOPWORDS = new Set([
  "his", "sql", "sqlserver", "select", "where", "from", "and", "with", "for", "null",
  "错误", "错误码", "错误代码", "报错", "异常", "问题", "系统", "模块", "数据库",
  "客户端", "服务", "信息", "代码", "提示", "弹窗", "界面", "功能", "文件",
  "相关", "可能", "原因", "处理", "解决", "建议", "检查", "确认", "使用", "打开",
]);

function similarTokens(text: string): string[] {
  const raw = text
    .toLowerCase()
    .split(/[\s,，、;；:：()（）[\]{}"'“”‘’。.!?！？/\\|_-]+/);
  const tokens = raw
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && !SIMILAR_STOPWORDS.has(token));
  return [...new Set(tokens)];
}

function keywordMatches(haystack: string, keyword: string): boolean {
  if (haystack.includes(keyword)) return true;
  // Chinese phrases are rarely identical between two reports; allow a
  // meaningful 2-char overlap while still filtering generic grams.
  if (!/[\u4e00-\u9fff]/.test(keyword) || keyword.length < 3) return false;
  for (let i = 0; i <= keyword.length - 2; i += 1) {
    const gram = keyword.slice(i, i + 2);
    if (!SIMILAR_STOPWORDS.has(gram) && haystack.includes(gram)) return true;
  }
  return false;
}

export function registerPlaybookRoutes(deps: { server: FastifyInstance; config: ServerConfig; database: WorkbenchDatabase }): void {
  const { server, config, database } = deps;
  const repo = new Repository(database);

  // ---- Member surface ----

  server.post("/api/workspaces/:wid/sessions/:sid/playbooks", async (request, reply) => {
    const { wid, sid } = request.params as { wid: string; sid: string };
    const body = request.body as Record<string, unknown> | undefined;
    let session;
    try {
      session = repo.getSession(wid, sid);
    } catch {
      return fail(reply, 404, `Session ${sid} not found`);
    }
    const principal = request.principal;
    if (principal && !principal.dev && session.userId !== principal.userId) return fail(reply, 404, `Session ${sid} not found`);
    const data = playbookBody(body, wid, principal?.userId ?? null);
    if (!data.title) return fail(reply, 400, "title is required");
    if (!data.steps.length) return fail(reply, 400, "排查步骤至少一条");
    const built = buildEvidence(body?.evidence, {
      repo,
      workspaceId: wid,
      sessionId: sid,
      userId: principal?.userId ?? null,
      isDev: principal?.dev === true,
      capabilityId: session.capabilityId,
      draft: draftOf(data),
    });
    if (built.error) return fail(reply, 400, built.error);
    // The entry owns its attachments: copy them out of the session's upload area
    // first, so deleting the session later cannot break a published entry.
    const playbookId = randomUUID();
    const images: KnowledgeImage[] = [];
    if (built.evidence) {
      built.evidence.uploads = built.evidence.uploads.map((upload, index) => {
        const record = repo.getUpload(upload.id);
        const source = record ? resolveStoredPath(config.dataRoot, record.storedPath) : null;
        if (!source) return upload;
        const stored = storeKnowledgeFile({
          knowledgeRoot: config.knowledgeRoot,
          playbookId,
          sourcePath: source,
          index: index + 1,
          originalName: upload.filename,
        });
        if (!stored) return upload;
        if (upload.kind === "image") images.push({ file: stored.file, caption: null });
        return { ...upload, file: stored.file };
      });
    }
    // Distilled drafts go straight to review (draft editing happens client-side before submit).
    const playbook = repo.createPlaybook({
      id: playbookId,
      ...data,
      evidence: built.evidence,
      images,
      status: "pending",
      sourceSessionId: sid,
    });
    repo.appendAudit({ workspaceId: wid, userId: principal?.userId, action: "playbook.submit", resourceType: "playbook", resourceId: playbook.id, detail: playbook.title.slice(0, 120) });
    return reply.status(201).send(playbook);
  });

  server.get("/api/playbooks/mine", async (request) => {
    const wid = workspaceOf(request, config);
    const principal = request.principal;
    if (!principal || principal.dev) return repo.listPlaybooks({ workspaceId: wid });
    return repo.listPlaybooks({ workspaceId: wid, createdBy: principal.userId ?? undefined });
  });

  server.get("/api/playbooks/search", async (request) => {
    const wid = workspaceOf(request, config);
    const params = request.query as { q?: string; product?: string; category?: string };
    const hits = repo.searchKnowledge(wid, params.q ?? "", {
      limit: 20,
      product: params.product?.trim() || null,
      category: params.category?.trim() || null,
    });
    if (params.q?.trim()) {
      try {
        repo.recordKnowledgeSearch({
          workspaceId: wid,
          userId: request.principal?.userId ?? null,
          query: params.q,
          hitCount: hits.length,
          topPlaybookId: hits[0]?.id ?? null,
        });
      } catch {
        // Telemetry must never break search.
      }
    }
    return hits;
  });

  /**
   * Paged search for the knowledge UI: returns `{ hits, total }` so the list can
   * page and show a count. The unpaged `/search` below stays for the agent tool
   * path and older callers.
   */
  server.get("/api/playbooks/search-page", async (request) => {
    const wid = workspaceOf(request, config);
    const params = request.query as {
      q?: string;
      product?: string;
      category?: string;
      type?: string;
      limit?: string;
      offset?: string;
    };
    const page = repo.searchKnowledgePaged(wid, params.q ?? "", {
      limit: Number(params.limit ?? 20),
      offset: Number(params.offset ?? 0),
      product: params.product?.trim() || null,
      category: params.category?.trim() || null,
      type: params.type?.trim() || null,
    });
    // Only the first page of a real query is recorded, so paging does not inflate
    // the zero-hit statistics that feed retrieval tuning.
    if (params.q?.trim() && Number(params.offset ?? 0) === 0) {
      try {
        repo.recordKnowledgeSearch({
          workspaceId: wid,
          userId: request.principal?.userId ?? null,
          query: params.q,
          hitCount: page.total,
          topPlaybookId: page.hits[0]?.id ?? null,
        });
      } catch {
        // Telemetry must never break search.
      }
    }
    return page;
  });

  server.post("/api/playbooks/:id/feedback", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const playbook = repo.getPlaybook(wid, id);
    if (!playbook || playbook.status !== "published") return fail(reply, 404, `Playbook ${id} not found`);
    const body = request.body as { helpful?: unknown; sessionId?: string | null; query?: string | null };
    if (typeof body?.helpful !== "boolean") return fail(reply, 400, "helpful (boolean) is required");
    try {
      return repo.createKnowledgeFeedback({
        workspaceId: wid,
        playbookId: id,
        userId: request.principal?.userId ?? null,
        sessionId: typeof body.sessionId === "string" ? body.sessionId : null,
        helpful: body.helpful,
        query: typeof body.query === "string" ? body.query : null,
      });
    } catch (error) {
      return fail(reply, error instanceof NotFoundError ? 404 : 500, String(error));
    }
  });

  server.get("/api/playbooks/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const playbook = repo.getPlaybook(wid, id);
    if (!playbook || !canAccess(request, playbook)) return fail(reply, 404, `Playbook ${id} not found`);
    return playbook;
  });

  /** 相关知识：用标题/产品/分类/标签/错误码走同一检索管线，排除自身，取前 4 条。 */
  server.get("/api/playbooks/:id/related", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const playbook = repo.getPlaybook(wid, id);
    if (!playbook || playbook.status !== "published" || !canAccess(request, playbook)) {
      return fail(reply, 404, `Playbook ${id} not found`);
    }
    const query = [playbook.title, playbook.product, playbook.category, ...playbook.tags, ...playbook.errorCodes]
      .filter(Boolean)
      .join(" ")
      .slice(0, 300);
    const { hits } = repo.searchKnowledgePaged(wid, query, { limit: 12 });
    return hits.filter((hit) => hit.id !== id).slice(0, 4);
  });

  /**
   * Imported entry images. Stored as data-root-relative files under
   * <knowledgeRoot>/<playbookId>/, so only names from the recorded inventory are
   * served — never a caller-supplied path.
   */
  server.get("/api/knowledge/:id/images/:file", async (request, reply) => {
    const { id, file } = request.params as { id: string; file: string };
    const wid = workspaceOf(request, config);
    const playbook = repo.getPlaybook(wid, id);
    if (!playbook || !canAccess(request, playbook)) return fail(reply, 404, `Playbook ${id} not found`);
    const bytes = readKnowledgeImage(config.knowledgeRoot, id, file, playbook.images);
    if (!bytes) return fail(reply, 404, `Image ${file} not found`);
    reply.header("cache-control", "private, max-age=300");
    return reply.type(imageMimeType(file)).send(bytes);
  });

  // Owners may fix their own pending submission before review.
  server.patch("/api/playbooks/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const playbook = repo.getPlaybook(wid, id);
    if (!playbook) return fail(reply, 404, `Playbook ${id} not found`);
    const principal = request.principal;
    const isOwner = playbook.createdBy === principal?.userId;
    if (!(principal?.dev || (isOwner && playbook.status === "pending") || principal?.role === "admin")) {
      return fail(reply, 403, "Only the owner can edit a pending playbook");
    }
    const data = playbookBody(request.body as Record<string, unknown>, playbook.workspaceId, playbook.createdBy);
    if (!data.title) return fail(reply, 400, "title is required");
    const updated = repo.updatePlaybook(wid, id, {
      title: data.title, symptom: data.symptom, scope: data.scope, rootCause: data.rootCause,
      steps: data.steps, solution: data.solution, commands: data.commands, notes: data.notes,
    });
    repo.appendAudit({ workspaceId: playbook.workspaceId, userId: principal?.userId, action: "playbook.update", resourceType: "playbook", resourceId: id });
    return updated;
  });

  // ---- Admin surface ----

  server.get("/api/admin/playbooks", async (request) => {
    const wid = workspaceOf(request, config);
    const status = (request.query as { status?: string })?.status;
    if (status === "pending" || status === "published" || status === "rejected" || status === "offline" || status === "superseded" || status === "draft") {
      return repo.listPlaybooks({ workspaceId: wid, status });
    }
    return repo.listPlaybooks({ workspaceId: wid });
  });

  /** Same retrieval engine as /playbooks/search-page, but across every status. */
  server.get("/api/admin/playbooks/search-page", async (request) => {
    const wid = workspaceOf(request, config);
    const params = request.query as { q?: string; limit?: string };
    return repo.searchKnowledgePaged(wid, params.q ?? "", {
      limit: Number(params.limit ?? 200),
      includeAllStatuses: true,
    });
  });

  server.get("/api/admin/knowledge/stats", async (request) => {
    return repo.knowledgeStats(workspaceOf(request, config));
  });

  server.get("/api/admin/playbooks/stale", async (request) => {
    return repo.listStalePlaybooks(workspaceOf(request, config));
  });

  server.post("/api/admin/playbooks/:id/verify", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    try {
      const updated = repo.verifyPlaybook(wid, id);
      repo.appendAudit({
        workspaceId: wid,
        userId: request.principal?.userId,
        action: "playbook.verify",
        resourceType: "playbook",
        resourceId: id,
      });
      return updated;
    } catch (error) {
      if (error instanceof NotFoundError) return fail(reply, 404, error.message);
      if (error instanceof ConflictError) return fail(reply, 409, error.message);
      return fail(reply, 500, String(error));
    }
  });

  // Reviewer-side duplicate check, backed by the same ranked FTS search.
  server.get("/api/admin/playbooks/:id/similar", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const playbook = repo.getPlaybook(wid, id);
    if (!playbook) return fail(reply, 404, `Playbook ${id} not found`);
    const query = [playbook.title, playbook.symptom, playbook.product, playbook.category, playbook.errorCodes.join(" ")]
      .filter(Boolean)
      .join(" ");
    if (!query.trim()) return [] as KnowledgeSimilarMatch[];
    const keywords = similarTokens(query).slice(0, 20);
    const matches: KnowledgeSimilarMatch[] = repo
      .searchPlaybooks(wid, query, 8)
      .filter((candidate) => candidate.id !== id)
      .map((candidate) => {
        const haystack = [candidate.title, candidate.symptom, candidate.product, candidate.category, candidate.errorCodes.join(" ")]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        const matched = keywords.filter((keyword) => keywordMatches(haystack, keyword)).slice(0, 3);
        const sameProduct = Boolean(playbook.product && candidate.product === playbook.product);
        const strong = matched.some(
          (keyword) => /^\d{2,}$/.test(keyword) || /^[a-z][a-z0-9_.-]{3,}$/.test(keyword),
        );
        const relevant = matched.length >= 2 || (sameProduct && matched.length >= 1) || strong;
        return relevant ? { playbook: candidate, matchedKeywords: matched } : null;
      })
      .filter((match): match is KnowledgeSimilarMatch => match !== null)
      .slice(0, 3);
    return matches;
  });

  /**
   * Correct classification metadata on any entry (including published imports)
   * and flag it as human-verified. Content is untouched — that's the PATCH above.
   */
  // ---- Admin：导入条目整篇 MD 编辑与补图（导入后数据库是唯一真相源） ----

  server.get("/api/admin/playbooks/:id/source", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const playbook = repo.getPlaybook(wid, id);
    if (!playbook) return fail(reply, 404, `Playbook ${id} not found`);
    if (playbook.origin !== "dingtalk" || !playbook.bodyMd) {
      return fail(reply, 400, "仅导入（钉钉）条目支持整篇 Markdown 编辑");
    }
    return {
      id,
      markdown: renderKnowledgeMd({
        title: playbook.title,
        type: playbook.type,
        product: playbook.product,
        category: playbook.category,
        tags: playbook.tags,
        errorCodes: playbook.errorCodes,
        sourceUrl: playbook.sourceUrl,
        sourceTitle: playbook.sourceTitle,
        confidence: playbook.confidence,
        bodyMd: playbook.bodyMd,
        images: playbook.images,
      }),
      updatedAt: playbook.updatedAt,
    };
  });

  server.put("/api/admin/playbooks/:id/source", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const playbook = repo.getPlaybook(wid, id);
    if (!playbook) return fail(reply, 404, `Playbook ${id} not found`);
    if (playbook.origin !== "dingtalk" || !playbook.bodyMd) {
      return fail(reply, 400, "仅导入（钉钉）条目支持整篇 Markdown 编辑");
    }
    const body = (request.body ?? {}) as { markdown?: unknown };
    const markdown = typeof body.markdown === "string" ? body.markdown : "";
    if (markdown.trim().length < 20) return fail(reply, 400, "内容过短，未保存");

    let parsed: ReturnType<typeof parseKnowledgeEntry>;
    try {
      parsed = parseKnowledgeEntry(markdown);
    } catch (error) {
      return fail(reply, 400, `Markdown 解析失败：${error instanceof Error ? error.message : String(error)}`);
    }
    const knownFiles = playbook.images.map((image) => image.file);
    const validation = validateKnowledge(
      { meta: parsed.meta, body: parsed.entry.bodyMd, sections: parsed.sections, captions: parsed.captions },
      knownFiles,
    );
    if (validation.errors.length) return fail(reply, 400, validation.errors.join("；"));
    if (!(KNOWLEDGE_TYPES as readonly string[]).includes(parsed.entry.type)) {
      return fail(reply, 400, `type 非法：${parsed.entry.type}`);
    }

    // 图片登记以「正文/说明中仍被引用」为准：删掉引用的图从清单移除（文件留在磁盘，可由维护页清理）
    const images = [...parsed.captions.entries()].map(([path, caption]) => ({
      file: path.replace(/^img\//, ""),
      caption: caption || null,
    }));

    const updated = repo.updatePlaybook(wid, id, {
      title: parsed.entry.title,
      type: parsed.entry.type as PlaybookInfo["type"],
      symptom: parsed.entry.symptom,
      scope: parsed.entry.scope,
      rootCause: parsed.entry.rootCause,
      steps: parsed.entry.steps,
      solution: parsed.entry.solution,
      commands: parsed.entry.commands,
      notes: parsed.entry.notes,
      product: parsed.entry.product,
      category: parsed.entry.category,
      tags: parsed.entry.tags,
      errorCodes: parsed.entry.errorCodes,
      bodyMd: parsed.entry.bodyMd,
      images,
      sourceUrl: parsed.entry.sourceUrl,
      sourceTitle: parsed.entry.sourceTitle,
      confidence: parsed.entry.confidence as PlaybookInfo["confidence"],
    });
    repo.appendAudit({
      workspaceId: playbook.workspaceId,
      userId: request.principal?.userId,
      action: "playbook.source_edit",
      resourceType: "playbook",
      resourceId: id,
      detail: `图片 ${images.length} · 步骤 ${parsed.entry.steps.length}`,
    });
    return updated;
  });

  server.post("/api/admin/playbooks/:id/images", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const playbook = repo.getPlaybook(wid, id);
    if (!playbook) return fail(reply, 404, `Playbook ${id} not found`);
    const body = (request.body ?? {}) as { fileName?: unknown; data?: unknown };
    const fileName = typeof body.fileName === "string" ? body.fileName : "";
    const data = typeof body.data === "string" ? body.data : "";
    if (!data) return fail(reply, 400, "data（base64）不能为空");
    const bytes = Buffer.from(data.replace(/^data:[^;]+;base64,/, ""), "base64");
    if (!bytes.length) return fail(reply, 400, "图片内容为空");
    if (bytes.length > 8 * 1024 * 1024) return fail(reply, 413, "单张图片不能超过 8MB");
    const stored = writeKnowledgeImage({
      knowledgeRoot: config.knowledgeRoot,
      playbookId: id,
      fileName: fileName || "image.png",
      bytes,
    });
    const nextImages = [...playbook.images, { file: stored.file, caption: null }];
    repo.updatePlaybook(wid, id, { images: nextImages });
    repo.appendAudit({
      workspaceId: playbook.workspaceId,
      userId: request.principal?.userId,
      action: "playbook.image_add",
      resourceType: "playbook",
      resourceId: id,
      detail: `${stored.file} ${stored.sizeBytes}B`,
    });
    return { file: stored.file, sizeBytes: stored.sizeBytes };
  });

  server.patch("/api/admin/playbooks/:id/metadata", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const playbook = repo.getPlaybook(wid, id);
    if (!playbook) return fail(reply, 404, `Playbook ${id} not found`);
    const body = (request.body ?? {}) as {
      product?: unknown;
      category?: unknown;
      tags?: unknown;
      errorCodes?: unknown;
      type?: unknown;
      confidence?: unknown;
      metadataVerified?: unknown;
    };
    const asString = (value: unknown) => (typeof value === "string" ? value.trim() : undefined);
    const asList = (value: unknown) =>
      Array.isArray(value) ? [...new Set(value.map((item) => String(item).trim()).filter(Boolean))] : undefined;
    const type = asString(body.type);
    if (type !== undefined && !["troubleshooting", "config", "sop", "manual"].includes(type)) {
      return fail(reply, 400, `Invalid type: ${type}`);
    }
    const updated = repo.updatePlaybookMetadata(wid, id, {
      product: asString(body.product),
      category: asString(body.category),
      tags: asList(body.tags),
      errorCodes: asList(body.errorCodes),
      type,
      confidence: asString(body.confidence),
      metadataVerified: typeof body.metadataVerified === "boolean" ? body.metadataVerified : undefined,
    });
    repo.appendAudit({
      workspaceId: playbook.workspaceId,
      userId: request.principal?.userId,
      action: "playbook.metadata",
      resourceType: "playbook",
      resourceId: id,
    });
    return updated;
  });

  server.patch("/api/admin/playbooks/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const wid = workspaceOf(request, config);
    const playbook = repo.getPlaybook(wid, id);
    if (!playbook) return fail(reply, 404, `Playbook ${id} not found`);
    // Imported entries render `body_md`, which this endpoint cannot rewrite — editing
    // only the structured fields would leave the visible text and the indexed text
    // disagreeing. Text fixes belong in the archived Markdown + a re-import.
    if (playbook.origin === "dingtalk") {
      return fail(
        reply,
        409,
        "Imported entries keep their original document; edit the archived Markdown and re-run import-knowledge instead.",
      );
    }
    const data = playbookBody(request.body as Record<string, unknown>, playbook.workspaceId, playbook.createdBy);
    if (!data.title) return fail(reply, 400, "title is required");
    const updated = repo.updatePlaybook(wid, id, {
      title: data.title, symptom: data.symptom, scope: data.scope, rootCause: data.rootCause,
      steps: data.steps, solution: data.solution, commands: data.commands, notes: data.notes,
    });
    repo.appendAudit({ workspaceId: playbook.workspaceId, userId: request.principal?.userId, action: "playbook.update", resourceType: "playbook", resourceId: id });
    return updated;
  });

  server.post("/api/admin/playbooks/:id/review", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as {
      action?: string;
      note?: string;
      mode?: string;
      supersedesId?: string;
      product?: string;
      category?: string;
      tags?: unknown;
      errorCodes?: unknown;
    };
    const wid = workspaceOf(request, config);
    const playbook = repo.getPlaybook(wid, id);
    if (!playbook) return fail(reply, 404, `Playbook ${id} not found`);
    const reviewer = request.principal?.userId ?? null;
    if (body?.action === "approve") {
      const product = typeof body.product === "string" ? body.product.trim() : "";
      const category = typeof body.category === "string" ? body.category.trim() : "";
      if (!product || !category) return fail(reply, 400, "发布前必须填写产品与问题类型");
      const mode = body.mode === "replace" ? "replace" : "new";
      const supersedesId = typeof body.supersedesId === "string" ? body.supersedesId.trim() : null;
      if (mode === "replace" && !supersedesId) return fail(reply, 400, "替代历史时必须指定 supersedesId");
      const providedErrorCodes = asStringArray(body.errorCodes);
      const errorCodes = providedErrorCodes.length
        ? providedErrorCodes
        : extractErrorCodes([playbook.title, playbook.symptom, playbook.rootCause].filter(Boolean).join(" "));
      try {
        const updated = repo.publishPlaybook({
          workspaceId: wid,
          id,
          product,
          category,
          tags: asStringArray(body.tags),
          errorCodes,
          mode,
          supersedesId,
          reviewedBy: reviewer,
          reviewNote: body.note?.trim() || null,
        });
        repo.appendAudit({
          workspaceId: playbook.workspaceId,
          userId: reviewer,
          action: mode === "replace" ? "playbook.replace" : "playbook.approve",
          resourceType: "playbook",
          resourceId: id,
          detail: mode === "replace" ? `supersedes:${supersedesId}` : undefined,
        });
        return updated;
      } catch (error) {
        if (error instanceof NotFoundError) return fail(reply, 404, error.message);
        if (error instanceof ConflictError) return fail(reply, 409, error.message);
        return fail(reply, 500, String(error));
      }
    }
    if (body?.action === "reject") {
      if (!body.note?.trim()) return fail(reply, 400, "驳回必须附意见");
      const updated = repo.updatePlaybook(wid, id, { status: "rejected", reviewedBy: reviewer, reviewNote: body.note.trim() });
      repo.appendAudit({ workspaceId: playbook.workspaceId, userId: reviewer, action: "playbook.reject", resourceType: "playbook", resourceId: id, detail: body.note.trim().slice(0, 200) });
      return updated;
    }
    if (body?.action === "offline") {
      if (playbook.status !== "published") return fail(reply, 409, "只有已发布方案可以下架");
      const updated = repo.updatePlaybook(wid, id, { status: "offline", reviewedBy: reviewer, reviewNote: body.note || playbook.reviewNote });
      repo.appendAudit({ workspaceId: playbook.workspaceId, userId: reviewer, action: "playbook.offline", resourceType: "playbook", resourceId: id });
      return updated;
    }
    return fail(reply, 400, "action must be approve / reject / offline");
  });
}