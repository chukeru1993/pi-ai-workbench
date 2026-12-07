import { describe, expect, it } from "vitest";
import { mapPiEvent } from "./event-mapper.ts";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";

const ctx = { sessionId: "s1", workspaceId: "w1", runId: "r1" };

describe("mapPiEvent", () => {
  it("maps agent_start to agent_started", () => {
    const result = mapPiEvent({ type: "agent_start" } as AgentSessionEvent, ctx);
    expect(result?.type).toBe("agent_started");
  });

  it("maps text_delta to text_delta with payload", () => {
    const result = mapPiEvent(
      {
        type: "message_update",
        message: {} as never,
        assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "hello" },
      } as AgentSessionEvent,
      ctx,
    );
    expect(result).toMatchObject({ type: "text_delta", delta: "hello" });
  });

  it("maps agent_settled(aborted=false) to agent_completed, not agent_end", () => {
    const result = mapPiEvent({ type: "agent_settled", aborted: false } as AgentSessionEvent, ctx);
    expect(result?.type).toBe("agent_completed");
  });

  it("maps agent_settled(aborted=true) to execution_interrupted", () => {
    const result = mapPiEvent({ type: "agent_settled", aborted: true } as AgentSessionEvent, ctx);
    expect(result?.type).toBe("execution_interrupted");
  });

  it("maps tool execution start/end", () => {
    const start = mapPiEvent(
      { type: "tool_execution_start", toolCallId: "tc1", toolName: "echo_note", args: { text: "hi" } } as AgentSessionEvent,
      ctx,
    );
    const end = mapPiEvent(
      { type: "tool_execution_end", toolCallId: "tc1", toolName: "echo_note", result: { content: [] }, isError: false, durationMs: 4 } as AgentSessionEvent,
      ctx,
    );
    expect(start).toMatchObject({ type: "tool_call_started", toolCallId: "tc1", toolName: "echo_note" });
    expect(end).toMatchObject({ type: "tool_call_completed", toolCallId: "tc1", durationMs: 4 });
  });

  it("maps failed tool execution to tool_call_failed", () => {
    const result = mapPiEvent(
      { type: "tool_execution_end", toolCallId: "tc1", toolName: "echo_note", result: "boom", isError: true } as AgentSessionEvent,
      ctx,
    );
    expect(result).toMatchObject({ type: "tool_call_failed", message: "boom" });
  });

  it("maps failed auto_retry_end to agent_error (B3)", () => {
    const result = mapPiEvent(
      { type: "auto_retry_end", success: false, attempt: 3, finalError: "Invalid API key" } as AgentSessionEvent,
      ctx,
    );
    expect(result).toMatchObject({ type: "agent_error", message: "Invalid API key" });
  });

  it("ignores successful auto_retry_end", () => {
    const result = mapPiEvent(
      { type: "auto_retry_end", success: true, attempt: 2 } as AgentSessionEvent,
      ctx,
    );
    expect(result).toBeNull();
  });

  it("does not leak unknown Pi events", () => {
    expect(mapPiEvent({ type: "queue_update", steering: [], followUp: [] } as AgentSessionEvent, ctx)).toBeNull();
  });
});
