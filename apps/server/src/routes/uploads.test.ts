import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename, dirname } from "node:path";
import { createApp } from "../app.ts";
import { loadConfig } from "../config.ts";
import { seedPublishedCapability } from "./test-support.ts";
import { createDatabase } from "@workbench/database";
import type { AgentRuntime, RuntimeImage } from "@workbench/agent-runtime";
import type { SessionMessage, UploadInfo } from "@workbench/shared";

class CapturingRuntime implements AgentRuntime {
  private readonly live = new Set<string>();
  lastText = "";
  lastImages: RuntimeImage[] = [];
  async createSession(input: { workspaceId: string; cwd: string; id: string }) {
    this.live.add(input.id);
    return { sessionFile: `/tmp/${input.id}.jsonl`, model: "test/model" };
  }
  async sendMessage(sessionId: string, text: string, taskId?: string, images?: RuntimeImage[]) {
    if (!this.live.has(sessionId)) throw new Error("not live");
    this.lastText = text;
    this.lastImages = images ?? [];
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

const PNG_BASE64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString("base64");

describe("Uploads & multimodal messages (M3)", () => {
  let dir: string;
  let instance: Awaited<ReturnType<typeof createApp>>;
  let runtime: CapturingRuntime;
  let adminCookie: string;
  let aliceCookie: string;
  let bobCookie: string;
  let aliceSession: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "workbench-upload-test-"));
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
    const database = createDatabase({ file: config.dbFile });
    runtime = new CapturingRuntime();
    instance = await createApp({ config, database, runtime });
    instance.auth.seedAdmin("admin", "admin-pass-123");
    adminCookie = cookieOf(await instance.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "admin", password: "admin-pass-123" } }));
    const mkMember = async (username: string) => {
      const created = await instance.app.inject({ method: "POST", url: "/api/admin/users", headers: { cookie: adminCookie }, payload: { username, displayName: username } });
      return cookieOf(await instance.app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password: created.json().initialPassword } }));
    };
    aliceCookie = await mkMember("alice");
    bobCookie = await mkMember("bob");
    const capabilityId = seedPublishedCapability(instance.database);
    const session = await instance.app.inject({ method: "POST", url: "/api/workspaces/team/sessions", headers: { cookie: aliceCookie }, payload: { capabilityId } });
    aliceSession = session.json().id;
  });

  afterEach(async () => {
    await instance.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const upload = (cookie: string, sid: string, payload: Record<string, unknown>) =>
    instance.app.inject({ method: "POST", url: `/api/workspaces/team/sessions/${sid}/uploads`, headers: { cookie }, payload });

  it("stores images under owner/session isolation and serves content to the owner only", async () => {
    const res = await upload(aliceCookie, aliceSession, { filename: "报错截图.png", mimeType: "image/png", dataBase64: PNG_BASE64 });
    expect(res.statusCode).toBe(201);
    const info = res.json<UploadInfo>();
    expect(info.filename).toBe("报错截图.png");
    expect(dirname(join(dir, info.storedPath))).toBe(join(dir, "uploads", info.userId, aliceSession));
    expect(existsSync(join(dir, info.storedPath))).toBe(true);
    expect(readFileSync(join(dir, info.storedPath)).length).toBe(11);

    const list = await instance.app.inject({ method: "GET", url: `/api/workspaces/team/sessions/${aliceSession}/uploads`, headers: { cookie: aliceCookie } });
    expect(list.json().map((u: UploadInfo) => u.id)).toEqual([info.id]);

    const own = await instance.app.inject({ method: "GET", url: `/api/uploads/${info.id}/content`, headers: { cookie: aliceCookie } });
    expect(own.statusCode).toBe(200);
    expect(own.headers["content-type"]).toContain("image/png");
    const other = await instance.app.inject({ method: "GET", url: `/api/uploads/${info.id}/content`, headers: { cookie: bobCookie } });
    expect(other.statusCode).toBe(404);
    const bobList = await instance.app.inject({ method: "GET", url: `/api/workspaces/team/sessions/${aliceSession}/uploads`, headers: { cookie: bobCookie } });
    expect(bobList.statusCode).toBe(404);
    const bobUpload = await upload(bobCookie, aliceSession, { filename: "x.png", mimeType: "image/png", dataBase64: PNG_BASE64 });
    expect(bobUpload.statusCode).toBe(404);
  });

  it("rejects disallowed types, mime mismatch, empty and oversize files", async () => {
    const exe = await upload(aliceCookie, aliceSession, { filename: "tool.exe", mimeType: "application/octet-stream", dataBase64: PNG_BASE64 });
    expect(exe.statusCode).toBe(400);
    const mismatch = await upload(aliceCookie, aliceSession, { filename: "a.png", mimeType: "text/plain", dataBase64: PNG_BASE64 });
    expect(mismatch.statusCode).toBe(400);
    const empty = await upload(aliceCookie, aliceSession, { filename: "a.png", mimeType: "image/png", dataBase64: "" });
    expect(empty.statusCode).toBe(400);
    const big = Buffer.alloc(21 * 1024 * 1024, 7).toString("base64");
    const oversize = await upload(aliceCookie, aliceSession, { filename: "big.log", mimeType: "text/plain", dataBase64: big });
    expect(oversize.statusCode).toBe(400);
  });

  it("sanitizes traversal filenames", async () => {
    const res = await upload(aliceCookie, aliceSession, { filename: "../../evil.png", mimeType: "image/png", dataBase64: PNG_BASE64 });
    expect(res.statusCode).toBe(201);
    const info = res.json<UploadInfo>();
    expect(basename(info.storedPath)).toMatch(/^[0-9a-f-]+-evil\.png$/);
    expect(dirname(join(dir, info.storedPath))).toBe(join(dir, "uploads", info.userId, aliceSession));
  });

  it("passes images as native content blocks and text files as read-path hints", async () => {
    const img = (await upload(aliceCookie, aliceSession, { filename: "err.png", mimeType: "image/png", dataBase64: PNG_BASE64 })).json<UploadInfo>();
    const log = (await upload(aliceCookie, aliceSession, { filename: "his.log", mimeType: "text/plain", dataBase64: Buffer.from("ORA-00942: table or view does not exist").toString("base64") })).json<UploadInfo>();

    const sent = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/team/sessions/${aliceSession}/messages`,
      headers: { cookie: aliceCookie },
      payload: { text: "排查这个报错", uploadIds: [img.id, log.id] },
    });
    expect(sent.statusCode).toBe(202);
    await new Promise((resolve) => setImmediate(resolve));
    expect(runtime.lastImages).toEqual([{ data: PNG_BASE64, mimeType: "image/png" }]);
    expect(runtime.lastText).toContain("排查这个报错");
    expect(runtime.lastText).toContain(join(dir, log.storedPath));
    expect(runtime.lastText).toContain("read");

    const foreign = await instance.app.inject({
      method: "POST",
      url: `/api/workspaces/team/sessions/${aliceSession}/messages`,
      headers: { cookie: bobCookie },
      payload: { text: "x", uploadIds: [img.id] },
    });
    expect(foreign.statusCode).toBe(404);
  });
});