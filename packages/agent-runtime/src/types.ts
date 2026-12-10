import type { AppAgentEvent, CreateSessionInput, SessionMessage, SendMessageResult } from "@workbench/shared";

/** Per-session runtime configuration resolved from an Agent Profile. */
export interface ProfileRuntimeConfig {
  model?: { provider: string; modelId: string };
  /** Tool allowlist. Empty/undefined means use the adapter default. */
  tools?: string[];
  /** Skill names to load. Empty/undefined means no extra skills. */
  skills?: string[];
  /** Appended to Pi's base system prompt (keeps built-in tool guidance). */
  systemPrompt?: string;
  /** Capability card this session was launched from (used for tool scoping). */
  capabilityId?: string | null;
}

/** Image attachment passed to the model as a native content block (M3). */
export interface RuntimeImage {
  /** base64-encoded bytes, no data: prefix. */
  data: string;
  mimeType: string;
}

/**
 * Application-owned Agent Runtime contract.
 * No Pi SDK types appear in this interface.
 */
export interface AgentRuntime {
  createSession(
    input: CreateSessionInput & { id: string; profile?: ProfileRuntimeConfig },
  ): Promise<{ sessionFile: string | undefined; model: string | null }>;
  sendMessage(sessionId: string, text: string, taskId?: string, images?: RuntimeImage[]): Promise<SendMessageResult>;
  steer(sessionId: string, text: string): Promise<"queued" | "handled">;
  interrupt(sessionId: string): Promise<void>;
  /** Current thinking level plus the levels the session's model supports. */
  getThinkingLevel(sessionId: string): { level: string; available: string[] };
  /** Set the thinking level; the runtime clamps it to what the model supports. */
  setThinkingLevel(sessionId: string, level: string): { level: string; available: string[] };
  resumeSession(sessionId: string, sessionFile: string, cwd: string, workspaceId: string, profile?: ProfileRuntimeConfig): Promise<void>;
  getHistory(sessionId: string): Promise<SessionMessage[]>;
  subscribe(sessionId: string, callback: (event: AppAgentEvent) => void): () => void;
  disposeSession(sessionId: string): Promise<void>;
  hasSession(sessionId: string): boolean;
}
