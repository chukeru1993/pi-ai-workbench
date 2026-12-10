import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app.ts";
import { loadConfig } from "../config.ts";
import { createDatabase } from "@workbench/database";
import type { AgentRuntime, AppAgentEvent } from "@workbench/agent-runtime";
import type { SessionMessage } from "@workbench/shared";

/** In-memory runtime test double: verifies API wiring without a model provider. */
class FakeRuntime implements AgentRuntime {
  private readonly live = new Map<string, { events: Set<(e: AppAgentEvent) => void>; workspaceId: string }>();
  /** Test hook: when armed, sendMessage waits until released (to simulate an abort race). */
  gateArmed = false;
  gateRelease: (() => void) | null = null;
  /** Records profiles passed to createSession for assertions. */
  lastProfile: unknown = null;
  async createSession(input: { workspaceId: string; cwd: string; id: string; profile?: unknown }) {
    this.live.set(input.id, { events: new Set(), workspaceId: input.workspaceId });
    this.lastProfile = input.profile ?? null;
    return {
      sessionFile: `/tmp/${input.id}.jsonl`,
      model: input.profile && (input.profile as { model?: { provider: string; modelId: string } }).model
        ? `${(input.profile as { model: { provider: string } }).model.provider}/custom`
        : "test/model",
    };
  }
  async sendMessage(sessionId: string, text: string, taskId?: string) {
    const entry = this.live.get(sessionId);
    if (!entry) throw new Error("not live");
    if (this.gateArmed) await new Promise<void>((resolve) => { this.gateRelease = resolve; });
    const base = { sessionId, workspaceId: entry.workspaceId, runId: "r1", timestamp: new Date().toISOString() };
    if (!this.interrupted) {
      for (const listener of entry.events) {
        listener({ type: "agent_started", ...base });
        listener({ type: "text_delta", ...base, delta: "echo:" + text });
        listener({ type: "agent_completed", ...base, aborted: false });
      }
    }
    return { taskId: taskId ?? "t1", queued: false };
  }
  interrupted = false;
  async steer() { return "handled" as const; }
  private readonly thinkingLevels = new Map<string, string>();
  getThinkingLevel(sessionId: string) {
    return {
      level: this.thinkingLevels.get(sessionId) ?? "high",
      available: ["off", "low", "high", "max"],
    };
  }
  setThinkingLevel(sessionId: string, level: string) {
    this.thinkingLevels.set(sessionId, level);
    return { level, available: ["off", "low", "high", "max"] };
  }
  async interrupt(sessionId: string) {
    const entry = this.live.get(sessionId);
    if (!entry) return;
    this.interrupted = true;
    this.gateRelease?.();
    this.gateRelease = null;
    for (const listener of entry.events) {
      listener({ type: "execution_interrupted", sessionId, workspaceId: entry.workspaceId, runId: "r1", timestamp: new Date().toISOString() });
    }
  }
  async resumeSession(sessionId: string, _file: string, _cwd: string, workspaceId: string) {
    if (!this.live.has(sessionId)) this.live.set(sessionId, { events: new Set(), workspaceId });
  }
  async getHistory(): Promise<SessionMessage[]> { return []; }
  subscribe(sessionId: string, cb: (e: AppAgentEvent) => void) {
    this.live.get(sessionId)?.events.add(cb);
    return () => { this.live.get(sessionId)?.events.delete(cb); };
  }
  async disposeSession(sessionId: string) { this.live.delete(sessionId); }
  hasSession(sessionId: string) { return this.live.has(sessionId); }
}

describe("Server API (vertical flow)", () => {
  let dir: string;
  let instance: Awaited<ReturnType<typeof createApp>>;
  let baseConfig: ReturnType<typeof loadConfig>;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "workbench-test-"));
    const config = loadConfig();
    baseConfig = {
      ...config,
      dataRoot: dir,
      dbFile: join(dir, "test.db"),
      sessionRoot: join(dir, "sessions"),
      workspaceRoot: join(dir, "workspaces"),
      authPath: join(dir, "secure/auth.json"),
    };
    const database = createDatabase({ file: baseConfig.dbFile });
    instance = await createApp({ config: baseConfig, database, runtime: new FakeRuntime() });
  });

  afterEach(async () => {
    await instance.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("creates session, sends message, tracks task, and completes", async () => {
    const created = await instance.app.inject({ method: "POST", url: "/api/workspaces/default/sessions", payload: {} });
    expect(created.statusCode).toBe(201);
    const session = created.json<{ id: string; status: string }>();
    expect(session.status).toBe("idle");

    const sent = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/default/sessions/${session.id}/messages`,
      payload: { text: "hello" },
    });
    expect(sent.statusCode).toBe(202);
    expect(sent.json().taskId).toBeTruthy();
    await new Promise((resolve) => setImmediate(resolve));

    const tasks = await instance.app.inject({ method: "GET", url: "/api/workspaces/default/tasks" });
    expect(tasks.json()[0]).toMatchObject({ status: "completed", input: "hello" });

    const sessions = await instance.app.inject({ method: "GET", url: "/api/workspaces/default/sessions" });
    expect(sessions.json()[0]).toMatchObject({ status: "completed" });
  });

  it("gets and sets the session thinking level", async () => {
    const created = await instance.app.inject({ method: "POST", url: "/api/workspaces/default/sessions", payload: {} });
    const sid = created.json<{ id: string }>().id;

    const initial = await instance.app.inject({ method: "GET", url: `/api/workspaces/default/sessions/${sid}/thinking-level` });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toMatchObject({ level: "high", available: ["off", "low", "high", "max"] });

    const invalid = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/default/sessions/${sid}/thinking-level`,
      payload: { level: "turbo" },
    });
    expect(invalid.statusCode).toBe(400);

    const set = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/default/sessions/${sid}/thinking-level`,
      payload: { level: "low" },
    });
    expect(set.statusCode).toBe(200);
    expect(set.json()).toMatchObject({ level: "low" });

    const confirmed = await instance.app.inject({ method: "GET", url: `/api/workspaces/default/sessions/${sid}/thinking-level` });
    expect(confirmed.json().level).toBe("low");

    const missing = await instance.app.inject({
      method: "POST",
      url: "/api/workspaces/default/sessions/no-such-session/thinking-level",
      payload: { level: "low" },
    });
    expect(missing.statusCode).toBe(404);
  });

  it("auto-names a session from the first message and keeps later/manual names", async () => {
    const created = await instance.app.inject({ method: "POST", url: "/api/workspaces/default/sessions", payload: {} });
    const sid = created.json<{ id: string }>().id;

    await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/default/sessions/${sid}/messages`,
      payload: { text: "请帮我排查患者登记保存报对象名无效（208）的问题" },
    });
    const named = await instance.app.inject({ method: "GET", url: `/api/workspaces/default/sessions/${sid}` });
    const firstName = named.json<{ name: string | null }>().name;
    expect(firstName).toContain("患者登记");
    expect([...(firstName ?? "")].length).toBeLessThanOrEqual(20);

    await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/default/sessions/${sid}/messages`,
      payload: { text: "再问一个完全不同的问题" },
    });
    const afterSecond = await instance.app.inject({ method: "GET", url: `/api/workspaces/default/sessions/${sid}` });
    expect(afterSecond.json().name).toBe(firstName);

    const manual = await instance.app.inject({ method: "POST", url: "/api/workspaces/default/sessions", payload: {} });
    const manualId = manual.json<{ id: string }>().id;
    await instance.app.inject({
      method: "PATCH",
      url: `/api/workspaces/default/sessions/${manualId}`,
      payload: { name: "手动命名" },
    });
    await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/default/sessions/${manualId}/messages`,
      payload: { text: "这是一个应该被忽略的首条消息" },
    });
    const manualAfter = await instance.app.inject({ method: "GET", url: `/api/workspaces/default/sessions/${manualId}` });
    expect(manualAfter.json().name).toBe("手动命名");
  });

  it("isolates sessions across workspaces", async () => {
    const as = (wid: string) => ({ headers: { "x-workspace-id": wid } });
    await instance.app.inject({ method: "POST", url: "/api/workspaces", payload: { id: "team-a", name: "Team A" } });
    await instance.app.inject({ method: "POST", url: "/api/workspaces", payload: { id: "team-b", name: "Team B" } });
    await instance.app.inject({ method: "POST", url: "/api/workspaces/team-a/sessions", payload: {}, ...as("team-a") });
    await instance.app.inject({ method: "POST", url: "/api/workspaces/team-a/sessions", payload: {}, ...as("team-a") });
    await instance.app.inject({ method: "POST", url: "/api/workspaces/team-b/sessions", payload: {}, ...as("team-b") });

    const a = await instance.app.inject({ method: "GET", url: "/api/workspaces/team-a/sessions", ...as("team-a") });
    const b = await instance.app.inject({ method: "GET", url: "/api/workspaces/team-b/sessions", ...as("team-b") });
    expect(a.json()).toHaveLength(2);
    expect(b.json()).toHaveLength(1);

    // B1: team-a caller cannot address team-b's resources, even by URL.
    const cross = await instance.app.inject({
      method: "GET",
      url: `/api/workspaces/team-b/sessions/${a.json()[0].id}`,
      ...as("team-a"),
    });
    expect(cross.statusCode).toBe(403);
  });

  it("interrupts a running session", async () => {
    const created = await instance.app.inject({ method: "POST", url: "/api/workspaces/default/sessions", payload: {} });
    const sessionId = created.json<{ id: string }>().id;
    const result = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/default/sessions/${sessionId}/interrupt`,
      payload: {},
    });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toEqual({ interrupted: true });
  });

  it("does not overwrite interrupted task state when sendMessage resolves after abort (B2)", async () => {
    const fake = instance.runtime as FakeRuntime;
    const created = await instance.app.inject({ method: "POST", url: "/api/workspaces/default/sessions", payload: {} });
    const sessionId = created.json<{ id: string }>().id;

    // Pre-arm the gate so sendMessage blocks deterministically (no timing race).
    fake.gateArmed = true;
    const sendPromise = instance.app.inject({
      method: "POST",
      url: `/api/workspaces/default/sessions/${sessionId}/messages`,
      payload: { text: "slow request" },
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fake.gateRelease).not.toBeNull();

    // Interrupt while the run is pending -> emits execution_interrupted, task -> interrupted.
    await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/default/sessions/${sessionId}/interrupt`,
      payload: {},
    });
    // Release sendMessage; it resolves after the interrupt.
    await sendPromise;

    const tasks = (await instance.app.inject({ method: "GET", url: "/api/workspaces/default/tasks" })).json<Array<{ status: string }>>();
    expect(tasks[0]?.status).toBe("interrupted");
  });

  it("applies the Agent Profile's model and tools when creating a session (M3)", async () => {
    const { Repository } = await import("@workbench/database");
    const repo = new Repository(instance.database);
    repo.upsertAgentProfile({
      id: "research",
      workspaceId: "default",
      name: "Research",
      modelProvider: "deepseek",
      modelId: "deepseek-flash",
      tools: ["read"],
      skills: ["knowledge-search"],
    });

    const created = await instance.app.inject({
      method: "POST",
      url: "/api/workspaces/default/sessions",
      payload: { agentProfileId: "research" },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ agentProfileId: "research", currentModel: "deepseek/custom" });

    const fake = instance.runtime as FakeRuntime;
    expect(fake.lastProfile).toMatchObject({
      model: { provider: "deepseek", modelId: "deepseek-flash" },
      tools: ["read"],
      skills: ["knowledge-search"],
    });
  });

  it("rebinds event subscriptions after a simulated restart (A9)", async () => {
    const created = await instance.app.inject({ method: "POST", url: "/api/workspaces/default/sessions", payload: {} });
    const sessionId = created.json<{ id: string }>().id;

    // Simulate a backend restart: drop the live runtime session but keep DB state.
    await instance.runtime.disposeSession(sessionId);
    expect(instance.runtime.hasSession(sessionId)).toBe(false);

    const events: AppAgentEvent[] = [];
    const unsub = instance.eventBus.subscribe(sessionId, (e) => events.push(e));

    // This request must restore the session and rebind its event subscription.
    const sent = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/default/sessions/${sessionId}/messages`,
      payload: { text: "after restart" },
    });
    expect(sent.statusCode).toBe(202);
    expect(instance.runtime.hasSession(sessionId)).toBe(true);
    unsub();

    expect(events.some((e) => e.type === "agent_started")).toBe(true);
    expect(events.some((e) => e.type === "text_delta" && e.delta === "echo:after restart")).toBe(true);
    expect(events.some((e) => e.type === "agent_completed")).toBe(true);
  });

  it("keeps events from two concurrent sessions isolated (A8)", async () => {
    const create = async () => (await instance.app.inject({
      method: "POST", url: "/api/workspaces/default/sessions", payload: {},
    })).json<{ id: string }>().id;
    const sidA = await create();
    const sidB = await create();

    const eventsA: AppAgentEvent[] = [];
    const eventsB: AppAgentEvent[] = [];
    const unsubA = instance.eventBus.subscribe(sidA, (e) => eventsA.push(e));
    const unsubB = instance.eventBus.subscribe(sidB, (e) => eventsB.push(e));

    const url = (sid: string) => `/api/workspaces/default/sessions/${sid}/messages`;
    await Promise.all([
      instance.app.inject({ method: "POST", url: url(sidA), payload: { text: "from A" } }),
      instance.app.inject({ method: "POST", url: url(sidB), payload: { text: "from B" } }),
    ]);

    unsubA(); unsubB();
    expect(eventsA.length).toBeGreaterThan(0);
    expect(eventsB.length).toBeGreaterThan(0);
    expect(eventsA.every((e) => e.sessionId === sidA)).toBe(true);
    expect(eventsB.every((e) => e.sessionId === sidB)).toBe(true);
    expect(eventsA.some((e) => e.type === "text_delta" && e.delta === "echo:from A")).toBe(true);
    expect(eventsB.some((e) => e.type === "text_delta" && e.delta === "echo:from B")).toBe(true);
    expect(eventsA.some((e) => e.delta === "echo:from B")).toBe(false);
  });

  it("rotates credentials at runtime without exposing secrets (B3)", async () => {
    const set = await instance.app.inject({
      method: "PUT", url: "/api/credentials/deepseek", payload: { key: "sk-rotated" },
    });
    expect(set.statusCode).toBe(200);
    const list = await instance.app.inject({ method: "GET", url: "/api/credentials" });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toMatchObject({ providers: expect.arrayContaining(["deepseek"]) });
    expect(JSON.stringify(list.json())).not.toContain("sk-rotated");
    expect((await instance.credentials.read("deepseek"))?.key).toBe("sk-rotated");
  });

  it("hard-deletes a session and its tasks (A6)", async () => {
    const created = await instance.app.inject({ method: "POST", url: "/api/workspaces/default/sessions", payload: {} });
    const sessionId = created.json<{ id: string }>().id;
    await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/default/sessions/${sessionId}/messages`,
      payload: { text: "to be deleted" },
    });

    const deleted = await instance.app.inject({
      method: "DELETE",
      url: `/api/workspaces/default/sessions/${sessionId}?hard=true`,
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toMatchObject({ deleted: true, id: sessionId });

    const sessions = (await instance.app.inject({ method: "GET", url: "/api/workspaces/default/sessions" })).json<unknown[]>();
    expect(sessions.some((s) => (s as { id: string }).id === sessionId)).toBe(false);
    const tasks = (await instance.app.inject({ method: "GET", url: "/api/workspaces/default/tasks" })).json<unknown[]>();
    expect(tasks.some((t) => (t as { sessionId: string }).sessionId === sessionId)).toBe(false);
  });

  it("renames a session (A6 UI)", async () => {
    const created = await instance.app.inject({ method: "POST", url: "/api/workspaces/default/sessions", payload: {} });
    const sessionId = created.json<{ id: string }>().id;
    const renamed = await instance.app.inject({
      method: "PATCH",
      url: `/api/workspaces/default/sessions/${sessionId}`,
      payload: { name: "My research" },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json()).toMatchObject({ name: "My research" });
  });

  it("updates a profile's skills and tools via API (A2/A3)", async () => {
    const updated = await instance.app.inject({
      method: "PUT",
      url: "/api/workspaces/default/profiles/default",
      payload: { name: "Default", tools: ["read"], skills: ["knowledge-search", "playbook-distill"] },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ skills: ["knowledge-search", "playbook-distill"], tools: ["read"] });

    const settings = (await instance.app.inject({ method: "GET", url: "/api/workspaces/default/settings" })).json() as {
      profiles: Array<{ id: string; skills: string[] }>;
    };
    expect(settings.profiles.find((p) => p.id === "default")?.skills).toEqual(["knowledge-search", "playbook-distill"]);
  });

  it("returns task detail with execution record (P2)", async () => {
    const created = await instance.app.inject({ method: "POST", url: "/api/workspaces/default/sessions", payload: {} });
    const sessionId = created.json<{ id: string }>().id;
    const sent = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/default/sessions/${sessionId}/messages`,
      payload: { text: "detail test" },
    });
    const taskId = sent.json<{ taskId: string }>().taskId;
    const detail = await instance.app.inject({ method: "GET", url: `/api/workspaces/default/tasks/${taskId}` });
    expect(detail.statusCode).toBe(200);
    const body = detail.json<{ id: string; execution: unknown[] }>();
    expect(body.id).toBe(taskId);
    expect(Array.isArray(body.execution)).toBe(true);
  });

  it("lists and toggles extensions per workspace (M1)", async () => {
    const list = await instance.app.inject({ method: "GET", url: "/api/workspaces/default/extensions" });
    expect(list.statusCode).toBe(200);
    const extensions = list.json<Array<{ name: string; version: string; enabled: boolean }>>();
    expect(extensions.find((ext) => ext.name === "audit-logger")).toMatchObject({ version: "0.1.0", enabled: false });
    // C1/C2: safety extensions are enabled by default (fail-closed).
    expect(extensions.find((ext) => ext.name === "permission-gate")?.enabled).toBe(true);
    expect(extensions.find((ext) => ext.name === "protected-paths")?.enabled).toBe(true);

    const enabled = await instance.app.inject({
      method: "POST",
      url: "/api/workspaces/default/extensions/audit-logger/enabled",
      payload: { enabled: true },
    });
    expect(enabled.statusCode).toBe(200);
    const after = (await instance.app.inject({ method: "GET", url: "/api/workspaces/default/extensions" })).json<Array<{ name: string; enabled: boolean }>>();
    expect(after.find((ext) => ext.name === "audit-logger")?.enabled).toBe(true);
  });

  it("exposes health and settings", async () => {
    const health = await instance.app.inject({ method: "GET", url: "/api/health" });
    expect(health.json()).toMatchObject({ ok: true });
    expect((health.json() as { tools: string[] }).tools).toContain("echo_note");
    const settings = await instance.app.inject({ method: "GET", url: "/api/workspaces/default/settings" });
    expect(settings.statusCode).toBe(200);
    // M2: skills must come from resources/skills, not be tools in disguise.
    const body = settings.json() as { skills: Array<{ name: string; description: string }>; tools: Array<{ name: string }> };
    expect(body.skills.map((s) => s.name)).toContain("knowledge-search");
    expect(body.skills.every((s) => s.description.length > 0)).toBe(true);
    expect(body.tools.map((t) => t.name)).not.toContain("research");
  });
});
