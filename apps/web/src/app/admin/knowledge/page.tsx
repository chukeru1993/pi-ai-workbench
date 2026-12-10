"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BarChart3 } from "lucide-react";
import { apiClient } from "../../../lib/api.ts";
import { queryKeys } from "../../../lib/query.ts";
import { Badge } from "../../../components/ui/badge.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Card } from "../../../components/ui/card.tsx";
import { EmptyState } from "../../../components/ui/empty-state.tsx";
import { Skeleton } from "../../../components/ui/skeleton.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table.tsx";

const percent = (value: number): string => `${Math.round(value * 100)}%`;

export default function AdminKnowledgeStatsPage() {
  const statsQuery = useQuery({
    queryKey: queryKeys.admin.knowledgeStats,
    queryFn: () => apiClient.admin.knowledgeStats(),
  });
  const stats = statsQuery.data;

  const metrics = stats
    ? [
        { label: "已发布知识", value: String(stats.published) },
        { label: "待审核", value: String(stats.pending) },
        { label: "待复审", value: String(stats.stale) },
        { label: "检索次数", value: String(stats.searches) },
        { label: "零命中检索", value: String(stats.zeroHitSearches) },
        { label: "命中率", value: percent(stats.hitRate) },
        { label: "反馈次数", value: String(stats.feedback) },
        { label: "有帮助率", value: percent(stats.helpfulRate) },
      ]
    : [];

  return (
    <div className="grid gap-5 lg:flex lg:h-[calc(100dvh-6rem)] lg:min-h-0 lg:flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-2">
        <div>
          <h1 className="text-lg font-semibold">知识看板</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            检索命中、反馈和待复审概览；数据来自知识库搜索与「能解决 / 不能解决」反馈。
          </p>
        </div>
        <Button asChild variant="outline" className="ml-auto">
          <Link href="/admin/playbooks">
            去知识审核
            <ArrowRight />
          </Link>
        </Button>
      </header>

      {statsQuery.isLoading && (
        <div className="grid shrink-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((key) => (
            <Skeleton key={key} className="h-20 w-full rounded-lg" />
          ))}
        </div>
      )}

      {statsQuery.isError && (
        <Card className="p-4 text-sm text-destructive">
          {statsQuery.error instanceof Error ? statsQuery.error.message : "加载失败"}
        </Card>
      )}

      {stats && (
        <div className="grid shrink-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {metrics.map((metric) => (
            <Card key={metric.label} className="p-4">
              <div className="text-2xl font-semibold tabular-nums">{metric.value}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">{metric.label}</div>
            </Card>
          ))}
        </div>
      )}

      {stats && (
        <Card className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-2 border-b border-border p-4">
            <h2 className="text-sm font-medium">高频未命中查询</h2>
            <Badge variant="secondary">{stats.topUnresolved.length}</Badge>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2 sm:p-4">
            {stats.topUnresolved.length === 0 ? (
              <EmptyState
                icon={<BarChart3 className="size-5" />}
                title="暂无未命中记录"
                description="等成员开始检索后，这里会显示搜索后没有命中的关键词。"
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>查询</TableHead>
                    <TableHead className="w-24 text-right">次数</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {stats.topUnresolved.map((item) => (
                    <TableRow key={item.query}>
                      <TableCell className="text-sm">{item.query}</TableCell>
                      <TableCell className="text-right tabular-nums">{item.count}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
