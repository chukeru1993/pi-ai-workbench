"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DatabaseBackup, FileWarning, HardDriveDownload, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { OrphanItemView } from "../../../lib/api";
import { apiClient, type BackupEntryView, type CleanupResult, type OrphanReport } from "../../../lib/api";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { useConfirm } from "../../../components/ui/confirm-dialog";

const formatBytes = (bytes: number): string =>
  bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes > 0 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : "0";

const formatDateTime = (value: string): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", { hour12: false });
};

interface GroupConfig {
  key: keyof Pick<OrphanReport, "sessionFiles" | "workspaceDirs" | "uploadDirs">;
  title: string;
  description: string;
}

const GROUPS: GroupConfig[] = [
  {
    key: "sessionFiles",
    title: "孤儿会话记录",
    description: "data/sessions 下没有被任何会话引用的 JSONL（会话已删除但文件留下）",
  },
  {
    key: "workspaceDirs",
    title: "孤儿工作目录",
    description: "data/workspaces 下不属于任何现存会话的目录（按 cwd 与会话 id 双重排除）",
  },
  {
    key: "uploadDirs",
    title: "孤儿附件目录",
    description: "data/uploads 下按会话命名、但会话已不存在的目录",
  },
];

function GroupTable({ items }: { items: OrphanItemView[] }) {
  return (
    <div className="overflow-hidden rounded-md border border-border">
      <table className="w-full text-xs">
        <thead className="bg-muted/50 text-left text-muted-foreground">
          <tr>
            <th className="px-2 py-1.5 font-medium">路径（相对 data/）</th>
            <th className="w-20 px-2 py-1.5 text-right font-medium">文件数</th>
            <th className="w-20 px-2 py-1.5 text-right font-medium">大小</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.path} className="border-t border-border">
              <td className="max-w-0 truncate px-2 py-1.5 font-mono text-[11px]" title={item.displayPath}>
                {item.displayPath}
              </td>
              <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">{item.files}</td>
              <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">{formatBytes(item.sizeBytes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function MaintenancePage() {
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const scanQuery = useQuery({ queryKey: ["maintenance", "orphans"], queryFn: () => apiClient.admin.maintenance.scan() });
  const report = scanQuery.data;

  const groups = GROUPS.map((group) => ({ ...group, items: (report?.[group.key] ?? []) as OrphanItemView[] }));
  const totalItems = groups.reduce((sum, group) => sum + group.items.length, 0);
  const totalBytes = groups.reduce((sum, group) => sum + group.items.reduce((acc, item) => acc + item.sizeBytes, 0), 0);
  const danglingRows = (report?.danglingUploadRows ?? 0) + (report?.danglingFeedbackRows ?? 0);

  const cleanMutation = useMutation({
    mutationFn: () => apiClient.admin.maintenance.clean(),
    onSuccess: (result: CleanupResult) => {
      toast.success(
        `已清理：${result.deletedFiles} 个文件、${result.deletedDirs} 个目录，释放 ${formatBytes(result.freedBytes)}` +
          (result.danglingUploadRows + result.danglingFeedbackRows > 0
            ? `，删除悬空记录 ${result.danglingUploadRows + result.danglingFeedbackRows} 条`
            : ""),
      );
      void queryClient.invalidateQueries({ queryKey: ["maintenance"] });
    },
    onError: (error) => toast.error(`清理失败：${error instanceof Error ? error.message : String(error)}`),
  });

  const handleClean = async () => {
    const lines = groups
      .filter((group) => group.items.length > 0)
      .map((group) => `${group.title} ${group.items.length} 项`);
    if (danglingRows > 0) lines.push(`悬空反馈/上传记录 ${danglingRows} 条`);
    const ok = await confirm({
      title: "确认清理孤儿文件？",
      description: `将删除：${lines.join("、")}（共 ${totalItems} 项，${formatBytes(totalBytes)}）。删除前会重新扫描，只清理届时仍为孤儿的内容；知识库自有图片不受影响。`,
      confirmLabel: "清理",
      destructive: true,
    });
    if (ok) cleanMutation.mutate();
  };

  const backupQuery = useQuery({
    queryKey: ["maintenance", "backups"],
    queryFn: () => apiClient.admin.maintenance.backups(),
  });
  const backupMutation = useMutation({
    mutationFn: () => apiClient.admin.maintenance.createBackup(),
    onSuccess: (entry: BackupEntryView) => {
      toast.success(`备份完成：${entry.name}（${formatBytes(entry.sizeBytes)}）`);
      void queryClient.invalidateQueries({ queryKey: ["maintenance", "backups"] });
    },
    onError: (error) => toast.error(`备份失败：${error instanceof Error ? error.message : String(error)}`),
  });

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-4 p-4 md:p-6">
      {dialog}
      <Card className="p-5">
        <div className="flex flex-wrap items-start gap-3">
          <div className="grid flex-1 gap-1">
            <h1 className="flex items-center gap-2 text-base font-semibold">
              <DatabaseBackup className="size-4" />
              数据维护
            </h1>
            <p className="text-xs text-muted-foreground">
              左侧清理 data/ 下不再被数据库引用的文件（判定只依据 agent_sessions 的{" "}
              <code className="font-mono">session_file</code> / <code className="font-mono">cwd</code>{" "}
              字段与现存会话 id）；右侧把数据库、会话、知识库、附件等有价值内容打包备份到
              data/backups/。知识库自有图片（data/knowledge/）不参与清理、参与备份。
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => scanQuery.refetch()} disabled={scanQuery.isFetching}>
            {scanQuery.isFetching && <Loader2 className="size-3 animate-spin" />}
            重新扫描
          </Button>
        </div>
        {scanQuery.isError && (
          <p className="mt-3 flex items-center gap-1.5 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <FileWarning className="size-3.5" />
            扫描失败：{scanQuery.error instanceof Error ? scanQuery.error.message : String(scanQuery.error)}
          </p>
        )}
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {/* 左：孤儿清理 */}
        <div className="grid gap-4">
          {groups.map((group) => (
            <Card key={group.key} className="p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-medium">{group.title}</h2>
                <Badge variant={group.items.length > 0 ? "warning" : "secondary"}>
                  {group.items.length === 0 ? "无孤儿" : `${group.items.length} 项`}
                </Badge>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">{group.description}</p>
              {group.items.length > 0 && (
                <div className="mt-3">
                  <GroupTable items={group.items} />
                </div>
              )}
            </Card>
          ))}

          <Card className="p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex-1 text-xs text-muted-foreground">
                {report
                  ? `当前孤儿合计 ${totalItems} 项 / ${formatBytes(totalBytes)}` +
                    (danglingRows > 0 ? `，另有指向已删除会话的记录 ${danglingRows} 条` : "")
                  : "扫描中…"}
              </div>
              <Button variant="destructive" size="sm" onClick={handleClean} disabled={totalItems + danglingRows === 0 || cleanMutation.isPending}>
                {cleanMutation.isPending ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
                清理孤儿文件
              </Button>
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">
              清理前会重新扫描并以届时结果为准；清理动作写入审计日志（maintenance.cleanup）。
            </p>
          </Card>
        </div>

        {/* 右：数据备份 */}
        <Card className="p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-medium">
              <HardDriveDownload className="size-4" />
              数据备份
            </h2>
            <Badge variant={backupQuery.data && backupQuery.data.length > 0 ? "info" : "secondary"}>
              {backupQuery.data ? `${backupQuery.data.length} 份` : "…"}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            打包 workbench.db（一致性快照）+ sessions + knowledge + uploads + workspaces 到{" "}
            <code className="font-mono">data/backups/&lt;时间戳&gt;/</code>，含 manifest.json。恢复：停服后用备份
            目录内容覆盖 data/（保留 .env）再重启。
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => backupMutation.mutate()} disabled={backupMutation.isPending}>
              {backupMutation.isPending ? <Loader2 className="size-3 animate-spin" /> : <HardDriveDownload className="size-3" />}
              立即备份
            </Button>
            <Button variant="outline" size="sm" onClick={() => backupQuery.refetch()} disabled={backupQuery.isFetching}>
              刷新列表
            </Button>
          </div>
          {backupQuery.isError && (
            <p className="mt-2 flex items-center gap-1.5 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <FileWarning className="size-3.5" />
              备份列表加载失败
            </p>
          )}

          <div className="mt-3 grid gap-2">
            {(backupQuery.data ?? []).map((backup: BackupEntryView) => (
              <div key={backup.name} className="rounded-md border border-border p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-medium">{backup.name}</span>
                  <span className="text-[11px] text-muted-foreground">{formatDateTime(backup.createdAt)}</span>
                  <Badge variant="secondary" className="ml-auto">{formatBytes(backup.sizeBytes)}</Badge>
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground">
                  数据库 {formatBytes(backup.databaseSizeBytes)} · 会话 {backup.parts.sessions?.files ?? 0} 文件 · 知识图片{" "}
                  {backup.parts.knowledge?.files ?? 0} 文件 · 附件 {backup.parts.uploads?.files ?? 0} 文件 · 工作区{" "}
                  {backup.parts.workspaces?.files ?? 0} 文件
                </div>
              </div>
            ))}
            {backupQuery.data && backupQuery.data.length === 0 && (
              <p className="text-[11px] text-muted-foreground">还没有备份。建议在删除会话、批量操作或每次重要变更后手动备份一次。</p>
            )}
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">备份动作写入审计日志（maintenance.backup）。备份暂不自动删除，磁盘紧张时可手动清理旧目录。</p>
        </Card>
      </div>
    </div>
  );
}
