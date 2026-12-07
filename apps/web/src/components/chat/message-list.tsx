"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Sparkles } from "lucide-react";
import type { SessionMessage } from "@workbench/shared";
import { formatTime } from "../../lib/format.ts";
import { collectToolCalls, type ToolCallView } from "../../lib/tool-calls.ts";
import { cn } from "../../lib/utils.ts";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../ui/dialog.tsx";
import { Markdown } from "./markdown.tsx";
import { ToolCallCard } from "./tool-call-card.tsx";

interface Props {
  messages: SessionMessage[];
  liveToolCalls: ToolCallView[];
  running: boolean;
  emptyState?: ReactNode;
}

export function MessageList({ messages, liveToolCalls, running, emptyState }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null);

  const visible = useMemo(
    () => messages.filter((message) => message.role === "user" || message.role === "assistant"),
    [messages],
  );

  const callsById = useMemo(() => {
    const map = new Map<string, ToolCallView>();
    for (const call of collectToolCalls(messages, liveToolCalls)) map.set(call.id, call);
    return map;
  }, [messages, liveToolCalls]);

  const lastAssistant = [...visible].reverse().find((message) => message.role === "assistant");
  const showTyping = running && !(lastAssistant?.content.trim() || lastAssistant?.toolCalls?.length);

  const onScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    pinnedRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
  };

  useEffect(() => {
    if (pinnedRef.current) bottomRef.current?.scrollIntoView({ block: "end" });
  });

  return (
    <>
      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto flex min-w-0 w-full max-w-3xl flex-col gap-5 px-4 py-6">
          {visible.length === 0 && emptyState}
          {visible.map((message) => (
            <MessageItem key={message.id} message={message} calls={callsById} onPreview={setPreview} />
          ))}
          {showTyping && (
            <div className="flex items-center gap-3">
              <AssistantAvatar />
              <span className="flex items-center gap-1">
                <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.3s]" />
                <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.15s]" />
                <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground" />
              </span>
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      <Dialog open={Boolean(preview)} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="max-w-5xl bg-card p-2">
          <DialogHeader>
            <DialogTitle className="sr-only">查看图片</DialogTitle>
          </DialogHeader>
          {preview && (
            <img
              src={preview.src}
              alt={preview.alt}
              className="max-h-[80vh] w-full rounded object-contain"
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function AssistantAvatar() {
  return (
    <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/5 text-primary ring-1 ring-inset ring-border">
      <Sparkles className="size-3.5" />
    </div>
  );
}

function MessageItem({
  message,
  calls,
  onPreview,
}: {
  message: SessionMessage;
  calls: Map<string, ToolCallView>;
  onPreview: (image: { src: string; alt: string }) => void;
}) {
  if (message.role === "user") {
    return (
      <div className="flex flex-col items-end gap-1">
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-secondary px-4 py-2.5 text-sm leading-relaxed [overflow-wrap:anywhere]">
          {message.content && <div className="whitespace-pre-wrap">{message.content}</div>}
          {message.images && message.images.length > 0 && (
            <div className={cn("flex flex-wrap justify-end gap-1.5", message.content && "mt-2")}>
              {message.images.map((image, index) =>
                image.src ? (
                  <button
                    key={index}
                    type="button"
                    className="block cursor-zoom-in overflow-hidden rounded-lg border border-border"
                    onClick={() => onPreview({ src: image.src, alt: `附件图片 ${index + 1}` })}
                  >
                    <img
                      src={image.src}
                      alt={`附件图片 ${index + 1}`}
                      className="max-h-40 max-w-52 object-cover"
                    />
                  </button>
                ) : (
                  <span
                    key={index}
                    className="rounded-md border border-border bg-muted px-2 py-1 text-[11px] text-muted-foreground"
                  >
                    图片（过大，未预览）
                  </span>
                ),
              )}
            </div>
          )}
        </div>
        <time className="text-[11px] text-muted-foreground">{formatTime(message.timestamp)}</time>
      </div>
    );
  }

  const toolCards = message.toolCalls ?? [];
  const parts = message.parts ?? [];
  if (!message.content.trim() && toolCards.length === 0 && parts.length === 0) return null;

  return (
    <div className="flex min-w-0 gap-3">
      <AssistantAvatar />
      <div className="min-w-0 flex-1">
        {parts.length > 0 ? (
          <div className="grid min-w-0 gap-2">
            {parts.map((part, index) => {
              if (part.type === "text") {
                return part.text.trim() ? <Markdown key={`text-${index}`} content={part.text} /> : null;
              }
              const info = message.toolCalls?.find((call) => call.id === part.toolCallId);
              const view =
                calls.get(part.toolCallId) ??
                {
                  id: part.toolCallId,
                  name: info?.name ?? "tool",
                  args: info?.args,
                  status: "incomplete" as const,
                };
              return <ToolCallCard key={part.toolCallId} call={view} />;
            })}
          </div>
        ) : (
          <>
            {message.content.trim() && <Markdown content={message.content} />}
            {toolCards.length > 0 && (
              <div className="mt-2 grid gap-1.5">
                {toolCards.map((call) => (
                  <ToolCallCard
                    key={call.id}
                    call={calls.get(call.id) ?? { id: call.id, name: call.name, args: call.args, status: "incomplete" }}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
