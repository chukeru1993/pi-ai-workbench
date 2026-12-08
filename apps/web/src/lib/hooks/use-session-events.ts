"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AppAgentEvent, SessionMessage } from "@workbench/shared";
import { subscribeEvents } from "../api.ts";
import { newId } from "../id.ts";
import type { ToolCallView } from "../tool-calls.ts";

interface Options {
  /** Fired on a terminal event: refetch history / session metadata. */
  onTerminal?: () => void;
  /** Fired when the SSE connection drops. EventSource retries; callers should
   * refetch history to recover events missed while disconnected. */
  onReconnect?: () => void;
}

const streamMessageId = (runId: string) => `stream-${runId}`;

function ensureAssistant(messages: SessionMessage[], runId: string, timestamp: string): SessionMessage[] {
  const id = streamMessageId(runId);
  if (messages.some((message) => message.id === id)) return messages;
  return [...messages, { id, role: "assistant", content: "", parts: [], timestamp }];
}

/**
 * Subscribes to a session's SSE stream and folds events into renderable state.
 * History replay is owned by the caller (React Query) and passed in.
 */
export function useSessionEvents(
  sessionId: string | null,
  history: SessionMessage[] | undefined,
  options?: Options,
) {
  const [messages, setMessages] = useState<SessionMessage[]>([]);
  const [toolCalls, setToolCalls] = useState<ToolCallView[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    setMessages([]);
    setToolCalls([]);
    setRunning(false);
    setError(null);
  }, [sessionId]);

  useEffect(() => {
    if (history) setMessages(history);
  }, [history]);

  useEffect(() => {
    if (!sessionId) return;
    let disposed = false;
    let notifiedReconnect = false;

    const handle = (event: AppAgentEvent) => {
      if (disposed) return;
      switch (event.type) {
        case "agent_started":
          setRunning(true);
          setError(null);
          setMessages((current) => ensureAssistant(current, event.runId, event.timestamp));
          break;
        case "text_delta":
          setMessages((current) =>
            ensureAssistant(current, event.runId, event.timestamp).map((message) => {
              if (message.id !== streamMessageId(event.runId)) return message;
              const parts = [...(message.parts ?? [])];
              const last = parts[parts.length - 1];
              if (last?.type === "text") {
                parts[parts.length - 1] = { ...last, text: last.text + event.delta };
              } else {
                parts.push({ type: "text", text: event.delta });
              }
              return { ...message, content: message.content + event.delta, parts };
            }),
          );
          break;
        case "tool_call_started":
          setToolCalls((current) => [
            ...current.filter((call) => call.id !== event.toolCallId),
            { id: event.toolCallId, name: event.toolName, args: event.args, status: "running" },
          ]);
          setMessages((current) =>
            ensureAssistant(current, event.runId, event.timestamp).map((message) => {
              if (message.id !== streamMessageId(event.runId)) return message;
              const hasCall = (message.parts ?? []).some(
                (part) => part.type === "toolCall" && part.toolCallId === event.toolCallId,
              );
              return {
                ...message,
                toolCalls: [
                  ...(message.toolCalls ?? []).filter((call) => call.id !== event.toolCallId),
                  { id: event.toolCallId, name: event.toolName, args: event.args },
                ],
                parts: hasCall
                  ? message.parts
                  : [...(message.parts ?? []), { type: "toolCall", toolCallId: event.toolCallId }],
              };
            }),
          );
          break;
        case "tool_call_completed":
          setToolCalls((current) =>
            current.some((call) => call.id === event.toolCallId)
              ? current.map((call) =>
                  call.id === event.toolCallId
                    ? { ...call, status: "completed", result: event.result, durationMs: event.durationMs }
                    : call,
                )
              : [...current, {
                  id: event.toolCallId,
                  name: event.toolName,
                  status: "completed",
                  result: event.result,
                  durationMs: event.durationMs,
                }],
          );
          break;
        case "tool_call_failed":
          setToolCalls((current) =>
            current.some((call) => call.id === event.toolCallId)
              ? current.map((call) =>
                  call.id === event.toolCallId
                    ? { ...call, status: "failed", error: event.message }
                    : call,
                )
              : [...current, {
                  id: event.toolCallId,
                  name: event.toolName,
                  status: "failed",
                  error: event.message,
                }],
          );
          break;
        case "agent_completed":
          setRunning(false);
          optionsRef.current?.onTerminal?.();
          break;
        case "execution_interrupted":
          setRunning(false);
          setError("已中断本次执行");
          optionsRef.current?.onTerminal?.();
          break;
        case "agent_error":
          setRunning(false);
          setError(event.message);
          optionsRef.current?.onTerminal?.();
          break;
        case "session_updated":
          break;
      }
    };

    const unsubscribe = subscribeEvents(sessionId, handle, () => {
      if (disposed || notifiedReconnect) return;
      notifiedReconnect = true;
      optionsRef.current?.onReconnect?.();
    });

    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [sessionId]);

  const appendUserMessage = useCallback((text: string, images?: SessionMessage["images"]) => {
    setMessages((current) => [
      ...current,
      {
        id: newId(),
        role: "user",
        content: text,
        timestamp: new Date().toISOString(),
        ...(images && images.length > 0 ? { images } : {}),
      },
    ]);
  }, []);

  const reportError = useCallback((message: string) => setError(message), []);
  const dismissError = useCallback(() => setError(null), []);

  return { messages, toolCalls, running, error, appendUserMessage, reportError, dismissError };
}
