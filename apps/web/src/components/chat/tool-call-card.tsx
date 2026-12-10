"use client";

import { CheckCircle2, ChevronRight, CircleSlash, Database, Loader2, Wrench, XCircle } from "lucide-react";
import { Badge } from "../ui/badge.tsx";
import { cn } from "../../lib/utils.ts";
import { toolLabel, type ToolCallView } from "../../lib/tool-calls.ts";
import { DbToolDetail } from "./db-tool-detail.tsx";

const STATUS = {
  running: { label: "执行中", variant: "info" as const, icon: Loader2, spin: true },
  completed: { label: "完成", variant: "success" as const, icon: CheckCircle2, spin: false },
  failed: { label: "失败", variant: "destructive" as const, icon: XCircle, spin: false },
  incomplete: { label: "未返回", variant: "secondary" as const, icon: CircleSlash, spin: false },
};

function pretty(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function ToolCallCard({ call }: { call: ToolCallView }) {
  const meta = STATUS[call.status];
  const Icon = meta.icon;
  const args = pretty(call.args);
  const result = pretty(call.result ?? call.error);
  // 仅剩这两个数据库工具；历史会话里的 db_describe 走通用卡片展示原始结果。
  const isDbTool = call.name === "db_list_connections" || call.name === "db_query";
  const hasDetail = isDbTool || Boolean(args.trim() || result.trim());
  const ToolIcon = isDbTool ? Database : Wrench;

  return (
    <details className="group min-w-0 rounded-md border border-border bg-card text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
        <ToolIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="font-medium">{toolLabel(call.name)}</span>
        <span className="hidden font-mono text-[11px] text-muted-foreground sm:inline">{call.name}</span>
        <Badge variant={meta.variant} className="ml-auto">
          <Icon className={cn("size-3", meta.spin && "animate-spin")} />
          {meta.label}
        </Badge>
        {typeof call.durationMs === "number" && (
          <span className="shrink-0 text-[11px] text-muted-foreground">{call.durationMs}ms</span>
        )}
      </summary>
      {hasDetail && (
        <div className="grid gap-2 border-t border-border px-3 py-2">
          {isDbTool ? (
            <DbToolDetail call={call} />
          ) : (
            <>
              {args && (
                <div>
                  <div className="mb-1 text-[11px] font-medium text-muted-foreground">参数</div>
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-[11px]">
                    {args}
                  </pre>
                </div>
              )}
              {result && (
                <div>
                  <div className="mb-1 text-[11px] font-medium text-muted-foreground">
                    {call.status === "failed" ? "错误" : "结果"}
                  </div>
                  <pre
                    className={cn(
                      "max-h-64 overflow-auto whitespace-pre-wrap break-all rounded p-2 font-mono text-[11px]",
                      call.status === "failed" ? "bg-destructive/5 text-destructive" : "bg-muted",
                    )}
                  >
                    {result}
                  </pre>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </details>
  );
}
