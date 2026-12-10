import {
  createAgentSession,
  DefaultResourceLoader,
  getAgentDir,
  loadSkillsFromDir,
  ModelRuntime,
  SessionManager,
  type AgentSession,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { randomUUID } from "node:crypto";
import type { AppAgentEvent, SendMessageResult, SessionMessage } from "@workbench/shared";
import { mapPiEvent, type EventContext } from "./event-mapper.ts";
import { EnvCredentialStore } from "./env-credential-store.ts";
import type { AgentRuntime, ProfileRuntimeConfig, RuntimeImage } from "./types.ts";

/** Context available when resolving per-session custom tools. */
export interface CustomToolContext {
  workspaceId: string;
  sessionId: string;
  profile?: ProfileRuntimeConfig;
}

export interface PiAdapterOptions {  /** Root directory for per-workspace session files. */
  sessionRoot: string;
  /** Server-side credential path. Never exposed to the frontend. */
  authPath: string;
  /** Server-side model catalog path. */
  modelsPath?: string;
  /** Tool allowlist. Defaults to a safe read-only set. */
  tools?: string[];
  /** Custom tools registered through createAgentSession({ customTools }). */
  customTools?: ToolDefinition[];
  /** Resolves custom tools per session (keeps tool callbacks workspace/capability scoped). */
  customToolsForWorkspace?: (context: CustomToolContext) => ToolDefinition[];
  /** Optional provider/model override. */
  model?: { provider: string; modelId: string };
  /** Root directory containing skill folders (each with SKILL.md). */
  skillsRoot?: string;
  /** Resolves the enabled extension paths for a workspace (from ExtensionManager). */
  extensionPathsFor?: (workspaceId: string) => string[];
  /** Injectable runtime factory for tests. */
  modelRuntimeFactory?: () => Promise<ModelRuntime>;
  /** Shared credential store (for B3 key rotation without restart). */
  credentials?: EnvCredentialStore;
}

interface LiveSession {
  session: AgentSession;
  workspaceId: string;
  cwd: string;
  sessionFile: string | undefined;
  profile: ProfileRuntimeConfig;
  context: EventContext;
  listeners: Set<(event: AppAgentEvent) => void>;
  unsubscribePi: () => void;
  /** Serializes prompt() calls so one AgentSession never receives overlapping runs. */
  queue: Promise<unknown>;
}

/**
 * The only module allowed to import or instantiate Pi SDK objects.
 * Each sessionId owns one independent AgentSession; we deliberately do NOT use
 * AgentSessionRuntime session switching, which would invalidate subscriptions.
 */
export class PiAdapter implements AgentRuntime {
  private readonly sessions = new Map<string, LiveSession>();
  private modelRuntimePromise: Promise<ModelRuntime> | null = null;
  private readonly options: PiAdapterOptions;
  readonly credentials: EnvCredentialStore;

  constructor(options: PiAdapterOptions) {
    this.credentials = options.credentials ?? new EnvCredentialStore();
    this.options = options;
  }

  private getModelRuntime(): Promise<ModelRuntime> {
    if (!this.modelRuntimePromise) {
      this.modelRuntimePromise = this.options.modelRuntimeFactory
        ? this.options.modelRuntimeFactory()
        : ModelRuntime.create({
            // Inject an in-memory, env-backed credential store. Pi's default
            // file store uses proper-lockfile on auth.json, which is denied by
            // the WorkBuddy sandbox and made every model call fail with 500.
            credentials: this.credentials,
            modelsPath: this.options.modelsPath,
            refreshOnCreate: false,
          });
    }
    return this.modelRuntimePromise;
  }

  /** Profile model overrides the global default; falls back to adapter options. */
  private modelOption(runtime: ModelRuntime, profile: ProfileRuntimeConfig) {
    const selection = profile.model ?? this.options.model;
    if (!selection) return undefined;
    return runtime.getModel(selection.provider, selection.modelId);
  }

  /**
   * Resolves the session's toolset. A Profile's allowlist is **authoritative**:
   *
   * - `tools: [...]` given → exactly those tools. Custom tools missing from the
   *   list are not registered at all, so the capability card's checklist and the
   *   Agent's real toolset cannot diverge (an injected-but-unlisted custom tool
   *   would be visible to the model and fail at call time).
   * - `tools` empty → every tool the runtime can offer (built-ins plus all custom
   *   tools), which keeps a Profile created through the API usable.
   *
   * Verified against the real SDK in integration tests: Pi's `tools` is an
   * allowlist, and custom tools must be listed there to be callable.
   */
  private resolveTools(
    profile: ProfileRuntimeConfig,
    available: ToolDefinition[],
  ): { allowed: string[]; customTools: ToolDefinition[] } {
    const configured = profile.tools ?? [];
    const allowed = configured.length
      ? configured
      : [...new Set([...(this.options.tools ?? ["read", "grep", "find", "ls"]), ...available.map((tool) => tool.name)])];
    const set = new Set(allowed);
    return { allowed, customTools: available.filter((tool) => set.has(tool.name)) };
  }

  /** Build a session with a resolved profile, used by both create and resume. */
  private async buildSession(
    cwd: string,
    workspaceId: string,
    sessionId: string,
    sessionManager: SessionManager,
    profile: ProfileRuntimeConfig,
  ): Promise<{ session: AgentSession; model: string | null }> {
    const runtime = await this.getModelRuntime();
    // Skills: only load those named by the profile. Never load all skills
    // indiscriminately (task book §5.5). Empty profile.skills => no skills.
    // Extensions: only paths resolved as enabled for this workspace (A1).
    const extensionPaths = this.options.extensionPathsFor?.(workspaceId) ?? [];
    const availableTools =
      this.options.customToolsForWorkspace?.({ workspaceId, sessionId, profile }) ??
      this.options.customTools ??
      [];
    const { allowed, customTools } = this.resolveTools(profile, availableTools);
    const wantsSkills = Boolean(this.options.skillsRoot && profile.skills?.length);
    const wantsExtensions = extensionPaths.length > 0;
    const wantsSystemPrompt = Boolean(profile.systemPrompt?.trim());
    let resourceLoader: DefaultResourceLoader | undefined;
    if (wantsSkills || wantsExtensions || wantsSystemPrompt) {
      const allowed = new Set(profile.skills ?? []);
      resourceLoader = new DefaultResourceLoader({
        cwd,
        agentDir: getAgentDir(),
        // Append, never replace: Pi's base prompt carries tool-use guidance.
        ...(wantsSystemPrompt ? { appendSystemPrompt: [profile.systemPrompt!.trim()] } : {}),
        ...(wantsSkills ? { additionalSkillPaths: [this.options.skillsRoot!] } : {}),
        ...(wantsSkills
          ? {
              // Load ONLY from the project skills root: the loader's name
              // dedup is first-wins, so a stale same-name copy in the global
              // ~/.pi/agent/skills would otherwise shadow our managed skill.
              skillsOverride: (base) => ({
                skills: loadSkillsFromDir({ dir: this.options.skillsRoot!, source: "workbench" }).skills.filter((skill) => allowed.has(skill.name)),
                diagnostics: base.diagnostics,
              }),
            }
          : {}),
        ...(wantsExtensions ? { additionalExtensionPaths: extensionPaths } : {}),
      });
      await resourceLoader.reload();
    }
    const { session } = await createAgentSession({
      cwd,
      sessionManager,
      modelRuntime: runtime,
      model: this.modelOption(runtime, profile),
      tools: allowed,
      customTools,
      ...(resourceLoader ? { resourceLoader } : {}),
    });
    return {
      session,
      model: session.model && session.model.provider !== "unknown" && session.model.id !== "unknown"
        ? `${session.model.provider}/${session.model.id}`
        : null,
    };
  }

  async createSession(
    input: { workspaceId: string; cwd: string; id: string; profile?: ProfileRuntimeConfig },
  ): Promise<{ sessionFile: string | undefined; model: string | null }> {
    if (this.sessions.has(input.id)) throw new Error(`Session ${input.id} already live`);
    const profile = input.profile ?? {};
    const sessionManager = SessionManager.create(input.cwd, this.sessionDir(input.workspaceId));
    const { session, model } = await this.buildSession(input.cwd, input.workspaceId, input.id, sessionManager, profile);
    this.attach(input.id, session, input.workspaceId, input.cwd, profile);
    return { sessionFile: session.sessionFile, model };
  }

  async resumeSession(
    sessionId: string,
    sessionFile: string,
    cwd: string,
    workspaceId: string,
    profile?: ProfileRuntimeConfig,
  ): Promise<void> {
    if (this.sessions.has(sessionId)) return;
    const resolved = profile ?? {};
    const sessionManager = SessionManager.open(sessionFile, this.sessionDir(workspaceId), cwd);
    const { session } = await this.buildSession(cwd, workspaceId, sessionId, sessionManager, resolved);
    this.attach(sessionId, session, workspaceId, cwd, resolved);
  }

  private attach(sessionId: string, session: AgentSession, workspaceId: string, cwd: string, profile: ProfileRuntimeConfig): void {
    const context: EventContext = { sessionId, workspaceId, runId: "pending" };
    const live: LiveSession = {
      session,
      workspaceId,
      cwd,
      sessionFile: session.sessionFile,
      profile,
      context,
      listeners: new Set(),
      unsubscribePi: () => {},
      queue: Promise.resolve(),
    };
    live.unsubscribePi = session.subscribe((event) => {
      const mapped = mapPiEvent(event, context);
      if (!mapped) return;
      for (const listener of live.listeners) {
        try {
          listener(mapped);
        } catch (error) {
          console.error(`[PiAdapter] listener error for ${sessionId}`, error);
        }
      }
    });
    this.sessions.set(sessionId, live);
  }

  private requireSession(sessionId: string): LiveSession {
    const live = this.sessions.get(sessionId);
    if (!live) throw new Error(`Session ${sessionId} is not live; call resumeSession first`);
    return live;
  }

  subscribe(sessionId: string, callback: (event: AppAgentEvent) => void): () => void {
    const live = this.sessions.get(sessionId);
    if (!live) return () => {};
    live.listeners.add(callback);
    return () => live.listeners.delete(callback);
  }

  async sendMessage(sessionId: string, text: string, taskId?: string, images?: RuntimeImage[]): Promise<SendMessageResult> {
    const live = this.requireSession(sessionId);
    const resolvedTaskId = taskId ?? randomUUID();
    const runId = randomUUID();
    live.context.runId = runId;
    // Serialize per session to prevent concurrent prompt() calls on one AgentSession.
    const result = live.queue.then(async () => {
      await live.session.prompt(
        text,
        images?.length
          ? { images: images.map((image) => ({ type: "image" as const, data: image.data, mimeType: image.mimeType })) }
          : undefined,
      );
      return { taskId: resolvedTaskId, queued: false } satisfies SendMessageResult;
    });
    live.queue = result.catch(() => undefined);
    return result;
  }

  async steer(sessionId: string, text: string): Promise<"queued" | "handled"> {
    const live = this.requireSession(sessionId);
    const disposition = await live.session.steer(text);
    return disposition === "queued" ? "queued" : "handled";
  }

  async interrupt(sessionId: string): Promise<void> {
    const live = this.requireSession(sessionId);
    await live.session.abort();
  }

  getThinkingLevel(sessionId: string): { level: string; available: string[] } {
    const live = this.sessions.get(sessionId);
    if (!live) throw new Error(`Session ${sessionId} is not live; call resumeSession first`);
    return {
      level: live.session.thinkingLevel,
      available: live.session.getAvailableThinkingLevels(),
    };
  }

  setThinkingLevel(sessionId: string, level: string): { level: string; available: string[] } {
    const live = this.sessions.get(sessionId);
    if (!live) throw new Error(`Session ${sessionId} is not live; call resumeSession first`);
    // The SDK clamps to what the model supports and persists the choice in the
    // session JSONL, so resumed sessions restore the operator's level.
    live.session.setThinkingLevel(level as never);
    return {
      level: live.session.thinkingLevel,
      available: live.session.getAvailableThinkingLevels(),
    };
  }

  async getHistory(sessionId: string): Promise<SessionMessage[]> {
    const live = this.requireSession(sessionId);
    return live.session.messages.map((message, index) => mapHistoryMessage(sessionId, message, index));
  }

  async disposeSession(sessionId: string): Promise<void> {
    const live = this.sessions.get(sessionId);
    if (!live) return;
    live.unsubscribePi();
    live.listeners.clear();
    live.session.dispose();
    this.sessions.delete(sessionId);
  }

  hasSession(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }

  getSessionFile(sessionId: string): string | undefined {
    return this.sessions.get(sessionId)?.sessionFile;
  }

  private sessionDir(workspaceId: string): string {
    return `${this.options.sessionRoot}/${workspaceId}`;
  }
}

function partsToText(parts: Array<{ type: string; text?: string }>): string {
  return parts
    .map((part) => {
      if (part.type === "text") return part.text ?? "";
      // Tool calls are carried in `toolCalls`; don't leak a placeholder into
      // the visible message body (the UI renders them as cards).
      if (part.type === "toolCall") return "";
      return `[${part.type}]`;
    })
    .join("");
}

/**
 * Maps one Pi message to the application contract. Exported for tests: the
 * history replay must keep tool calls structured so the UI can pair calls
 * with their results after a refresh.
 */
export function mapHistoryMessage(
  sessionId: string,
  message: AgentSession["messages"][number],
  index: number,
): SessionMessage {
  const role = message.role;
  let content = "";
  let toolCalls: SessionMessage["toolCalls"];
  let parts: SessionMessage["parts"];
  let images: SessionMessage["images"];

  if (role === "assistant") {
    content = partsToText(message.content);
    const ordered: NonNullable<SessionMessage["parts"]> = [];
    for (const part of message.content) {
      if (part.type === "text") {
        if (!part.text) continue;
        const last = ordered[ordered.length - 1];
        if (last?.type === "text") last.text += part.text;
        else ordered.push({ type: "text", text: part.text });
      } else if (part.type === "toolCall") {
        ordered.push({ type: "toolCall", toolCallId: part.id });
      }
    }
    if (ordered.length > 0) parts = ordered;

    const calls = message.content.filter((part) => part.type === "toolCall");
    if (calls.length > 0) {
      toolCalls = calls.map((call) => ({
        id: call.id,
        name: call.name,
        args: call.arguments,
        ...(call.argumentsError ? { argumentsError: call.argumentsError } : {}),
      }));
    }
  } else if (role === "user") {
    const raw = message.content;
    if (typeof raw === "string") {
      content = raw;
    } else {
      content = raw
        .filter((part) => part.type === "text")
        .map((part) => part.text ?? "")
        .join("");

      // Inline images for replay. Base64 lives in the Pi transcript already;
      // cap the total payload so one huge upload cannot bloat the history API.
      const attached: NonNullable<SessionMessage["images"]> = [];
      let budget = 2_500_000;
      for (const part of raw) {
        if (part.type !== "image") continue;
        const inline = part.data.length <= budget;
        if (inline) budget -= part.data.length;
        attached.push({
          mimeType: part.mimeType,
          src: inline ? `data:${part.mimeType};base64,${part.data}` : "",
        });
      }
      if (attached.length > 0) images = attached;
    }
  } else if (role === "toolResult") {
    content = partsToText(message.content);
  }

  return {
    id: `${sessionId}-${index}`,
    role: role === "toolResult" ? "tool" : role === "user" || role === "assistant" ? role : "other",
    content,
    toolName: role === "toolResult" ? message.toolName : undefined,
    isError: role === "toolResult" ? message.isError : undefined,
    toolCallId: role === "toolResult" ? message.toolCallId : undefined,
    durationMs: role === "toolResult" ? message.durationMs : undefined,
    toolCalls,
    parts,
    images,
    timestamp: new Date(message.timestamp ?? Date.now()).toISOString(),
  };
}
