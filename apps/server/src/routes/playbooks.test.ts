import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createApp } from "../app.ts";
import { loadConfig } from "../config.ts";
import { seedPublishedCapability } from "./test-support.ts";
import { createDatabase, Repository } from "@workbench/database";
import type { AgentRuntime } from "@workbench/agent-runtime";
import type { KnowledgeSearchHit, PlaybookInfo, SessionMessage } from "@workbench/shared";

class StubRuntime implements AgentRuntime {
  private readonly live = new Set<string>();
  async createSession(input: { id: string }) { this.live.add(input.id); return { sessionFile: `/tmp/${input.id}.jsonl`, model: "test/model" }; }
  async sendMessage(sessionId: string, _text: string, taskId?: string) { if (!this.live.has(sessionId)) throw new Error("not live"); return { taskId: taskId ?? "t1", queued: false }; }
  async steer() { return "handled" as const; }
  getThinkingLevel() { return { level: "high", available: ["off", "low", "high", "max"] }; }
  setThinkingLevel(_sessionId: string, level: string) { return { level, available: ["off", "low", "high", "max"] }; }
  async interrupt() {}
  async resumeSession(sessionId: string) { this.live.add(sessionId); }
  async getHistory(): Promise<SessionMessage[]> { return []; }
  subscribe() { return () => {}; }
  async disposeSession(sessionId: string) { this.live.delete(sessionId); }
  hasSession(sessionId: string) { return this.live.has(sessionId); }
}

function cookieOf(response: { headers: Record<string, unknown> }): string {
  const raw = response.headers["set-cookie"];
  return String(Array.isArray(raw) ? raw[0] : raw).split(";")[0];
}

const DRAFT = {
  title: "住院登记报对象名无效（SQL Server 208）",
  symptom: "弹窗提示 数据库查询失败：对象名 'zy..brryxx' 无效，错误代码 208",
  scope: "HIS-住院登记",
  rootCause: "zy 库中 brryxx 表在解析架构下不存在（连接正常，208 说明名称解析失败）",
  steps: ["执行 SELECT DB_NAME(), SCHEMA_NAME() 确认上下文", "在 zy 库查 sys.objects 确认 brryxx 归属架构", "核对近期升级脚本是否漏跑"],
  solution: "补齐 zy 架构对象或修正 SQL 三段式命名",
  commands: "SELECT name FROM zy.sys.objects WHERE name='brryxx'",
  notes: "弹窗提示检查连接属误导方向",
};

const CLASSIFICATION = { product: "HIS-住院登记", category: "数据库对象缺失" };
const PNG_BASE64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString("base64");

describe("Playbooks (M4)", () => {
  let dir: string;
  let instance: Awaited<ReturnType<typeof createApp>>;
  let adminCookie: string;
  let aliceCookie: string;
  let aliceSession: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "workbench-playbook-test-"));
    const config = {
      ...loadConfig(),
      devAuth: false,
      dataRoot: dir,
      dbFile: join(dir, "test.db"),
      sessionRoot: join(dir, "sessions"),
      workspaceRoot: join(dir, "workspaces"),
      uploadRoot: join(dir, "uploads"),
      knowledgeRoot: join(dir, "knowledge"),
      authPath: join(dir, "secure/auth.json"),
    };
    instance = await createApp({ config, database: createDatabase({ file: config.dbFile }), runtime: new StubRuntime() });
    instance.auth.seedAdmin("admin", "admin-pass-123");
    adminCookie = cookieOf(await instance.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "admin", password: "admin-pass-123" } }));
    const created = await instance.app.inject({ method: "POST", url: "/api/admin/users", headers: { cookie: adminCookie }, payload: { username: "alice", displayName: "Alice" } });
    aliceCookie = cookieOf(await instance.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "alice", password: created.json().initialPassword } }));
    const capabilityId = seedPublishedCapability(instance.database);
    const session = await instance.app.inject({ method: "POST", url: "/api/workspaces/team/sessions", headers: { cookie: aliceCookie }, payload: { capabilityId } });
    aliceSession = session.json().id;
  });

  afterEach(async () => {
    await instance.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function submitDraft(cookie = aliceCookie, body: Record<string, unknown> = DRAFT, sid = aliceSession) {
    const res = await instance.app.inject({ method: "POST", url: `/api/workspaces/team/sessions/${sid}/playbooks`, headers: { cookie }, payload: body });
    return res;
  }

  it("member submits a draft -> pending; admin edits, approves -> published and searchable", async () => {
    const submitted = await submitDraft();
    expect(submitted.statusCode).toBe(201);
    const playbook = submitted.json<PlaybookInfo>();
    expect(playbook.status).toBe("pending");
    expect(playbook.sourceSessionId).toBe(aliceSession);
    expect(playbook.createdBy).toBeTruthy();

    const mine = await instance.app.inject({ method: "GET", url: "/api/playbooks/mine", headers: { cookie: aliceCookie } });
    expect(mine.json().map((p: PlaybookInfo) => p.id)).toEqual([playbook.id]);

    const pendingList = await instance.app.inject({ method: "GET", url: "/api/admin/playbooks?status=pending", headers: { cookie: adminCookie } });
    expect(pendingList.json()).toHaveLength(1);

    const edited = await instance.app.inject({ method: "PATCH", url: `/api/admin/playbooks/${playbook.id}`, headers: { cookie: adminCookie }, payload: { ...DRAFT, title: "住院登记 208 对象名无效排查方案" } });
    expect(edited.statusCode).toBe(200);

    const approved = await instance.app.inject({ method: "POST", url: `/api/admin/playbooks/${playbook.id}/review`, headers: { cookie: adminCookie }, payload: { action: "approve", note: "口径准确", ...CLASSIFICATION } });
    expect(approved.json()).toMatchObject({ status: "published", reviewNote: "口径准确" });

    const search = await instance.app.inject({ method: "GET", url: "/api/playbooks/search?q=208", headers: { cookie: aliceCookie } });
    expect(search.json().map((p: KnowledgeSearchHit) => p.id)).toEqual([playbook.id]);
    const hit = search.json<KnowledgeSearchHit[]>()[0];
    expect(hit).toMatchObject({
      id: playbook.id,
      product: CLASSIFICATION.product,
      category: CLASSIFICATION.category,
      version: 1,
    });
    expect(hit.snippet).toContain("208");
    expect(hit.matchedFields).toContain("错误码");
    expect(hit.score).toBeGreaterThan(0);

    // Multi-keyword queries recall on any token, not the whole string.
    const multi = await instance.app.inject({ method: "GET", url: "/api/playbooks/search?q=" + encodeURIComponent("对象名无效 208 brryxx"), headers: { cookie: aliceCookie } });
    expect(multi.json().map((p: KnowledgeSearchHit) => p.id)).toEqual([playbook.id]);

    // Two-character Chinese words fall back to LIKE because trigram needs 3+ chars.
    const short = await instance.app.inject({ method: "GET", url: "/api/playbooks/search?q=" + encodeURIComponent("住院"), headers: { cookie: aliceCookie } });
    expect(short.json().map((p: KnowledgeSearchHit) => p.id)).toContain(playbook.id);

    const filtered = await instance.app.inject({
      method: "GET",
      url: "/api/playbooks/search?q=208&product=" + encodeURIComponent(CLASSIFICATION.product),
      headers: { cookie: aliceCookie },
    });
    expect(filtered.json().map((p: KnowledgeSearchHit) => p.id)).toEqual([playbook.id]);
    const wrongFilter = await instance.app.inject({
      method: "GET",
      url: "/api/playbooks/search?q=208&product=" + encodeURIComponent("不存在的产品"),
      headers: { cookie: aliceCookie },
    });
    expect(wrongFilter.json()).toEqual([]);

    const miss = await instance.app.inject({ method: "GET", url: "/api/playbooks/search?q=门诊药房", headers: { cookie: aliceCookie } });
    expect(miss.json()).toEqual([]);
  });

  it("pending drafts are invisible in search; other members cannot read them; reject requires note", async () => {
    const playbook = (await submitDraft()).json<PlaybookInfo>();
    const search = await instance.app.inject({ method: "GET", url: "/api/playbooks/search?q=208", headers: { cookie: adminCookie } });
    expect(search.json()).toEqual([]);

    const bobCreated = await instance.app.inject({ method: "POST", url: "/api/admin/users", headers: { cookie: adminCookie }, payload: { username: "bob", displayName: "Bob" } });
    const bobCookie = cookieOf(await instance.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "bob", password: bobCreated.json().initialPassword } }));
    const bobRead = await instance.app.inject({ method: "GET", url: `/api/playbooks/${playbook.id}`, headers: { cookie: bobCookie } });
    expect(bobRead.statusCode).toBe(404);
    const bobEdit = await instance.app.inject({ method: "PATCH", url: `/api/playbooks/${playbook.id}`, headers: { cookie: bobCookie }, payload: DRAFT });
    expect(bobEdit.statusCode).toBe(403);

    const rejectNoNote = await instance.app.inject({ method: "POST", url: `/api/admin/playbooks/${playbook.id}/review`, headers: { cookie: adminCookie }, payload: { action: "reject" } });
    expect(rejectNoNote.statusCode).toBe(400);
    const rejected = await instance.app.inject({ method: "POST", url: `/api/admin/playbooks/${playbook.id}/review`, headers: { cookie: adminCookie }, payload: { action: "reject", note: "steps 缺权限检查" } });
    expect(rejected.json()).toMatchObject({ status: "rejected", reviewNote: "steps 缺权限检查" });
  });

  it("owner can fix own pending draft; validation rejects empty steps/title; foreign session rejected", async () => {
    const playbook = (await submitDraft()).json<PlaybookInfo>();
    const fixed = await instance.app.inject({ method: "PATCH", url: `/api/playbooks/${playbook.id}`, headers: { cookie: aliceCookie }, payload: { ...DRAFT, steps: [...DRAFT.steps, "确认应用账号 DEFAULT_SCHEMA"] } });
    expect(fixed.json().steps).toHaveLength(4);

    const noSteps = await submitDraft(aliceCookie, { ...DRAFT, steps: [] });
    expect(noSteps.statusCode).toBe(400);
    const noTitle = await submitDraft(aliceCookie, { ...DRAFT, title: "  " });
    expect(noTitle.statusCode).toBe(400);

    const bobCreated = await instance.app.inject({ method: "POST", url: "/api/admin/users", headers: { cookie: adminCookie }, payload: { username: "bob", displayName: "Bob" } });
    const bobCookie = cookieOf(await instance.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "bob", password: bobCreated.json().initialPassword } }));
    const foreign = await submitDraft(bobCookie, DRAFT, aliceSession);
    expect(foreign.statusCode).toBe(404);
  });

  it("offline removes a published playbook from search", async () => {
    const playbook = (await submitDraft()).json<PlaybookInfo>();
    await instance.app.inject({ method: "POST", url: `/api/admin/playbooks/${playbook.id}/review`, headers: { cookie: adminCookie }, payload: { action: "approve", ...CLASSIFICATION } });
    const off = await instance.app.inject({ method: "POST", url: `/api/admin/playbooks/${playbook.id}/review`, headers: { cookie: adminCookie }, payload: { action: "offline" } });
    expect(off.json().status).toBe("offline");
    const search = await instance.app.inject({ method: "GET", url: "/api/playbooks/search?q=208", headers: { cookie: adminCookie } });
    expect(search.json()).toEqual([]);
  });

  it("admin surface is closed to members", async () => {
    const list = await instance.app.inject({ method: "GET", url: "/api/admin/playbooks", headers: { cookie: aliceCookie } });
    expect(list.statusCode).toBe(403);
  });

  it("stores evidence uploads and lets admins fetch the original attachment", async () => {
    const uploaded = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/team/sessions/${aliceSession}/uploads`,
      headers: { cookie: aliceCookie },
      payload: { filename: "error.png", mimeType: "image/png", dataBase64: PNG_BASE64 },
    });
    expect(uploaded.statusCode).toBe(201);
    const uploadId = uploaded.json().id;

    const submitted = await submitDraft(aliceCookie, {
      ...DRAFT,
      evidence: {
        problemText: "保存时报对象名无效，附报错截图",
        uploads: [uploadId],
        keyMessages: [{ role: "user", excerpt: "保存失败，提示对象名无效" }],
      },
    });
    expect(submitted.statusCode).toBe(201);
    const playbook = submitted.json<PlaybookInfo>();
    expect(playbook.evidence?.problemText).toBe("保存时报对象名无效，附报错截图");
    expect(playbook.evidence?.uploads).toEqual([
      expect.objectContaining({ id: uploadId, filename: "error.png", kind: "image" }),
    ]);

    const content = await instance.app.inject({
      method: "GET",
      url: `/api/uploads/${uploadId}/content`,
      headers: { cookie: adminCookie },
    });
    expect(content.statusCode).toBe(200);

    const bad = await submitDraft(aliceCookie, {
      ...DRAFT,
      evidence: { problemText: "附件丢失", uploads: ["missing-upload"] },
    });
    expect(bad.statusCode).toBe(400);
  });

  it("requires classification and supports replace versioning", async () => {
    const first = (await submitDraft()).json<PlaybookInfo>();
    const noClassification = await instance.app.inject({
      method: "POST",
      url: `/api/admin/playbooks/${first.id}/review`,
      headers: { cookie: adminCookie },
      payload: { action: "approve" },
    });
    expect(noClassification.statusCode).toBe(400);

    const approved = await instance.app.inject({
      method: "POST",
      url: `/api/admin/playbooks/${first.id}/review`,
      headers: { cookie: adminCookie },
      payload: { action: "approve", ...CLASSIFICATION },
    });
    expect(approved.json()).toMatchObject({ status: "published", version: 1, product: CLASSIFICATION.product });

    const second = (await submitDraft()).json<PlaybookInfo>();
    const similar = await instance.app.inject({
      method: "GET",
      url: `/api/admin/playbooks/${second.id}/similar`,
      headers: { cookie: adminCookie },
    });
    expect(similar.json().map((match: { playbook: PlaybookInfo }) => match.playbook.id)).toContain(first.id);

    const replaced = await instance.app.inject({
      method: "POST",
      url: `/api/admin/playbooks/${second.id}/review`,
      headers: { cookie: adminCookie },
      payload: { action: "approve", mode: "replace", supersedesId: first.id, ...CLASSIFICATION },
    });
    expect(replaced.json()).toMatchObject({
      status: "published",
      version: 2,
      supersedesId: first.id,
      product: CLASSIFICATION.product,
    });

    const superseded = await instance.app.inject({
      method: "GET",
      url: "/api/admin/playbooks?status=superseded",
      headers: { cookie: adminCookie },
    });
    expect(superseded.json()).toEqual([
      expect.objectContaining({ id: first.id, supersededBy: second.id }),
    ]);

    const search = await instance.app.inject({
      method: "GET",
      url: "/api/playbooks/search?q=208",
      headers: { cookie: aliceCookie },
    });
    expect(search.json().map((p: PlaybookInfo) => p.id)).toEqual([second.id]);
  });

  it("manages taxonomy dictionary and keeps it admin-only", async () => {
    const created = await instance.app.inject({
      method: "POST",
      url: "/api/admin/taxonomy",
      headers: { cookie: adminCookie },
      payload: { type: "product", name: "HIS-住院", aliases: ["住院系统", "HIS"] },
    });
    expect(created.statusCode).toBe(201);
    const taxonomy = created.json();

    const list = await instance.app.inject({
      method: "GET",
      url: "/api/admin/taxonomy?type=product",
      headers: { cookie: adminCookie },
    });
    expect(list.json()).toEqual([
      expect.objectContaining({ id: taxonomy.id, name: "HIS-住院", aliases: ["住院系统", "HIS"] }),
    ]);

    const memberCreate = await instance.app.inject({
      method: "POST",
      url: "/api/admin/taxonomy",
      headers: { cookie: aliceCookie },
      payload: { type: "category", name: "越权分类" },
    });
    expect(memberCreate.statusCode).toBe(403);

    const patched = await instance.app.inject({
      method: "PATCH",
      url: `/api/admin/taxonomy/${taxonomy.id}`,
      headers: { cookie: adminCookie },
      payload: { aliases: ["住院"] },
    });
    expect(patched.json()).toMatchObject({ aliases: ["住院"] });

    const deleted = await instance.app.inject({
      method: "DELETE",
      url: `/api/admin/taxonomy/${taxonomy.id}`,
      headers: { cookie: adminCookie },
    });
    expect(deleted.json()).toEqual({ deleted: true, id: taxonomy.id });
  });

  it("records feedback and exposes knowledge stats", async () => {
    const playbook = (await submitDraft()).json<PlaybookInfo>();
    await instance.app.inject({
      method: "POST",
      url: `/api/admin/playbooks/${playbook.id}/review`,
      headers: { cookie: adminCookie },
      payload: { action: "approve", ...CLASSIFICATION },
    });

    const search = await instance.app.inject({
      method: "GET",
      url: "/api/playbooks/search?q=208",
      headers: { cookie: aliceCookie },
    });
    expect(search.json()).toHaveLength(1);

    const helpful = await instance.app.inject({
      method: "POST",
      url: `/api/playbooks/${playbook.id}/feedback`,
      headers: { cookie: aliceCookie },
      payload: { helpful: true, query: "208" },
    });
    expect(helpful.json()).toMatchObject({ helpfulCount: 1, notHelpfulCount: 0, usageCount: 1 });

    const notHelpful = await instance.app.inject({
      method: "POST",
      url: `/api/playbooks/${playbook.id}/feedback`,
      headers: { cookie: aliceCookie },
      payload: { helpful: false, query: "208" },
    });
    expect(notHelpful.json()).toMatchObject({ helpfulCount: 1, notHelpfulCount: 1, usageCount: 2 });

    const stats = await instance.app.inject({
      method: "GET",
      url: "/api/admin/knowledge/stats",
      headers: { cookie: adminCookie },
    });
    expect(stats.json()).toMatchObject({
      published: 1,
      pending: 0,
      searches: 1,
      zeroHitSearches: 0,
      feedback: 2,
      helpfulRate: 0.5,
    });

    const pending = (await submitDraft()).json<PlaybookInfo>();
    const pendingFeedback = await instance.app.inject({
      method: "POST",
      url: `/api/playbooks/${pending.id}/feedback`,
      headers: { cookie: aliceCookie },
      payload: { helpful: true },
    });
    expect(pendingFeedback.statusCode).toBe(404);
  });

  it("lists stale published knowledge and lets an admin re-verify it", async () => {
    const playbook = (await submitDraft()).json<PlaybookInfo>();
    await instance.app.inject({
      method: "POST",
      url: `/api/admin/playbooks/${playbook.id}/review`,
      headers: { cookie: adminCookie },
      payload: { action: "approve", ...CLASSIFICATION },
    });

    const repo = new Repository(instance.database);
    repo.updatePlaybook("team", playbook.id, { lastVerifiedAt: "2020-01-01T00:00:00.000Z" });

    const stale = await instance.app.inject({
      method: "GET",
      url: "/api/admin/playbooks/stale",
      headers: { cookie: adminCookie },
    });
    expect(stale.json().map((p: PlaybookInfo) => p.id)).toContain(playbook.id);

    const verified = await instance.app.inject({
      method: "POST",
      url: `/api/admin/playbooks/${playbook.id}/verify`,
      headers: { cookie: adminCookie },
      payload: {},
    });
    expect(verified.json().lastVerifiedAt).not.toBe("2020-01-01T00:00:00.000Z");

    const after = await instance.app.inject({
      method: "GET",
      url: "/api/admin/playbooks/stale",
      headers: { cookie: adminCookie },
    });
    expect(after.json()).toEqual([]);
  });

  it("scopes search and detail reads to the caller's workspace", async () => {
    const repo = new Repository(instance.database);
    repo.createWorkspace("other", "Other Workspace");
    const foreign = repo.createPlaybook({
      id: "foreign-playbook",
      workspaceId: "other",
      title: "其他 workspace 的对象名无效 208",
      symptom: "对象名无效，错误码 208",
      steps: ["检查对象"],
      status: "published",
    });

    const search = await instance.app.inject({ method: "GET", url: "/api/playbooks/search?q=208", headers: { cookie: aliceCookie } });
    expect(search.json().map((p: PlaybookInfo) => p.id)).not.toContain(foreign.id);

    const read = await instance.app.inject({ method: "GET", url: `/api/playbooks/${foreign.id}`, headers: { cookie: aliceCookie } });
    expect(read.statusCode).toBe(404);
  });

  it("pages search results and reports the total", async () => {
    const repo = new Repository(instance.database);
    for (let index = 0; index < 5; index += 1) {
      repo.createPlaybook({
        id: `paged-${index}`,
        workspaceId: "team",
        title: `分页样本 ${index}：对象名无效 208`,
        symptom: "错误码 208",
        type: "troubleshooting",
        status: "published",
      });
    }

    const first = await instance.app.inject({
      method: "GET",
      url: "/api/playbooks/search-page?q=208&limit=2&offset=0",
      headers: { cookie: aliceCookie },
    });
    expect(first.statusCode).toBe(200);
    const page1 = first.json() as { hits: KnowledgeSearchHit[]; total: number };
    expect(page1.hits).toHaveLength(2);
    expect(page1.total).toBeGreaterThanOrEqual(5);

    const second = await instance.app.inject({
      method: "GET",
      url: "/api/playbooks/search-page?q=208&limit=2&offset=2",
      headers: { cookie: aliceCookie },
    });
    const page2 = second.json() as { hits: KnowledgeSearchHit[]; total: number };
    expect(page2.hits).toHaveLength(2);
    expect(page2.hits.map((hit) => hit.id)).not.toContain(page1.hits[0].id);
  });

  it("filters paged search by content type", async () => {
    const repo = new Repository(instance.database);
    repo.createPlaybook({ id: "type-config", workspaceId: "team", title: "配置项 019000100070 说明", type: "config", status: "published" });
    repo.createPlaybook({ id: "type-sop", workspaceId: "team", title: "维护 019000100070 的操作手册", type: "sop", status: "published" });

    const onlyConfig = await instance.app.inject({
      method: "GET",
      url: "/api/playbooks/search-page?q=019000100070&type=config",
      headers: { cookie: aliceCookie },
    });
    const ids = (onlyConfig.json() as { hits: KnowledgeSearchHit[] }).hits.map((hit) => hit.id);
    expect(ids).toContain("type-config");
    expect(ids).not.toContain("type-sop");
  });

  it("admin search-page includes unpublished entries while member search stays published-only", async () => {
    const pending = (await submitDraft()).json<PlaybookInfo>();

    const adminSearch = await instance.app.inject({
      method: "GET",
      url: `/api/admin/playbooks/search-page?q=${encodeURIComponent("对象名无效")}&limit=100`,
      headers: { cookie: adminCookie },
    });
    expect(adminSearch.statusCode).toBe(200);
    expect((adminSearch.json() as { hits: KnowledgeSearchHit[] }).hits.map((hit) => hit.id)).toContain(pending.id);

    const memberSearch = await instance.app.inject({
      method: "GET",
      url: `/api/playbooks/search-page?q=${encodeURIComponent("对象名无效")}`,
      headers: { cookie: aliceCookie },
    });
    expect((memberSearch.json() as { hits: KnowledgeSearchHit[] }).hits.map((hit) => hit.id)).not.toContain(pending.id);
  });

  it("returns keyword-related published entries and excludes the current entry", async () => {
    const repo = new Repository(instance.database);
    const target = repo.createPlaybook({
      id: "related-target",
      workspaceId: "team",
      title: "住院登记 对象名无效 208",
      symptom: "错误码 208",
      type: "troubleshooting",
      status: "published",
    });
    const shared = repo.createPlaybook({
      id: "related-shared",
      workspaceId: "team",
      title: "门诊处方 对象名无效 208",
      symptom: "错误码 208",
      type: "troubleshooting",
      status: "published",
    });
    repo.createPlaybook({
      id: "related-unrelated",
      workspaceId: "team",
      title: "卡管理 静态二维码配置",
      type: "config",
      status: "published",
    });

    const res = await instance.app.inject({
      method: "GET",
      url: `/api/playbooks/${target.id}/related`,
      headers: { cookie: aliceCookie },
    });
    expect(res.statusCode).toBe(200);
    const ids = (res.json() as KnowledgeSearchHit[]).map((hit) => hit.id);
    expect(ids).toContain(shared.id);
    expect(ids).not.toContain(target.id);
  });

  it("lets an admin correct metadata on a published entry, members cannot", async () => {
    const submitted = await submitDraft();
    const playbookId = submitted.json<PlaybookInfo>().id;
    await instance.app.inject({
      method: "POST",
      url: `/api/admin/playbooks/${playbookId}/review`,
      headers: { cookie: adminCookie },
      payload: { action: "approve", ...CLASSIFICATION },
    });
    const before = (await instance.app.inject({
      method: "GET",
      url: `/api/playbooks/${playbookId}`,
      headers: { cookie: adminCookie },
    }).then((response) => response.json())) as PlaybookInfo;

    const patched = await instance.app.inject({
      method: "PATCH",
      url: `/api/admin/playbooks/${playbookId}/metadata`,
      headers: { cookie: adminCookie },
      payload: { tags: ["brryxx", "补充标签"], errorCodes: ["208", "50000"], type: "config", metadataVerified: true },
    });
    expect(patched.statusCode).toBe(200);
    const updated = patched.json<PlaybookInfo>();
    expect(updated.metadataVerified).toBe(true);
    expect(updated.tags).toContain("补充标签");
    expect(updated.errorCodes).toContain("50000");
    expect(updated.type).toBe("config");
    // A metadata patch must not rewrite the document itself.
    expect(updated.title).toBe(before.title);
    expect(updated.steps).toEqual(before.steps);

    const invalidType = await instance.app.inject({
      method: "PATCH",
      url: `/api/admin/playbooks/${playbookId}/metadata`,
      headers: { cookie: adminCookie },
      payload: { type: "not-a-type" },
    });
    expect(invalidType.statusCode).toBe(400);

    const forbidden = await instance.app.inject({
      method: "PATCH",
      url: `/api/admin/playbooks/${playbookId}/metadata`,
      headers: { cookie: aliceCookie },
      payload: { metadataVerified: true },
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it("refuses to rewrite the body of an imported entry but allows metadata fixes", async () => {
    const repo = new Repository(instance.database);
    repo.createPlaybook({
      id: "imported-entry",
      workspaceId: "team",
      title: "导入条目：检查互认打开云影像",
      type: "config",
      origin: "dingtalk",
      bodyMd: "## 操作步骤\n\n![红框标注](img/01-1.png)\n",
      status: "published",
    });

    // The content endpoint cannot rewrite body_md, so it must not accept the edit.
    const contentEdit = await instance.app.inject({
      method: "PATCH",
      url: "/api/admin/playbooks/imported-entry",
      headers: { cookie: adminCookie },
      payload: { ...DRAFT, product: CLASSIFICATION.product, category: CLASSIFICATION.category },
    });
    expect(contentEdit.statusCode).toBe(409);

    // Metadata is still correctable — that is the intended review action for imports.
    const metadataEdit = await instance.app.inject({
      method: "PATCH",
      url: "/api/admin/playbooks/imported-entry/metadata",
      headers: { cookie: adminCookie },
      payload: { tags: ["019000100070"], metadataVerified: true },
    });
    expect(metadataEdit.statusCode).toBe(200);
    const updated = metadataEdit.json<PlaybookInfo>();
    expect(updated.tags).toContain("019000100070");
    expect(updated.metadataVerified).toBe(true);
    expect(updated.bodyMd).toContain("img/01-1.png");
  });

  it("serves only images recorded on the entry and blocks path traversal", async () => {
    const repo = new Repository(instance.database);
    repo.createPlaybook({
      id: "with-image",
      workspaceId: "team",
      title: "导入条目：带一张截图",
      type: "config",
      origin: "dingtalk",
      images: [{ file: "01-1.png", caption: "配置界面，红框标注选项" }],
      bodyMd: "## 操作步骤\n\n![配置界面](img/01-1.png)\n",
      status: "published",
    });
    const entryDir = join(dir, "knowledge", "with-image");
    mkdirSync(entryDir, { recursive: true });
    writeFileSync(join(entryDir, "01-1.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    writeFileSync(join(entryDir, "secret.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 9, 9]));

    const listed = await instance.app.inject({
      method: "GET",
      url: "/api/knowledge/with-image/images/01-1.png",
      headers: { cookie: aliceCookie },
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.headers["content-type"]).toContain("image/png");

    // Present on disk but not declared by the entry: must not be served.
    const undeclared = await instance.app.inject({
      method: "GET",
      url: "/api/knowledge/with-image/images/secret.png",
      headers: { cookie: aliceCookie },
    });
    expect(undeclared.statusCode).toBe(404);

    const traversal = await instance.app.inject({
      method: "GET",
      url: `/api/knowledge/with-image/images/${encodeURIComponent("../../with-image/secret.png")}`,
      headers: { cookie: aliceCookie },
    });
    expect(traversal.statusCode).toBe(404);
  });

  it("copies evidence attachments into the entry's knowledge directory", async () => {
    const up = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/team/sessions/${aliceSession}/uploads`,
      headers: { cookie: aliceCookie },
      payload: { filename: "报错截图.png", mimeType: "image/png", dataBase64: PNG_BASE64 },
    });
    expect(up.statusCode).toBe(201);
    const uploadId = up.json<UploadInfo>().id;

    const submitted = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/team/sessions/${aliceSession}/playbooks`,
      headers: { cookie: aliceCookie },
      payload: {
        ...DRAFT,
        evidence: { problemText: "打开职工信息时报错，见截图", uploads: [uploadId], keyMessages: [] },
      },
    });
    expect(submitted.statusCode).toBe(201);
    const playbook = submitted.json<PlaybookInfo>();
    expect(playbook.evidence?.uploads[0]?.file).toBe("01-1.png");
    expect(playbook.images.map((image) => image.file)).toEqual(["01-1.png"]);
    expect(existsSync(join(dir, "knowledge", playbook.id, "01-1.png"))).toBe(true);

    const served = await instance.app.inject({
      method: "GET",
      url: `/api/knowledge/${playbook.id}/images/01-1.png`,
      headers: { cookie: aliceCookie },
    });
    expect(served.statusCode).toBe(200);
    expect(served.headers["content-type"]).toContain("image/png");
  });

  it("hard-deleting a session removes its uploads but keeps distilled knowledge", async () => {
    const up = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/team/sessions/${aliceSession}/uploads`,
      headers: { cookie: aliceCookie },
      payload: { filename: "报错截图.png", mimeType: "image/png", dataBase64: PNG_BASE64 },
    });
    const info = up.json<UploadInfo>();
    const submitted = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/team/sessions/${aliceSession}/playbooks`,
      headers: { cookie: aliceCookie },
      payload: {
        ...DRAFT,
        evidence: { problemText: "见截图", uploads: [info.id], keyMessages: [] },
      },
    });
    const playbookId = submitted.json<PlaybookInfo>().id;
    await instance.app.inject({
      method: "POST",
      url: `/api/admin/playbooks/${playbookId}/review`,
      headers: { cookie: adminCookie },
      payload: { action: "approve", ...CLASSIFICATION },
    });
    expect(existsSync(join(dir, "uploads", info.userId, aliceSession, basename(info.storedPath)))).toBe(true);

    const deleted = await instance.app.inject({
      method: "DELETE",
      url: `/api/workspaces/team/sessions/${aliceSession}?hard=true`,
      headers: { cookie: aliceCookie },
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json().cleanup.deletedFiles).toBe(1);

    // Session artifacts are gone…
    expect(existsSync(join(dir, "uploads", info.userId, aliceSession))).toBe(false);
    const rows = instance.database.sqlite.prepare("SELECT COUNT(*) AS c FROM uploads WHERE session_id = ?").get(aliceSession);
    expect(rows.c).toBe(0);
    // …but the knowledge entry keeps its own copy and stays servable.
    expect(existsSync(join(dir, "knowledge", playbookId, "01-1.png"))).toBe(true);
    const served = await instance.app.inject({
      method: "GET",
      url: `/api/knowledge/${playbookId}/images/01-1.png`,
      headers: { cookie: adminCookie },
    });
    expect(served.statusCode).toBe(200);
  });
});
describe("导入条目整篇 Markdown 编辑（v0.8.0）", () => {
  let dir: string;
  let instance: Awaited<ReturnType<typeof createApp>>;
  let adminCookie: string;
  let repo: Repository;
  const IMPORTED_ID = "kb-testimported";
  const BODY = [
    "## 适用范围",
    "",
    "门诊分诊叫号子系统。",
    "",
    "## 操作步骤",
    "",
    "1. 配置 80090010 为启用",
    "",
    "   ![屏上每列显示一个医生](img/01-1.png)",
    "",
    "## 注意事项",
    "",
    "- 显示人数设得多字体小",
    "",
  ].join("\n");

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "workbench-source-edit-"));
    const config = {
      ...loadConfig(),
      devAuth: false,
      dataRoot: dir,
      dbFile: join(dir, "test.db"),
      sessionRoot: join(dir, "sessions"),
      workspaceRoot: join(dir, "workspaces"),
      uploadRoot: join(dir, "uploads"),
      knowledgeRoot: join(dir, "knowledge"),
      authPath: join(dir, "secure/auth.json"),
    };
    const database = createDatabase({ file: config.dbFile });
    instance = await createApp({ config, database, runtime: new StubRuntime() });
    instance.auth.seedAdmin("admin", "admin-pass-123");
    adminCookie = cookieOf(await instance.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "admin", password: "admin-pass-123" } }));
    repo = new Repository(database);
    // 落盘一张图片，模拟导入后的条目
    mkdirSync(join(dir, "knowledge", IMPORTED_ID), { recursive: true });
    writeFileSync(join(dir, "knowledge", IMPORTED_ID, "01-1.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    repo.insertImportedPlaybook({
      id: IMPORTED_ID,
      workspaceId: "team",
      title: "分诊叫号屏启用多医生模式（80090010）",
      type: "config",
      scope: "门诊分诊叫号子系统。",
      steps: ["配置 80090010 为启用"],
      notes: "显示人数设得多字体小",
      product: "门诊分诊叫号子系统",
      category: "功能配置",
      tags: ["80090010"],
      errorCodes: [],
      bodyMd: BODY,
      images: [{ file: "01-1.png", caption: "屏上每列显示一个医生" }],
      sourceUrl: null,
      sourceTitle: "分诊叫号屏幕实现多个医生多个候诊病人模式",
      confidence: "high",
    });
  });

  afterEach(async () => {
    await instance.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("GET source 返回可编辑的整篇 Markdown，且能原样解析回同一字段", async () => {
    const res = await instance.app.inject({ method: "GET", url: `/api/admin/playbooks/${IMPORTED_ID}/source`, headers: { cookie: adminCookie } });
    expect(res.statusCode).toBe(200);
    const { markdown } = res.json<{ markdown: string }>();
    expect(markdown).toContain("title: 分诊叫号屏启用多医生模式");
    expect(markdown).toContain("## 操作步骤");
    expect(markdown).toContain("## 图片说明");
    expect(markdown).toContain("img/01-1.png");

    // 未修改直接保存 → 字段不漂移
    const saved = await instance.app.inject({ method: "PUT", url: `/api/admin/playbooks/${IMPORTED_ID}/source`, headers: { cookie: adminCookie }, payload: { markdown } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ id: IMPORTED_ID, title: "分诊叫号屏启用多医生模式（80090010）", type: "config" });
  });

  it("PUT 修改正文后检索索引同步更新，图片清单保留", async () => {
    const res = await instance.app.inject({ method: "GET", url: `/api/admin/playbooks/${IMPORTED_ID}/source`, headers: { cookie: adminCookie } });
    const markdown = res.json<{ markdown: string }>().markdown.replace("显示人数设得多字体小", "显示人数设得多字体小（新增校验说明）");
    const saved = await instance.app.inject({ method: "PUT", url: `/api/admin/playbooks/${IMPORTED_ID}/source`, headers: { cookie: adminCookie }, payload: { markdown } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json<PlaybookInfo>().images).toHaveLength(1);

    const search = await instance.app.inject({ method: "GET", url: "/api/playbooks/search?q=" + encodeURIComponent("新增校验说明"), headers: { cookie: adminCookie } });
    expect(search.json<KnowledgeSearchHit[]>().map((hit) => hit.id)).toContain(IMPORTED_ID);
  });

  it("引用未上传的图片会被拒绝且不落库", async () => {
    const res = await instance.app.inject({ method: "GET", url: `/api/admin/playbooks/${IMPORTED_ID}/source`, headers: { cookie: adminCookie } });
    const markdown = res.json<{ markdown: string }>().markdown.replace("img/01-1.png", "img/missing.png").replace("`img/01-1.png`", "`img/missing.png`");
    const saved = await instance.app.inject({ method: "PUT", url: `/api/admin/playbooks/${IMPORTED_ID}/source`, headers: { cookie: adminCookie }, payload: { markdown } });
    expect(saved.statusCode).toBe(400);
    expect(saved.json<{ error: string }>().error).toContain("图片不存在");
    const after = repo.getPlaybook("team", IMPORTED_ID);
    expect(after?.bodyMd).toBe(BODY);
  });

  it("补图后可直接在正文与说明中引用", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString("base64");
    const uploaded = await instance.app.inject({
      method: "POST",
      url: `/api/admin/playbooks/${IMPORTED_ID}/images`,
      headers: { cookie: adminCookie },
      payload: { fileName: "新截图.png", data: png },
    });
    expect(uploaded.statusCode).toBe(200);
    const file = uploaded.json<{ file: string }>().file;
    expect(existsSync(join(dir, "knowledge", IMPORTED_ID, file))).toBe(true);
    expect(repo.getPlaybook("team", IMPORTED_ID)?.images.map((image) => image.file)).toContain(file);

    const res = await instance.app.inject({ method: "GET", url: `/api/admin/playbooks/${IMPORTED_ID}/source`, headers: { cookie: adminCookie } });
    const markdown = res
      .json<{ markdown: string }>()
      .markdown.replace("## 图片说明", `![新截图说明](img/${file})\n\n## 图片说明`)
      .replace("`img/01-1.png`：屏上每列显示一个医生", `\`img/01-1.png\`：屏上每列显示一个医生\n- \`img/${file}\`：新截图说明`);
    const saved = await instance.app.inject({ method: "PUT", url: `/api/admin/playbooks/${IMPORTED_ID}/source`, headers: { cookie: adminCookie }, payload: { markdown } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json<PlaybookInfo>().images).toHaveLength(2);
  });

  it("会话沉淀条目不允许走整篇编辑", async () => {
    const capabilityId = seedPublishedCapability(instance.database);
    const session = await instance.app.inject({ method: "POST", url: "/api/workspaces/team/sessions", headers: { cookie: adminCookie }, payload: { capabilityId } });
    const submitted = await instance.app.inject({ method: "POST", url: `/api/workspaces/team/sessions/${session.json().id}/playbooks`, headers: { cookie: adminCookie }, payload: DRAFT });
    const id = submitted.json<PlaybookInfo>().id;
    const res = await instance.app.inject({ method: "GET", url: `/api/admin/playbooks/${id}/source`, headers: { cookie: adminCookie } });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: string }>().error).toContain("仅导入");
  });
});
