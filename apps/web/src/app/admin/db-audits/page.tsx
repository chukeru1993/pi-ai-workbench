"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, RefreshCw, Search } from "lucide-react";
import type { DbQueryAuditInfo } from "@workbench/shared";
import { apiClient } from "../../../lib/api.ts";
import { queryKeys } from "../../../lib/query.ts";
import { Badge } from "../../../components/ui/badge.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Card } from "../../../components/ui/card.tsx";
import { Combobox } from "../../../components/ui/combobox.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog.tsx";
import { EmptyState } from "../../../components/ui/empty-state.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { PageHeader } from "../../../components/ui/page-header.tsx";
import { Skeleton } from "../../../components/ui/skeleton.tsx";

const PAGE_SIZE = 30;

const STATUS_META: Record<
  DbQueryAuditInfo["status"],
  { label: string; variant: "success" | "destructive" | "warning" }
> = {
  ok: { label: "成功", variant: "success" },
  rejected: { label: "已拒绝", variant: "destructive" },
  timeout: { label: "超时", variant: "warning" },
  db_error: { label: "数据库错误", variant: "destructive" },
};

function formatTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

export default function AdminDbAuditsPage() {
  const [connectionId, setConnectionId] = useState("");
  const [userId, setUserId] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const [sqlDialog, setSqlDialog] = useState<DbQueryAuditInfo | null>(null);

  const filters = { connectionId, userId, status, from, to };
  const hasActiveFilter = Object.values(filters).some((value) => value !== "");

  const connectionsQuery = useQuery({
    queryKey: queryKeys.admin.dbConnections,
    queryFn: () => apiClient.admin.dbConnections(),
  });
  const usersQuery = useQuery({ queryKey: queryKeys.admin.users, queryFn: () => apiClient.admin.users() });
  const query = useQuery({
    queryKey: queryKeys.admin.dbQueryAudits(filters, page),
    queryFn: () =>
      apiClient.admin.dbQueryAudits({
        ...filters,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      }),
    placeholderData: (previous) => previous,
  });

  const result = query.data;
  const totalPages = result ? Math.max(1, Math.ceil(result.total / PAGE_SIZE)) : 1;
  const connections = connectionsQuery.data ?? [];
  const users = usersQuery.data ?? [];

  const reset = () => {
    setConnectionId("");
    setUserId("");
    setStatus("");
    setFrom("");
    setTo("");
    setPage(0);
  };

  return (
    <div className="mx-auto grid w-full max-w-[1600px] gap-5 lg:flex lg:h-[calc(100dvh-6rem)] lg:min-h-0 lg:flex-col">
      <PageHeader
        className="shrink-0"
        title="数据库查询审计"
        description="Agent 通过 db_query 执行的只读查询留痕。仅记录 SQL 与指标，不保存查询结果。"
        actions={
          <>
            <Badge variant="secondary">{result?.total ?? 0}</Badge>
            <Button variant="outline" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>
              <RefreshCw className={query.isFetching ? "animate-spin" : undefined} />
              刷新
            </Button>
          </>
        }
      />

      <Card className="grid min-w-0 shrink-0 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="grid gap-1">
          <Label>数据库连接</Label>
          <Combobox
            value={connectionId}
            onChange={(value) => {
              setConnectionId(value);
              setPage(0);
            }}
            allowClear
            clearLabel="全部连接"
            options={connections.map((connection) => ({
              value: connection.id,
              label: `${connection.name} (${connection.kind === "oracle" ? "Oracle" : "SQL Server"})`,
            }))}
          />
        </div>
        <div className="grid gap-1">
          <Label>操作者</Label>
          <Combobox
            value={userId}
            onChange={(value) => {
              setUserId(value);
              setPage(0);
            }}
            allowClear
            clearLabel="全部用户"
            options={users.map((user) => ({
              value: user.id,
              label: user.displayName,
            }))}
          />
        </div>
        <div className="grid gap-1">
          <Label>状态</Label>
          <Combobox
            value={status}
            onChange={(value) => {
              setStatus(value);
              setPage(0);
            }}
            allowClear
            clearLabel="全部状态"
            options={Object.entries(STATUS_META).map(([value, meta]) => ({ value, label: meta.label }))}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="db-audit-from">开始日期</Label>
          <Input
            id="db-audit-from"
            type="date"
            value={from}
            onChange={(event) => {
              setFrom(event.target.value);
              setPage(0);
            }}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="db-audit-to">结束日期</Label>
          <Input
            id="db-audit-to"
            type="date"
            value={to}
            onChange={(event) => {
              setTo(event.target.value);
              setPage(0);
            }}
          />
        </div>
        <div className="flex items-end">
          <Button variant="outline" size="sm" className="w-full" onClick={reset} disabled={!hasActiveFilter}>
            <Search />
            重置筛选
          </Button>
        </div>
      </Card>

      <Card className="flex min-h-0 flex-1 flex-col p-2 sm:p-4">
        <div className="min-h-0 flex-1 overflow-y-auto">
        {query.isLoading ? (
          <div className="grid gap-2">
            {[0, 1, 2].map((key) => (
              <Skeleton key={key} className="h-10 w-full" />
            ))}
          </div>
        ) : !result || result.items.length === 0 ? (
          <EmptyState
            icon={<Search className="size-5" />}
            title={hasActiveFilter ? "没有符合条件的查询审计" : "还没有数据库查询记录"}
            description={
              hasActiveFilter
                ? "调整筛选条件后再试。"
                : "在能力中启用 db_query 并由 Agent 执行查询后，记录会出现在这里。"
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 text-left text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">时间</th>
                  <th className="px-3 py-2 font-medium">操作者</th>
                  <th className="px-3 py-2 font-medium">连接</th>
                  <th className="px-3 py-2 font-medium">状态</th>
                  <th className="px-3 py-2 font-medium">SQL</th>
                  <th className="px-3 py-2 font-medium">耗时</th>
                  <th className="px-3 py-2 font-medium">行数</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((item) => {
                  const meta = STATUS_META[item.status];
                  const preview = item.sqlText.replace(/\s+/g, " ").trim();
                  return (
                    <tr key={item.id} className="border-t border-border align-top">
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{formatTime(item.createdAt)}</td>
                      <td className="whitespace-nowrap px-3 py-2">{item.userDisplayName ?? item.userId ?? "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2">{item.connectionName ?? "已删除连接"}</td>
                      <td className="px-3 py-2">
                        <div className="grid gap-1">
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                          {item.errorCode && (
                            <span className="font-mono text-[11px] text-muted-foreground">{item.errorCode}</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          className="block max-w-[460px] cursor-pointer truncate text-left font-mono text-[11px] text-muted-foreground hover:text-foreground"
                          title={preview}
                          onClick={() => setSqlDialog(item)}
                        >
                          {preview}
                        </button>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{item.durationMs}ms</td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                        {item.rowCount}
                        {item.truncated && <span className="ml-1 text-warning">截断</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        </div>

        {result && result.total > PAGE_SIZE && (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-3 py-3 text-xs text-muted-foreground">
            <span>
              第 {page + 1} / {totalPages} 页，共 {result.total} 条
            </span>
            <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((current) => current - 1)}>
              <ChevronLeft />
              上一页
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page + 1 >= totalPages}
              onClick={() => setPage((current) => current + 1)}
            >
              下一页
              <ChevronRight />
            </Button>
          </div>
        )}
      </Card>

      <Dialog open={Boolean(sqlDialog)} onOpenChange={(open) => !open && setSqlDialog(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>查询 SQL</DialogTitle>
            <DialogDescription>
              {sqlDialog?.connectionName ?? "已删除连接"} · {sqlDialog ? formatTime(sqlDialog.createdAt) : ""}
            </DialogDescription>
          </DialogHeader>
          <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-3 font-mono text-xs">
            {sqlDialog?.sqlText}
          </pre>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {sqlDialog && <Badge variant={STATUS_META[sqlDialog.status].variant}>{STATUS_META[sqlDialog.status].label}</Badge>}
            {sqlDialog?.errorCode && <span className="font-mono">{sqlDialog.errorCode}</span>}
            {sqlDialog && <span>耗时 {sqlDialog.durationMs}ms</span>}
            {sqlDialog && <span>返回 {sqlDialog.rowCount} 行</span>}
            {sqlDialog?.truncated && <Badge variant="warning">结果已截断</Badge>}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
