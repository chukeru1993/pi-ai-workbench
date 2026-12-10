"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Loader2, Search } from "lucide-react";
import { apiClient, type AuditQueryResult } from "../../../lib/api";
import { formatDateTime } from "../../../lib/format";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { Combobox } from "../../../components/ui/combobox";

const PAGE_SIZE = 30;

const ACTION_GROUPS: Array<{ value: string; label: string }> = [
  { value: "", label: "全部动作" },
  { value: "auth", label: "登录/账号" },
  { value: "session", label: "会话" },
  { value: "playbook", label: "知识" },
  { value: "capability", label: "能力" },
  { value: "extension", label: "Extension" },
  { value: "skill", label: "Skill" },
  { value: "db_connection", label: "数据库连接" },
  { value: "maintenance", label: "数据维护" },
];

const RESOURCE_LABEL: Record<string, string> = {
  session: "会话",
  task: "任务",
  playbook: "知识条目",
  capability: "能力",
  skill: "Skill",
  user: "用户",
  upload: "附件",
  extension: "Extension",
  db_connection: "数据库连接",
  backup: "备份",
  maintenance: "维护",
};

function localizeAction(action: string): string {
  const known: Record<string, string> = {
    "auth.login": "登录",
    "auth.logout": "退出登录",
    "auth.password_change": "修改密码",
    "session.create": "创建会话",
    "session.archive": "归档会话",
    "session.delete": "删除会话",
    "session.rename": "重命名会话",
    "playbook.submit": "提交知识",
    "playbook.approve": "发布知识",
    "playbook.replace": "替代发布",
    "playbook.reject": "驳回知识",
    "playbook.offline": "下架知识",
    "playbook.metadata": "编辑元数据",
    "playbook.verify": "确认仍有效",
    "capability.create": "创建能力",
    "capability.update": "更新能力",
    "capability.publish": "发布能力",
    "capability.offline": "下架能力",
    "capability.delete": "删除能力",
    "extension.enable": "启用 Extension",
    "extension.disable": "停用 Extension",
    "skill.create": "新建 Skill",
    "skill.update": "编辑 Skill",
    "db_connection.create": "新建数据库连接",
    "db_connection.update": "更新数据库连接",
    "db_connection.delete": "删除数据库连接",
    "db_connection.test": "测试数据库连接",
    "maintenance.cleanup": "清理孤儿文件",
    "maintenance.backup": "数据备份",
    "upload.create": "上传附件",
  };
  return known[action] ?? action.replace(/[._]/g, " ");
}

export default function AdminAuditPage() {
  const [userId, setUserId] = useState("");
  const [action, setAction] = useState("");
  const [resourceType, setResourceType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);

  const filters = { userId, action, resourceType, from, to };
  const hasActiveFilter = Object.values(filters).some((value) => value !== "");

  const query = useQuery({
    queryKey: ["audit", filters, page],
    queryFn: () => apiClient.auditLogs({ ...filters, limit: PAGE_SIZE, offset: page * PAGE_SIZE }),
    placeholderData: (previous: AuditQueryResult | undefined) => previous,
  });
  const result: AuditQueryResult | undefined = query.data;
  const totalPages = result ? Math.max(1, Math.ceil(result.total / PAGE_SIZE)) : 1;

  const goPage = (next: number) => setPage(Math.min(Math.max(next, 0), totalPages - 1));

  return (
    <div className="grid gap-5 lg:flex lg:h-[calc(100dvh-6rem)] lg:min-h-0 lg:flex-col">
      <header className="shrink-0">
        <h1 className="text-lg font-semibold">审计与运行状态</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          登录、任务、上传、方案提交/审核、能力发布、数据维护等操作的留痕查询。记录不含请求体与凭证内容。
        </p>
      </header>

      <Card className="grid min-w-0 shrink-0 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="grid gap-1">
          <Label htmlFor="audit-action">动作（前缀）</Label>
          <Combobox
            id="audit-action"
            value={action}
            onChange={(value) => { setAction(value); setPage(0); }}
            options={ACTION_GROUPS}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="audit-user">操作者</Label>
          <Input id="audit-user" placeholder="用户名" value={userId} onChange={(event) => { setUserId(event.target.value); setPage(0); }} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="audit-resource">资源类型</Label>
          <Combobox
            id="audit-resource"
            value={resourceType}
            onChange={(value) => { setResourceType(value); setPage(0); }}
            options={[
              { value: "", label: "全部" },
              ...Object.entries(RESOURCE_LABEL).map(([value, label]) => ({ value, label })),
            ]}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="audit-from">开始日期</Label>
          <Input id="audit-from" type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(0); }} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="audit-to">结束日期</Label>
          <Input id="audit-to" type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(0); }} />
        </div>
        <div className="flex items-end">
          <Button
            variant="outline"
            size="sm"
            className="w-full"
            onClick={() => { setUserId(""); setAction(""); setResourceType(""); setFrom(""); setTo(""); setPage(0); }}
            disabled={!hasActiveFilter}
          >
            <Search />
            重置筛选
          </Button>
        </div>
      </Card>

      <Card className="flex min-h-0 flex-1 flex-col p-0">
        <div className="min-h-0 flex-1 overflow-y-auto">
        {query.isLoading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            加载中…
          </div>
        ) : query.isError || !result ? (
          <p className="py-16 text-center text-sm text-destructive">审计记录加载失败。</p>
        ) : result.items.length === 0 ? (
          <p className="py-16 text-center text-sm text-muted-foreground">
            {hasActiveFilter ? "没有符合筛选条件的记录。" : "还没有审计记录。"}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 text-left text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">时间</th>
                  <th className="px-3 py-2 font-medium">操作者</th>
                  <th className="px-3 py-2 font-medium">动作</th>
                  <th className="px-3 py-2 font-medium">资源</th>
                  <th className="px-3 py-2 font-medium">详情</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((item) => (
                  <tr key={item.id} className="border-t border-border">
                    <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                      {formatDateTime(item.createdAt)}
                    </td>
                    <td className="px-3 py-2">{item.userId ?? "—"}</td>
                    <td className="px-3 py-2">
                      <Badge variant={item.action.includes("delete") || item.action.includes("offline") ? "destructive" : "secondary"}>
                        {localizeAction(item.action)}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {RESOURCE_LABEL[item.resourceType] ?? item.resourceType}
                      {item.resourceId && <span className="ml-1 font-mono text-[10px]">{item.resourceId.slice(0, 12)}</span>}
                    </td>
                    <td className="max-w-0 truncate px-3 py-2 font-mono text-[11px] text-muted-foreground" title={item.detail ?? undefined}>
                      {item.detail ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        </div>
      </Card>

      {result && result.total > 0 && (
        <div className="flex shrink-0 items-center justify-between text-xs text-muted-foreground">
          <span>
            共 {result.total} 条 · 第 {page + 1} / {totalPages} 页
          </span>
          <div className="flex gap-1.5">
            <Button variant="outline" size="sm" onClick={() => goPage(page - 1)} disabled={page === 0 || query.isFetching}>
              <ChevronLeft />
              上一页
            </Button>
            <Button variant="outline" size="sm" onClick={() => goPage(page + 1)} disabled={page >= totalPages - 1 || query.isFetching}>
              下一页
              <ChevronRight />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
