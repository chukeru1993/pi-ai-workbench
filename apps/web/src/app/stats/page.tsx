"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FolderKanban, Loader2, MessagesSquare, Send, Sparkles, TrendingUp } from "lucide-react";
import type { MemberStats, MemberStatsDay } from "@workbench/shared";
import { apiClient } from "../../lib/api.ts";
import { RequireAuth } from "../../lib/auth.tsx";
import { AppShell } from "../../components/layout/app-shell.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { Card } from "../../components/ui/card.tsx";

const RANGE_OPTIONS = [7, 30, 90] as const;

const SESSION_STATUS_LABEL: Record<string, string> = {
  completed: "已完成",
  idle: "空闲",
  archived: "已归档",
  active: "进行中",
};

const KNOWLEDGE_STATUS_LABEL: Record<string, string> = {
  pending: "待审核",
  published: "已发布",
  rejected: "已驳回",
  offline: "已下架",
  superseded: "已替代",
};

function StatCard(props: { icon: React.ReactNode; label: string; value: number | string; hint?: string }) {
  return (
    <Card className="flex items-center gap-3 p-4">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
        {props.icon}
      </div>
      <div className="min-w-0">
        <div className="text-2xl font-semibold tabular-nums leading-none">{props.value}</div>
        <div className="mt-1 text-xs text-muted-foreground">{props.label}</div>
      </div>
      {props.hint && <div className="ml-auto text-[11px] text-muted-foreground">{props.hint}</div>}
    </Card>
  );
}

/**
 * Grouped bar chart over the daily trend. Hand-rolled SVG on purpose: the app has no
 * chart dependency, and two series don't justify adding one.
 */
function TrendChart({ trend }: { trend: MemberStatsDay[] }) {
  const width = 720;
  const height = 180;
  const padding = { top: 12, right: 8, bottom: 22, left: 8 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const max = Math.max(1, ...trend.map((day) => Math.max(day.sessions, day.knowledge)));
  const slot = plotWidth / Math.max(1, trend.length);
  const barWidth = Math.max(2, Math.min(10, slot / 3));

  const barX = (index: number, series: 0 | 1) =>
    padding.left + index * slot + slot / 2 + (series === 0 ? -barWidth - 1 : 1);
  const barHeight = (value: number) => Math.round((value / max) * (plotHeight - 6));

  // Label at most ~8 ticks so 90-day ranges stay readable.
  const labelStep = Math.max(1, Math.ceil(trend.length / 8));

  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-44 w-full min-w-[560px]" role="img" aria-label="日会话与知识提交趋势">
        {[0.5, 1].map((fraction) => (
          <line
            key={fraction}
            x1={padding.left}
            x2={width - padding.right}
            y1={padding.top + (plotHeight - 6) * (1 - fraction)}
            y2={padding.top + (plotHeight - 6) * (1 - fraction)}
            className="stroke-border"
            strokeDasharray="3 4"
          />
        ))}
        {trend.map((day, index) => {
          const sessionsHeight = barHeight(day.sessions);
          const knowledgeHeight = barHeight(day.knowledge);
          return (
            <g key={day.date}>
              <rect
                x={barX(index, 0)}
                y={padding.top + plotHeight - 6 - sessionsHeight}
                width={barWidth}
                height={Math.max(day.sessions > 0 ? 2 : 0, sessionsHeight)}
                rx={1.5}
                className="fill-primary"
              >
                <title>{`${day.date} 会话 ${day.sessions}`}</title>
              </rect>
              <rect
                x={barX(index, 1)}
                y={padding.top + plotHeight - 6 - knowledgeHeight}
                width={barWidth}
                height={Math.max(day.knowledge > 0 ? 2 : 0, knowledgeHeight)}
                rx={1.5}
                className="fill-success"
              >
                <title>{`${day.date} 知识提交 ${day.knowledge}`}</title>
              </rect>
              {index % labelStep === 0 && (
                <text
                  x={padding.left + index * slot + slot / 2}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[10px]"
                >
                  {day.date.slice(5)}
                </text>
              )}
            </g>
          );
        })}
        <line
          x1={padding.left}
          x2={width - padding.right}
          y1={padding.top + plotHeight - 6}
          y2={padding.top + plotHeight - 6}
          className="stroke-border"
        />
      </svg>
      <div className="mt-1 flex items-center gap-4 px-1 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-primary" /> 会话
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-success" /> 知识提交
        </span>
      </div>
    </div>
  );
}

function CapabilityBars({ items }: { items: MemberStats["byCapability"] }) {
  const max = Math.max(1, ...items.map((item) => item.count));
  if (items.length === 0) return <p className="text-xs text-muted-foreground">时间范围内没有发起过会话。</p>;
  return (
    <div className="grid gap-2">
      {items.map((item) => (
        <div key={item.capabilityId ?? "none"} className="grid gap-1">
          <div className="flex items-center justify-between text-xs">
            <span className="truncate">{item.name}</span>
            <span className="tabular-nums text-muted-foreground">{item.count}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.round((item.count / max) * 100)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function StatsBody({ days }: { days: number }) {
  const query = useQuery({
    queryKey: ["memberStats", days],
    queryFn: () => apiClient.memberStats(days),
  });

  if (query.isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        正在统计…
      </div>
    );
  }
  if (query.isError || !query.data) {
    return <p className="py-16 text-center text-sm text-destructive">统计加载失败，请稍后重试。</p>;
  }

  const stats: MemberStats = query.data;
  const knowledgeEntries = Object.entries(stats.knowledgeByStatus);

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard icon={<MessagesSquare className="size-4" />} label="发起会话" value={stats.overview.sessions} />
        <StatCard icon={<TrendingUp className="size-4" />} label="活跃天数" value={stats.overview.activeDays} hint={`共 ${stats.range.days} 天`} />
        <StatCard icon={<Sparkles className="size-4" />} label="执行次数" value={stats.overview.taskRuns} />
        <StatCard icon={<Send className="size-4" />} label="知识提交" value={stats.overview.knowledgeSubmitted} />
        <StatCard icon={<FolderKanban className="size-4" />} label="知识发布" value={stats.overview.knowledgePublished} />
      </div>

      <Card className="p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-medium">日趋势</h2>
          <span className="text-[11px] text-muted-foreground">
            {stats.range.from} ~ {stats.range.to}
          </span>
        </div>
        <TrendChart trend={stats.dailyTrend} />
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-medium">会话类型（按能力）</h2>
          <CapabilityBars items={stats.byCapability} />
        </Card>
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-medium">知识库情况</h2>
          {knowledgeEntries.length === 0 ? (
            <p className="text-xs text-muted-foreground">还没有提交过知识条目。</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {knowledgeEntries.map(([status, count]) => (
                <Badge key={status} variant={status === "published" ? "success" : status === "pending" ? "info" : "secondary"}>
                  {KNOWLEDGE_STATUS_LABEL[status] ?? status} {count}
                </Badge>
              ))}
            </div>
          )}
          <p className="mt-1.5 text-[11px] text-muted-foreground">全部时间的提交分布；上方日趋势为时间范围内的提交节奏。</p>
          {stats.statusBreakdown.length > 0 && (
            <>
              <h3 className="mb-2 mt-4 text-xs font-medium text-muted-foreground">会话状态</h3>
              <div className="flex flex-wrap gap-1.5">
                {stats.statusBreakdown.map((entry) => (
                  <Badge key={entry.status} variant="outline">
                    {SESSION_STATUS_LABEL[entry.status] ?? entry.status} {entry.count}
                  </Badge>
                ))}
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

export default function StatsPage() {
  const [days, setDays] = useState<number>(30);

  return (
    <RequireAuth>
      <AppShell>
        <div className="mx-auto grid w-full max-w-5xl gap-4 p-4 md:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-base font-semibold">统计查询</h1>
              <p className="text-xs text-muted-foreground">只统计你自己发起的会话与提交的知识。</p>
            </div>
            <div className="flex items-center gap-1.5">
              {RANGE_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setDays(option)}
                  className={`rounded-md border px-2.5 py-1 text-xs transition-colors ${
                    days === option ? "border-foreground/40 bg-muted font-medium text-foreground" : "border-border text-muted-foreground hover:bg-muted/60"
                  }`}
                >
                  近 {option} 天
                </button>
              ))}
            </div>
          </div>
          <StatsBody days={days} />
        </div>
      </AppShell>
    </RequireAuth>
  );
}
