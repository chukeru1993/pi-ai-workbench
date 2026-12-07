import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PiAdapter } from "./pi-adapter.ts";
import type { AppAgentEvent } from "@workbench/shared";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";

const echoNoteTool = defineTool({
  name: "echo_note",
  label: "Echo Note",
  description: "Echo a short note",
  parameters: Type.Object({ text: Type.String() }),
  async execute(_id, params) {
    return { content: [{ type: "text" as const, text: `Echo: ${params.text}` }], details: {} };
  },
});

/**
 * Real Pi SDK integration test.
 * A local OpenAI-compatible stub streams a text delta and a tool call; the
 * adapter must surface mapped AppAgentEvents. No production code is mocked.
 */
let server: Server;
let baseUrl: string;
let capturedSystem = "";
let capturedUserContent: unknown = null;

beforeAll(async () => {
  server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body || "{}") as { messages?: Array<{ role: string; content?: unknown }> };
    capturedSystem = String(payload.messages?.find((message) => message.role === "system")?.content ?? "");
    capturedUserContent = payload.messages?.filter((message) => message.role === "user").pop()?.content ?? null;
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    const hasToolResult = payload.messages?.some((message) => message.role === "tool");
    const chunks = hasToolResult
      ? [
          { id: "1", object: "chat.completion.chunk", created: 1, model: "stub", choices: [{ index: 0, delta: { content: "done" }, finish_reason: null }] },
          { id: "1", object: "chat.completion.chunk", created: 1, model: "stub", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
        ]
      : [
          { id: "1", object: "chat.completion.chunk", created: 1, model: "stub", choices: [{ index: 0, delta: { content: "hello" }, finish_reason: null }] },
          { id: "1", object: "chat.completion.chunk", created: 1, model: "stub", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call1", type: "function", function: { name: "echo_note", arguments: '{"text":"hi"}' } }] }, finish_reason: null }] },
          { id: "1", object: "chat.completion.chunk", created: 1, model: "stub", choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
        ];
    for (const chunk of chunks) res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    res.write("data: [DONE]\n\n");
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  baseUrl = `http://127.0.0.1:${address.port}/v1`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

describe("PiAdapter with real SDK", () => {
  it("wires enabled extension paths into the resource loader (A1)", async () => {
    const root = mkdtempSync(join(tmpdir(), "pi-ext-"));
    const runtime = await ModelRuntime.create({ authPath: join(root, "auth.json"), refreshOnCreate: false });
    runtime.registerProvider("stub", {
      name: "Stub", baseUrl, apiKey: "test", api: "openai-completions",
      models: [{ id: "stub-model", name: "Stub", input: ["text"], reasoning: false,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 8192, maxTokens: 512,
        api: "openai-completions" }],
    });
    let capturedPaths: string[] = [];
    const adapter = new PiAdapter({
      sessionRoot: join(root, "sessions"), authPath: join(root, "auth.json"),
      modelRuntimeFactory: async () => runtime,
      model: { provider: "stub", modelId: "stub-model" },
      tools: [], customTools: [],
      extensionPathsFor: (wid) => {
        capturedPaths = [`${root}/ext-${wid}`];
        return capturedPaths;
      },
    });
    // The extension dir doesn't need to exist for this assertion — we only
    // verify the adapter resolves paths per workspace and attempts to load them.
    mkdirSync(`${root}/ext-w1`, { recursive: true });
    writeFileSync(`${root}/ext-w1/index.ts`, "export default function () {}\n");
    await adapter.createSession({ workspaceId: "w1", cwd: root, id: "ext-test" });
    expect(capturedPaths).toEqual([`${root}/ext-w1`]);
    await adapter.disposeSession("ext-test");
  }, 60_000);

  it("appends profile systemPrompt to Pi's base prompt (M2)", async () => {
    const root = mkdtempSync(join(tmpdir(), "pi-sysprompt-"));
    const runtime = await ModelRuntime.create({ authPath: join(root, "auth.json"), refreshOnCreate: false });
    runtime.registerProvider("stub", {
      name: "Stub", baseUrl, apiKey: "test", api: "openai-completions",
      models: [{ id: "stub-model", name: "Stub", input: ["text"], reasoning: false,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 8192, maxTokens: 512,
        api: "openai-completions" }],
    });
    const adapter = new PiAdapter({
      sessionRoot: join(root, "sessions"), authPath: join(root, "auth.json"),
      modelRuntimeFactory: async () => runtime,
      model: { provider: "stub", modelId: "stub-model" },
      tools: [], customTools: [],
    });
    await adapter.createSession({
      workspaceId: "w1", cwd: root, id: "sysprompt-test",
      profile: { systemPrompt: "CAPABILITY-PERSONA-MARKER: 你是 HIS 查询助手。" },
    });
    await adapter.sendMessage("sysprompt-test", "hi");
    expect(capturedSystem).toContain("CAPABILITY-PERSONA-MARKER");
    // Append, not replace: Pi's base prompt must survive.
    expect(capturedSystem.length).toBeGreaterThan("CAPABILITY-PERSONA-MARKER: 你是 HIS 查询助手。".length + 100);
    await adapter.disposeSession("sysprompt-test");
  }, 60_000);

  it("loads whitelisted skills from the project root, not the global agent dir (M2)", async () => {
    const root = mkdtempSync(join(tmpdir(), "pi-skillsrc-"));
    const skillsRoot = join(root, "skills");
    mkdirSync(join(skillsRoot, "probe"), { recursive: true });
    writeFileSync(join(skillsRoot, "probe", "SKILL.md"), "---\nname: probe\ndescription: Probe skill for source isolation.\n---\n\n# Probe\n");
    const runtime = await ModelRuntime.create({ authPath: join(root, "auth.json"), refreshOnCreate: false });
    runtime.registerProvider("stub", {
      name: "Stub", baseUrl, apiKey: "test", api: "openai-completions",
      models: [{ id: "stub-model", name: "Stub", input: ["text"], reasoning: false,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 8192, maxTokens: 512,
        api: "openai-completions" }],
    });
    const adapter = new PiAdapter({
      sessionRoot: join(root, "sessions"), authPath: join(root, "auth.json"),
      modelRuntimeFactory: async () => runtime,
      model: { provider: "stub", modelId: "stub-model" },
      skillsRoot,
      tools: ["read"], customTools: [],
    });
    await adapter.createSession({ workspaceId: "w1", cwd: root, id: "skillsrc-test", profile: { skills: ["probe"] } });
    await adapter.sendMessage("skillsrc-test", "hi");
    expect(capturedSystem).toContain(join(skillsRoot, "probe", "SKILL.md"));
    expect(capturedSystem).toContain("Probe skill for source isolation.");
    await adapter.disposeSession("skillsrc-test");
  }, 60_000);

  it("sends image attachments as native user content blocks (M3)", async () => {
    const root = mkdtempSync(join(tmpdir(), "pi-images-"));
    const runtime = await ModelRuntime.create({ authPath: join(root, "auth.json"), refreshOnCreate: false });
    runtime.registerProvider("stub", {
      name: "Stub", baseUrl, apiKey: "test", api: "openai-completions",
      models: [{ id: "stub-model", name: "Stub", input: ["text", "image"], reasoning: false,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 8192, maxTokens: 512,
        api: "openai-completions" }],
    });
    const adapter = new PiAdapter({
      sessionRoot: join(root, "sessions"), authPath: join(root, "auth.json"),
      modelRuntimeFactory: async () => runtime,
      model: { provider: "stub", modelId: "stub-model" },
      tools: ["read"], customTools: [],
    });
    await adapter.createSession({ workspaceId: "w1", cwd: root, id: "images-test" });
    // Valid 1x1 PNG: Pi normalizes/resizes images and omits undecodable ones.
    const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    await adapter.sendMessage("images-test", "识别这张报错截图", undefined, [{ data, mimeType: "image/png" }]);
    const parts = capturedUserContent as Array<{ type: string; image_url?: { url: string }; data?: string; mimeType?: string; text?: string }>;
    expect(Array.isArray(parts)).toBe(true);
    // Pi serializes ImageContent to the provider wire format (OpenAI: image_url data URL).
    const imagePart = parts.find((part) => part.type === "image_url" || part.type === "image");
    expect(imagePart).toBeTruthy();
    const url = imagePart!.image_url?.url ?? `data:${imagePart!.mimeType};base64,${imagePart!.data}`;
    expect(url).toBe(`data:image/png;base64,${data}`);
    expect(parts.some((part) => part.type === "text" && part.text?.includes("识别这张报错截图"))).toBe(true);
    await adapter.disposeSession("images-test");
  }, 60_000);

  it("creates a session, streams text, invokes a custom tool, then completes", async () => {
    const root = mkdtempSync(join(tmpdir(), "pi-adapter-"));
    const runtime = await ModelRuntime.create({
      refreshOnCreate: false,
      authPath: join(root, "auth.json"),
      modelsPath: null,
    });
    runtime.registerProvider("stub", {
      name: "Stub",
      baseUrl,
      apiKey: "test",
      api: "openai-completions",
      models: [
        {
          id: "stub-model",
          name: "Stub Model",
          input: ["text"],
          reasoning: false,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 8192,
          maxTokens: 512,
          api: "openai-completions",
        },
      ],
    });
    const model = runtime.getModel("stub", "stub-model");
    expect(model).toBeDefined();

    const adapter = new PiAdapter({
      sessionRoot: join(root, "sessions"),
      authPath: join(root, "auth.json"),
      modelRuntimeFactory: async () => runtime,
      model: { provider: "stub", modelId: "stub-model" },
      tools: ["echo_note"],
      customTools: [echoNoteTool],
    });

    const sessionId = "integration-1";
    await adapter.createSession({ workspaceId: "w1", cwd: root, id: sessionId });
    const events: AppAgentEvent[] = [];
    const unsubscribe = adapter.subscribe(sessionId, (event) => events.push(event));

    await adapter.sendMessage(sessionId, "test tool");
    unsubscribe();
    await adapter.disposeSession(sessionId);
    const types = events.map((event) => event.type);
    expect(types).toContain("agent_started");
    expect(types).toContain("text_delta");
    expect(types).toContain("tool_call_started");
    expect(types).toContain("tool_call_completed");
    expect(types).toContain("agent_completed");
    expect(events.find((event) => event.type === "text_delta")).toMatchObject({ delta: "hello" });
  }, 60_000);
});
