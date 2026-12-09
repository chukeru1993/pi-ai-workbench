import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app.ts";
import { loadConfig } from "../config.ts";
import { seedPublishedCapability } from "./test-support.ts";
import { createDatabase } from "@workbench/database";
import type { AgentRuntime, RuntimeImage } from "@workbench/agent-runtime";
import type { MemberStats, SessionMessage } from "@workbench/shared";

class StubRuntime implements AgentRuntime {
  private readonly live = new Set<string>();
  async createSession(input: { workspaceId: string; cwd: string; id: string }) {
    this.live.add(input.id);
    return { sessionFile: `/tmp/${input.id}.jsonl`, model: "test/model" };
  }
  async sendMessage(sessionId: string, text: string, taskId?: string, images?: RuntimeImage[]) {
    if (!this.live.has(sessionId)) throw new Error("not live");
    return { taskId: taskId ?? "t1", queued: false };
  }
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

describe("GET /api/workspaces/:wid/mystats", () => {
  let dir: string;
  let instance: Awaited<ReturnType<typeof createApp>>;
  let adminCookie: string;
  let aliceCookie: string;
  let bobCookie: string;
  let aliceSession: string;
  let capabilityId: string;
  let capabilityName: string;

  const createSessionFor = async (cookie: string, capability: string): Promise<string> => {
    const created = await instance.app.inject({
      method: "POST",
      url: "/api/workspaces/team/sessions",
      headers: { cookie },
      payload: { capabilityId: capability },
    });
    expect(created.statusCode).toBe(201);
    return created.json<{ id: string }>().id;
  };

  const sendTask = async (cookie: string, sessionId: string, text: string): Promise<void> => {
    const sent = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/team/sessions/${sessionId}/messages`,
      headers: { cookie },
      payload: { text },
    });
    expect([201, 202]).toContain(sent.statusCode);
  };

  const submitKnowledge = async (cookie: string, sessionId: string, title: string, publish: boolean): Promise<void> => {
    const submitted = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/team/sessions/${sessionId}/playbooks`,
      headers: { cookie },
      payload: {
        title,
        symptom: "症状",
        steps: ["第一步"],
        solution: "处理完成",
        evidence: { problemText: "打开页面报错", uploads: [], keyMessages: [] },
      },
    });
    expect(submitted.statusCode).toBe(201);
    const playbook = submitted.json<{ id: string }>();
    if (publish) {
      const approved = await instance.app.inject({
        method: "POST",
        url: `/api/admin/playbooks/${playbook.id}/review`,
        headers: { cookie: adminCookie },
        payload: { action: "approve", product: "HIS", category: "故障排查" },
      });
      expect(approved.statusCode).toBe(200);
    }
  };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "workbench-stats-test-"));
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
    const mkMember = async (username: string) => {
      const created = await instance.app.inject({ method: "POST", url: "/api/admin/users", headers: { cookie: adminCookie }, payload: { username, displayName: username } });
      return cookieOf(await instance.app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password: created.json().initialPassword } }));
    };
    aliceCookie = await mkMember("alice");
    bobCookie = await mkMember("bob");
    const seeded = seedPublishedCapability(instance.database);
    capabilityId = seeded;
    capabilityName = "测试能力";
  });

  afterEach(async () => {
    await instance.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("aggregates only the caller's own sessions, tasks and knowledge", async () => {
    const aliceSession1 = await createSessionFor(aliceCookie, capabilityId);
    const aliceSession2 = await createSessionFor(aliceCookie, capabilityId);
    const bobSession = await createSessionFor(bobCookie, capabilityId);
    await sendTask(aliceCookie, aliceSession1, "第一条");
    await sendTask(aliceCookie, aliceSession1, "第二条");
    await submitKnowledge(aliceCookie, aliceSession1, "Alice 的方案", true);
    await submitKnowledge(bobCookie, bobSession, "Bob 的方案", false);

    const response = await instance.app.inject({
      method: "GET",
      url: "/api/workspaces/team/mystats?days=30",
      headers: { cookie: aliceCookie },
    });
    expect(response.statusCode).toBe(200);
    const stats = response.json<MemberStats>();

    // Bob's session and knowledge must not leak into Alice's numbers.
    expect(stats.overview.sessions).toBe(2);
    expect(stats.overview.taskRuns).toBe(2);
    expect(stats.overview.knowledgeSubmitted).toBe(1);
    expect(stats.overview.knowledgePublished).toBe(1);
    expect(stats.overview.activeDays).toBeGreaterThanOrEqual(1);

    const capabilityEntry = stats.byCapability.find((item) => item.capabilityId === capabilityId);
    expect(capabilityEntry?.name).toBe(capabilityName);
    expect(capabilityEntry?.count).toBe(2);

    expect(stats.dailyTrend).toHaveLength(30);
    const today = stats.dailyTrend[stats.dailyTrend.length - 1];
    expect(today.sessions).toBe(2);
    expect(today.knowledge).toBe(1);

    expect(stats.knowledgeByStatus.published).toBe(1);
    expect(stats.knowledgeByStatus.pending ?? 0).toBe(0);
  });

  it("caps the range to 1..365 days and buckets by day", async () => {
    const session = await createSessionFor(aliceCookie, capabilityId);
    await sendTask(aliceCookie, session, "查询");

    const year = await instance.app.inject({
      method: "GET",
      url: "/api/workspaces/team/mystats?days=9999",
      headers: { cookie: aliceCookie },
    });
    expect(year.json<MemberStats>().dailyTrend).toHaveLength(365);

    const single = await instance.app.inject({
      method: "GET",
      url: "/api/workspaces/team/mystats?days=1",
      headers: { cookie: aliceCookie },
    });
    const stats = single.json<MemberStats>();
    expect(stats.dailyTrend).toHaveLength(1);
    expect(stats.dailyTrend[0].sessions).toBe(1);
    expect(stats.range.days).toBe(1);
  });
});
