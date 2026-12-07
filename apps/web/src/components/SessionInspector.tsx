"use client";

import { Info, Wrench } from "lucide-react";
import type { SessionInfo } from "@workbench/shared";
import { cn } from "../lib/utils.ts";
import { Badge } from "./ui/badge.tsx";

export interface ToolCallView {
  id: string;
  name: string;
  status: "running" | "completed" | "failed";
  detail: string;
}

interface Props {
  session: SessionInfo | undefined;
  toolCalls: ToolCallView[];
  className?: string;
}

const STATUS_VARIANT = {
  running: "info",
  completed: "success",
  failed: "destructive",
} as const;

export function SessionInspector({ session, toolCalls, className }: Props) {
  return (
    <aside className={cn("flex h-full min-h-0 flex-col border-l border-border bg-card/40", className)}>
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <Info className="size-3.5 text-muted-foreground" />
        <span className="text-xs font-medium">会话信息</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {session ? (
          <pre className="whitespace-pre-wrap break-all rounded-md bg-muted p-2 font-mono text-[10px] leading-relaxed">
            {JSON.stringify(session, null, 2)}
          </pre>
        ) : (
          <p className="py-4 text-center text-xs text-muted-foreground">未选择会话</p>
        )}

        <div className="mt-4 flex items-center gap-2">
          <Wrench className="size-3.5 text-muted-foreground" />
          <span className="text-xs font-medium">工具调用</span>
          <Badge variant="secondary" className="ml-auto">
            {toolCalls.length}
          </Badge>
        </div>

        <div className="mt-2 grid gap-1.5">
          {toolCalls.length === 0 && (
            <p className="py-3 text-center text-xs text-muted-foreground">本次运行还没有工具调用。</p>
          )}
          {toolCalls.map((tool) => (
            <div key={tool.id} className="rounded-md border border-border bg-card p-2 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium">{tool.name}</span>
                <Badge variant={STATUS_VARIANT[tool.status]} className="ml-auto">
                  {tool.status}
                </Badge>
              </div>
              <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[10px] text-muted-foreground">
                {tool.detail}
              </pre>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
}
