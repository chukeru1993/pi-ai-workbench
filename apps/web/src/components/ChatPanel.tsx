"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Loader2, Send, Square } from "lucide-react";
import type { SessionMessage } from "@workbench/shared";
import { formatTime } from "../lib/format.ts";
import { cn } from "../lib/utils.ts";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { EmptyState } from "./ui/empty-state.tsx";
import { Textarea } from "./ui/textarea.tsx";

interface Props {
  messages: SessionMessage[];
  running: boolean;
  hasSession: boolean;
  onSend: (text: string) => void;
  onInterrupt: () => void;
}

const ROLE_VARIANT: Record<
  SessionMessage["role"],
  "default" | "secondary" | "warning" | "info" | "outline"
> = {
  user: "secondary",
  assistant: "info",
  tool: "warning",
  system: "outline",
  other: "outline",
};

export function ChatPanel({ messages, running, hasSession, onSend, onInterrupt }: Props) {
  const [draft, setDraft] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const submit = () => {
    if (!draft.trim() || running || !hasSession) return;
    onSend(draft);
    setDraft("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    event.preventDefault();
    submit();
  };

  return (
    <section className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <span className="text-xs font-medium">对话</span>
        {running && (
          <Badge variant="info">
            <Loader2 className="animate-spin" />
            运行中
          </Badge>
        )}
        <span className="ml-auto text-[11px] text-muted-foreground">{messages.length} 条消息</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {!hasSession ? (
          <EmptyState title="未选择会话" description="从左侧选择或新建一个会话开始调试。" />
        ) : messages.length === 0 ? (
          <EmptyState title="还没有消息" description="输入一条消息，观察原始事件与工具调用。" />
        ) : (
          <div className="grid gap-2">
            {messages.map((message) => (
              <div
                key={message.id}
                className={cn(
                  "rounded-md border px-3 py-2",
                  message.role === "user" ? "border-border bg-secondary/50" : "border-border bg-card",
                )}
              >
                <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Badge variant={ROLE_VARIANT[message.role]}>{message.role}</Badge>
                  {message.toolName && <span className="font-mono">{message.toolName}</span>}
                  {message.isError && <Badge variant="destructive">error</Badge>}
                  <time className="ml-auto">{formatTime(message.timestamp)}</time>
                </div>
                <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">
                  {message.content || (running ? "…" : "")}
                </pre>
              </div>
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-border p-2.5">
        <div className="flex items-end gap-1.5">
          <Textarea
            className="max-h-32 min-h-9 flex-1 resize-none text-sm"
            rows={1}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={hasSession ? "发送消息…" : "先选择会话"}
            disabled={!hasSession}
          />
          <Button
            size="icon"
            aria-label="发送"
            disabled={!hasSession || running || !draft.trim()}
            onClick={submit}
          >
            <Send />
          </Button>
          <Button
            size="icon"
            variant="destructive"
            aria-label="中断"
            disabled={!hasSession || !running}
            onClick={onInterrupt}
          >
            <Square />
          </Button>
        </div>
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          Enter 发送 · Shift+Enter 换行 · 调试视图显示原始消息，不做 Markdown 渲染
        </p>
      </div>
    </section>
  );
}
