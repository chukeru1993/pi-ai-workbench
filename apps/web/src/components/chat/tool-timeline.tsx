"use client";

import { Loader2, Wrench } from "lucide-react";
import { Badge } from "../ui/badge.tsx";
import { cn } from "../../lib/utils.ts";
import { toolLabel, type ToolCallView } from "../../lib/tool-calls.ts";

interface Props {
  calls: ToolCallView[];
  running: boolean;
  className?: string;
}

export function ToolTimeline({ calls, running, className }: Props) {
  return (
    <aside className={cn("flex min-h-0 flex-col border-l border-border bg-card/40", className)}>
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <Wrench className="size-3.5 text-muted-foreground" />
        <span className="text-xs font-medium">执行过程</span>
        {running && <Loader2 className="size-3 animate-spin text-info" />}
        <Badge variant="secondary" className="ml-auto">
          {calls.length}
        </Badge>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {calls.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">本次会话还没有工具调用。</p>
        ) : (
          <ol className="grid gap-0.5">
            {calls.map((call) => (
              <li key={call.id} className="rounded-md px-2 py-1.5 text-xs hover:bg-muted">
                <div className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      call.status === "running" && "animate-pulse bg-info",
                      call.status === "completed" && "bg-success",
                      call.status === "failed" && "bg-destructive",
                      call.status === "incomplete" && "bg-muted-foreground/40",
                    )}
                  />
                  <span className="truncate font-medium">{toolLabel(call.name)}</span>
                  {typeof call.durationMs === "number" && (
                    <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">{call.durationMs}ms</span>
                  )}
                </div>
                <div className="mt-0.5 truncate pl-3 font-mono text-[10px] text-muted-foreground">{call.name}</div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </aside>
  );
}
