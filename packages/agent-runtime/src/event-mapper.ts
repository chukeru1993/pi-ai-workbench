import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { AppAgentEvent } from "@workbench/shared";

export interface EventContext {
  sessionId: string;
  workspaceId: string;
  /** Current run identifier; assigned when sendMessage() starts. */
  runId: string;
}

/**
 * Pure mapping from Pi's AgentSessionEvent to our AppAgentEvent.
 * Pi event names/payloads never escape this function.
 */
export function mapPiEvent(event: AgentSessionEvent, ctx: EventContext): AppAgentEvent | null {
  const base = { sessionId: ctx.sessionId, workspaceId: ctx.workspaceId, runId: ctx.runId, timestamp: new Date().toISOString() };

  switch (event.type) {
    case "agent_start":
      return { type: "agent_started", ...base };

    case "agent_settled":
      return event.aborted
        ? { type: "execution_interrupted", ...base }
        : { type: "agent_completed", ...base, aborted: false };

    case "agent_end": {
      const errorMessage = event.messages.findLast(
        (message) => message.role === "assistant" && message.stopReason === "error",
      );
      if (errorMessage && errorMessage.role === "assistant") {
        return { type: "agent_error", ...base, message: errorMessage.errorMessage ?? "Model call failed" };
      }
      return null;
    }

    case "message_update": {
      const inner = event.assistantMessageEvent;
      if (inner?.type === "text_delta") {
        return { type: "text_delta", ...base, delta: inner.delta };
      }
      return null;
    }

    case "tool_execution_start":
      return {
        type: "tool_call_started",
        ...base,
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        args: event.args,
      };

    case "tool_execution_end":
      return event.isError
        ? {
            type: "tool_call_failed",
            ...base,
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            message: extractErrorMessage(event.result),
          }
        : {
            type: "tool_call_completed",
            ...base,
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            result: event.result,
            durationMs: event.durationMs,
          };

    // B3 fix: a failed automatic retry (e.g. bad API key, network error) may
    // never surface as an assistant message with stopReason=error. Surface its
    // finalError so the frontend sees agent_error instead of only agent_completed.
    case "auto_retry_end":
      if (!event.success && event.finalError) {
        return { type: "agent_error", ...base, message: event.finalError };
      }
      return null;

    case "entry_appended":
    case "session_info_changed":
      return { type: "session_updated", sessionId: ctx.sessionId, workspaceId: ctx.workspaceId, timestamp: base.timestamp };

    default:
      return null;
  }
}

function extractErrorMessage(result: unknown): string {
  if (typeof result === "string") return result;
  if (result && typeof result === "object") {
    const candidate = result as { error?: unknown; message?: unknown };
    if (typeof candidate.message === "string") return candidate.message;
    if (typeof candidate.error === "string") return candidate.error;
  }
  return "Tool execution failed";
}
