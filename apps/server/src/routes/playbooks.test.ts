import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
});