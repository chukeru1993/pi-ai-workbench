"use client";

import type { SessionInfo, TaskInfo } from "@workbench/shared";
import { formatRelativeTime } from "../lib/format.ts";
import { Card } from "./ui/card.tsx";

interface Props {
  sessions: SessionInfo[];
  tasks: TaskInfo[];
  settings: Record<string, unknown> | null;
}

export function Dashboard({ sessions, tasks, settings }: Props) {
  const workspace = settings?.workspace as { name?: string; id?: string } | undefined;
  const profiles = (settings?.profiles ?? []) as Array<{ name: string; id: string }>;
  const recentResults = tasks.filter((task) => task.status === "completed").slice(0, 5);
  const running = tasks.filter((task) => task.status === "running").length;

  return (
    <div className="grid gap-3 xl:grid-cols-3">
      <Metric label="会话" value={sessions.length} />
      <Metric label="任务" value={tasks.length} />
      <Metric label="运行中" value={running} />

      <Card className="p-4 xl:col-span-3">
        <h2 className="text-sm font-medium">最近会话</h2>
        <div className="mt-2 divide-y divide-border">
          {sessions.slice(0, 5).map((session) => (
            <div key={session.id} className="flex items-center gap-2 py-2 text-xs">
              <span className="min-w-0 flex-1 truncate">{session.name ?? session.id.slice(0, 8)}</span>
              <span className="text-muted-foreground">{session.status}</span>
              <span className="text-muted-foreground">{formatRelativeTime(session.updatedAt)}</span>
            </div>
          ))}
          {sessions.length === 0 && <p className="py-3 text-xs text-muted-foreground">暂无会话。</p>}
        </div>
      </Card>

      <Card className="p-4 xl:col-span-3">
        <h2 className="text-sm font-medium">Workspace &amp; Profiles</h2>
        <p className="mt-2 text-xs text-muted-foreground">
          Workspace：{workspace?.name ?? workspace?.id ?? "—"} · Agent Profiles：
          {profiles.map((profile) => profile.name).join(", ") || "—"}
        </p>
      </Card>

      <Card className="p-4 xl:col-span-3">
        <h2 className="text-sm font-medium">最近完成的任务</h2>
        <div className="mt-2 divide-y divide-border">
          {recentResults.map((task) => (
            <div key={task.id} className="flex items-center gap-2 py-2 text-xs">
              <span className="min-w-0 flex-1 truncate">{task.input.slice(0, 80)}</span>
              <span className="shrink-0 text-muted-foreground">{task.status}</span>
            </div>
          ))}
          {recentResults.length === 0 && <p className="py-3 text-xs text-muted-foreground">还没有完成的任务。</p>}
        </div>
      </Card>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <Card className="p-4">
      <div className="text-2xl font-semibold tabular-nums">{value}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{label}</div>
    </Card>
  );
}
