import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app.ts";
import { loadConfig } from "../config.ts";
import { createDatabase } from "@workbench/database";
import type { AgentRuntime } from "@workbench/agent-runtime";
import type { CapabilityInfo, DbConnectionInfo, SessionMessage } from "@workbench/shared";

class StubRuntime implements AgentRuntime {
  private readonly live = new Map<string, unknown>();
  lastProfile: unknown = null;
  async createSession(input: { workspaceId: string; cwd: string; id: string; profile?: unknown }) {
    this.live.set(input.id, true);
    this.lastProfile = input.profile ?? null;
    return { sessionFile: `/tmp/${input.id}.jsonl`, model: "test/model" };
  }
  async sendMessage(sessionId: string, _text: string, taskId?: string) {
    if (!this.live.has(sessionId)) throw new Error("not live");
    return { taskId: taskId ?? "t1", queued: false };
  }
  async steer() { return "handled" as const; }
  getThinkingLevel() { return { level: "high", available: ["off", "low", "high", "max"] }; }
  setThinkingLevel(_sessionId: string, level: string) { return { level, available: ["off", "low", "high", "max"] }; }
  async interrupt() {}
  async resumeSession(sessionId: string) { this.live.set(sessionId, true); }
  async getHistory(): Promise<SessionMessage[]> { return []; }
  subscribe() { return () => {}; }
  async disposeSession(sessionId: string) { this.live.delete(sessionId); }
  hasSession(sessionId: string) { return this.live.has(sessionId); }
}

function cookieOf(response: { headers: Record<string, unknown> }): string {
  const raw = response.headers["set-cookie"];
  return String(Array.isArray(raw) ? raw[0] : raw).split(";")[0];
}

describe("Capability cards (M2)", () => {
  let dir: string;
  let instance: Awaited<ReturnType<typeof createApp>>;
  let runtime: StubRuntime;
  let adminCookie: string;
  let memberCookie: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "workbench-cap-test-"));
    const config = {
      ...loadConfig(),
      devAuth: false,
      dataRoot: dir,
      model: { provider: "deepseek", modelId: "deepseek-flash" },
      dbFile: join(dir, "test.db"),
      sessionRoot: join(dir, "sessions"),
      workspaceRoot: join(dir, "workspaces"),
      skillsRoot: join(dir, "resources", "skills"),
      authPath: join(dir, "secure/auth.json"),
    };
    const demoDir = join(config.skillsRoot, "demo-skill");
    mkdirSync(demoDir, { recursive: true });
    writeFileSync(join(demoDir, "SKILL.md"), "---\nname: demo-skill\ndescription: 研究\n---\n\n# Demo\n");
    const database = createDatabase({ file: config.dbFile });
    runtime = new StubRuntime();
    instance = await createApp({ config, database, runtime });
    instance.credentials.setOverride("deepseek", "test-key");
    instance.auth.seedAdmin("admin", "admin-pass-123");
    adminCookie = cookieOf(await instance.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "admin", password: "admin-pass-123" } }));
    const created = await instance.app.inject({ method: "POST", url: "/api/admin/users", headers: { cookie: adminCookie }, payload: { username: "member", displayName: "Member" } });
    memberCookie = cookieOf(await instance.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "member", password: created.json().initialPassword } }));
  });

  afterEach(async () => {
    await instance.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const admin = () => ({ cookie: adminCookie });
  const member = () => ({ cookie: memberCookie });

  async function createCard(overrides: Record<string, unknown> = {}) {
    const res = await instance.app.inject({
      method: "POST",
      url: "/api/admin/capabilities",
      headers: admin(),
      payload: {
        name: "自然语言转 SQL",
        description: "HIS 查询脚本生成",
        icon: "🗄️",
        category: "数据",
        intro: "描述你的查询需求，我来生成 SQL Server 脚本。",
        examples: ["查询当前在院患者名单"],
        profile: { skills: ["demo-skill"], tools: ["read", "grep", "find", "ls"], systemPrompt: "你是 HIS 查询助手。" },
        ...overrides,
      },
    });
    expect(res.statusCode).toBe(201);
    return res.json<CapabilityInfo & { profile: { systemPrompt: string | null; skills: string[] } }>();
  }

  it("draft cards are invisible to members; publish gate validates skills and credentials", async () => {
    const card = await createCard();
    const memberList = await instance.app.inject({ method: "GET", url: "/api/capabilities", headers: member() });
    expect(memberList.json()).toEqual([]);
    const memberRead = await instance.app.inject({ method: "GET", url: `/api/capabilities/${card.id}`, headers: member() });
    expect(memberRead.statusCode).toBe(404);
    const adminRead = await instance.app.inject({ method: "GET", url: `/api/capabilities/${card.id}`, headers: admin() });
    expect(adminRead.statusCode).toBe(200);

    const badSkill = await instance.app.inject({ method: "POST", url: `/api/admin/capabilities/${card.id}/status`, headers: admin(), payload: { status: "published" } });
    expect(badSkill.statusCode).toBe(200); // demo-skill exists + credentials overridden
    const unknown = await createCard({ name: "坏卡片", profile: { skills: ["does-not-exist"] } });
    const blocked = await instance.app.inject({ method: "POST", url: `/api/admin/capabilities/${unknown.id}/status`, headers: admin(), payload: { status: "published" } });
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json().error).toContain("does-not-exist");

    const toolWithoutConnection = await createCard({
      name: "查库卡片",
      profile: { skills: [], tools: ["db_query"] },
    });
    const blockedTools = await instance.app.inject({
      method: "POST",
      url: `/api/admin/capabilities/${toolWithoutConnection.id}/status`,
      headers: admin(),
      payload: { status: "published" },
    });
    expect(blockedTools.statusCode).toBe(400);
    expect(blockedTools.json().error).toContain("未配置数据库连接");

    const published = await instance.app.inject({ method: "GET", url: "/api/capabilities", headers: member() });
    expect(published.json().map((c: CapabilityInfo) => c.id)).toEqual([card.id]);
    expect(published.json()[0].profile.systemPrompt).toBe("你是 HIS 查询助手。");
  });

  it("stores database allowlists, validates ids and clears links on delete", async () => {
    const createdConnection = await instance.app.inject({
      method: "POST",
      url: "/api/admin/db-connections",
      headers: admin(),
      payload: {
        name: "HIS 测试库",
        kind: "sqlserver",
        host: "127.0.0.1",
        port: 1433,
        databaseName: "HISDB",
        username: "readonly",
        password: "secret-pass",
      },
    });
    expect(createdConnection.statusCode).toBe(201);
    const connection = createdConnection.json() as DbConnectionInfo;

    const card = await createCard({ dbConnectionIds: [connection.id] });
    expect((card as unknown as { dbConnectionIds: string[] }).dbConnectionIds).toEqual([connection.id]);

    const detail = await instance.app.inject({
      method: "GET",
      url: `/api/capabilities/${card.id}`,
      headers: admin(),
    });
    expect(detail.json().dbConnectionIds).toEqual([connection.id]);

    const invalid = await instance.app.inject({
      method: "POST",
      url: "/api/admin/capabilities",
      headers: admin(),
      payload: { name: "坏连接", dbConnectionIds: ["missing-id"] },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error).toContain("missing-id");

    const queryOnly = await createCard({
      name: "只勾查询工具",
      dbConnectionIds: [connection.id],
      profile: { skills: [], tools: ["db_query"] },
    });
    const blockedCombo = await instance.app.inject({
      method: "POST",
      url: `/api/admin/capabilities/${queryOnly.id}/status`,
      headers: admin(),
      payload: { status: "published" },
    });
    expect(blockedCombo.statusCode).toBe(400);
    expect(blockedCombo.json().error).toContain("db_list_connections");

    const completeCombo = await createCard({
      name: "完整数据库工具",
      dbConnectionIds: [connection.id],
      profile: { skills: [], tools: ["db_list_connections", "db_query"] },
    });
    const publishedCombo = await instance.app.inject({
      method: "POST",
      url: `/api/admin/capabilities/${completeCombo.id}/status`,
      headers: admin(),
      payload: { status: "published" },
    });
    expect(publishedCombo.statusCode).toBe(200);

    await instance.app.inject({
      method: "DELETE",
      url: `/api/admin/db-connections/${connection.id}`,
      headers: admin(),
    });
    const afterDelete = await instance.app.inject({
      method: "GET",
      url: `/api/capabilities/${card.id}`,
      headers: admin(),
    });
    expect(afterDelete.json().dbConnectionIds).toEqual([]);
  });

  it("publish gate rejects tool names the runtime cannot register", async () => {
    const card = await createCard({
      name: "工具名写错的卡片",
      profile: { skills: ["demo-skill"], tools: ["read", "search_playbookz"] },
    });
    const blocked = await instance.app.inject({
      method: "POST",
      url: `/api/admin/capabilities/${card.id}/status`,
      headers: admin(),
      payload: { status: "published" },
    });
    expect(blocked.statusCode).toBe(400);
    // The allowlist is authoritative, so a typo here means the card advertises a tool
    // the Agent can never call — block it at publish time instead of at call time.
    expect(blocked.json().error).toContain("search_playbookz");
  });

  it("serves one tool catalog used by both the editor and the runtime", async () => {
    const catalog = await instance.app.inject({ method: "GET", url: "/api/tools/catalog", headers: admin() });
    expect(catalog.statusCode).toBe(200);
    const entries = catalog.json() as Array<{ name: string; group: string }>;
    const names = entries.map((entry) => entry.name);
    expect(names).toContain("read");
    expect(names).toContain("get_knowledge_image");
    // Every advertised custom tool must be a real custom tool, or the checkbox lies.
    expect(names.filter((name) => name.startsWith("search_") || name.startsWith("get_"))).toEqual(
      expect.arrayContaining(["search_playbooks", "get_playbook", "get_knowledge_image"]),
    );
    expect(new Set(names).size).toBe(names.length);
    expect(entries.every((entry) => ["read", "write", "custom"].includes(entry.group))).toBe(true);
  });

  it("member launches a session from a published card; profile and link are bound", async () => {
    const card = await createCard();
    await instance.app.inject({ method: "POST", url: `/api/admin/capabilities/${card.id}/status`, headers: admin(), payload: { status: "published" } });
    const launched = await instance.app.inject({ method: "POST", url: "/api/workspaces/team/sessions", headers: member(), payload: { capabilityId: card.id } });
    expect(launched.statusCode).toBe(201);
    const session = launched.json();
    expect(session.capabilityId).toBe(card.id);
    expect(session.agentProfileId).toBe(card.profileId);
    expect(session.name).toBe("自然语言转 SQL");
    expect(runtime.lastProfile).toMatchObject({ skills: ["demo-skill"], systemPrompt: "你是 HIS 查询助手。" });

    await instance.app.inject({ method: "POST", url: `/api/admin/capabilities/${card.id}/status`, headers: admin(), payload: { status: "offline" } });
    const offlineLaunch = await instance.app.inject({ method: "POST", url: "/api/workspaces/team/sessions", headers: member(), payload: { capabilityId: card.id } });
    expect(offlineLaunch.statusCode).toBe(404);
    // Existing session keeps working after offline.
    const sent = await instance.app.inject({ method: "POST", url: `/api/workspaces/team/sessions/${session.id}/messages`, headers: member(), payload: { text: "hi" } });
    expect(sent.statusCode).toBe(202);
  });

  it("admin updates card + profile, lists skills with references, and deletes", async () => {
    const card = await createCard();
    const updated = await instance.app.inject({
      method: "PUT",
      url: `/api/admin/capabilities/${card.id}`,
      headers: admin(),
      payload: { name: "SQL 生成", intro: "新引导", examples: ["a", "b"], profile: { skills: ["demo-skill"], systemPrompt: "新人设" } },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().name).toBe("SQL 生成");
    expect(updated.json().profile.systemPrompt).toBe("新人设");
    expect(updated.json().examples).toEqual(["a", "b"]);

    const skills = await instance.app.inject({ method: "GET", url: "/api/admin/skills", headers: admin() });
    expect(skills.statusCode).toBe(200);
    const demo = skills.json().find((s: { name: string }) => s.name === "demo-skill");
    expect(demo.referencedBy).toContain("SQL 生成");
    const memberSkills = await instance.app.inject({ method: "GET", url: "/api/admin/skills", headers: member() });
    expect(memberSkills.statusCode).toBe(403);

    const deleted = await instance.app.inject({ method: "DELETE", url: `/api/admin/capabilities/${card.id}`, headers: admin() });
    expect(deleted.statusCode).toBe(200);
    const list = await instance.app.inject({ method: "GET", url: "/api/admin/capabilities", headers: admin() });
    expect(list.json()).toEqual([]);
  });

  it("admin creates, reads and updates SKILL.md; members are blocked", async () => {
    const draft = "---\nname: created-skill\ndescription: 演示\n---\n\n# Demo\n";
    const created = await instance.app.inject({
      method: "POST",
      url: "/api/admin/skills",
      headers: admin(),
      payload: { content: draft },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual({ folder: "created-skill", name: "created-skill" });

    const read = await instance.app.inject({ method: "GET", url: "/api/admin/skills/created-skill/file", headers: admin() });
    expect(read.json().content).toContain("# Demo");

    const updatedContent = "---\nname: created-skill\ndescription: 新描述\n---\n\n# Demo v2\n";
    const updated = await instance.app.inject({
      method: "PUT",
      url: "/api/admin/skills/created-skill/file",
      headers: admin(),
      payload: { content: updatedContent },
    });
    expect(updated.statusCode).toBe(200);
    const readAfter = await instance.app.inject({ method: "GET", url: "/api/admin/skills/created-skill/file", headers: admin() });
    expect(readAfter.json().content).toContain("# Demo v2");

    const duplicate = await instance.app.inject({
      method: "POST",
      url: "/api/admin/skills",
      headers: admin(),
      payload: { content: draft },
    });
    expect(duplicate.statusCode).toBe(409);

    const missingFrontmatter = await instance.app.inject({
      method: "POST",
      url: "/api/admin/skills",
      headers: admin(),
      payload: { content: "# 没有 frontmatter" },
    });
    expect(missingFrontmatter.statusCode).toBe(400);

    const badFolder = await instance.app.inject({ method: "GET", url: "/api/admin/skills/Bad_Name/file", headers: admin() });
    expect(badFolder.statusCode).toBe(400);

    const memberCreate = await instance.app.inject({
      method: "POST",
      url: "/api/admin/skills",
      headers: member(),
      payload: { content: draft },
    });
    expect(memberCreate.statusCode).toBe(403);
  });

  it("members cannot manage capabilities", async () => {
    const res = await instance.app.inject({ method: "POST", url: "/api/admin/capabilities", headers: member(), payload: { name: "x" } });
    expect(res.statusCode).toBe(403);
  });
});