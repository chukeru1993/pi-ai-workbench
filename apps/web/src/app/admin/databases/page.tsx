"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Database, Loader2, Pencil, Play, Plus, Power, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { DbConnectionInfo } from "@workbench/shared";
import { apiClient, type DbConnectionInput } from "../../../lib/api.ts";
import { queryKeys } from "../../../lib/query.ts";
import { useConfirm } from "../../../components/ui/confirm-dialog.tsx";
import { Badge } from "../../../components/ui/badge.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Card } from "../../../components/ui/card.tsx";
import { Combobox } from "../../../components/ui/combobox.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog.tsx";
import { EmptyState } from "../../../components/ui/empty-state.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { PageHeader } from "../../../components/ui/page-header.tsx";
import { Skeleton } from "../../../components/ui/skeleton.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table.tsx";

type Kind = DbConnectionInfo["kind"];

interface FormState {
  name: string;
  kind: Kind;
  host: string;
  port: string;
  databaseName: string;
  username: string;
  password: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
  maxRows: string;
  timeoutMs: string;
  enabled: boolean;
}

const EMPTY_FORM: FormState = {
  name: "",
  kind: "sqlserver",
  host: "",
  port: "1433",
  databaseName: "",
  username: "",
  password: "",
  encrypt: true,
  trustServerCertificate: true,
  maxRows: "100",
  timeoutMs: "15000",
  enabled: true,
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function toForm(connection: DbConnectionInfo): FormState {
  return {
    name: connection.name,
    kind: connection.kind,
    host: connection.host,
    port: String(connection.port),
    databaseName: connection.databaseName,
    username: connection.username,
    password: "",
    encrypt: connection.options.encrypt,
    trustServerCertificate: connection.options.trustServerCertificate,
    maxRows: String(connection.maxRows),
    timeoutMs: String(connection.timeoutMs),
    enabled: connection.enabled,
  };
}

function testBadge(connection: DbConnectionInfo) {
  if (connection.lastTestOk === null) return <Badge variant="outline">未测试</Badge>;
  if (connection.lastTestOk) {
    return (
      <Badge variant="success" title={connection.lastTestMessage ?? undefined}>
        成功
      </Badge>
    );
  }
  return (
    <Badge variant="destructive" title={connection.lastTestMessage ?? undefined}>
      失败
    </Badge>
  );
}

function formatTestTime(value: string | null): string | null {
  if (!value) return null;
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export default function AdminDatabasesPage() {
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<DbConnectionInfo | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);

  const connectionsQuery = useQuery({
    queryKey: queryKeys.admin.dbConnections,
    queryFn: () => apiClient.admin.dbConnections(),
  });
  const connections = connectionsQuery.data ?? [];
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: queryKeys.admin.dbConnections });

  useEffect(() => {
    if (!open) return;
    setForm(editing ? toForm(editing) : { ...EMPTY_FORM });
  }, [open, editing]);

  const saveMutation = useMutation({
    mutationFn: ({ id, input }: { id: string | null; input: DbConnectionInput }) =>
      id ? apiClient.admin.updateDbConnection(id, input) : apiClient.admin.createDbConnection(input),
    onSuccess: (_saved, variables) => {
      invalidate();
      setOpen(false);
      toast.success(variables.id ? "连接已更新" : "连接已创建");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const testMutation = useMutation({
    mutationFn: (id: string) => apiClient.admin.testDbConnection(id),
    onSuccess: (result) => {
      invalidate();
      if (result.ok) {
        const detail = result.version?.split("\n")[0]?.slice(0, 100);
        toast.success(detail ? `连接成功：${detail}` : `连接成功（${result.durationMs}ms）`);
      } else {
        toast.error(result.message ?? "连接失败");
      }
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const toggleMutation = useMutation({
    mutationFn: (connection: DbConnectionInfo) =>
      apiClient.admin.updateDbConnection(connection.id, { enabled: !connection.enabled }),
    onSuccess: (_updated, connection) => {
      invalidate();
      toast.success(connection.enabled ? "连接已停用" : "连接已启用");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.admin.deleteDbConnection(id),
    onSuccess: () => {
      invalidate();
      toast.success("连接已删除");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const openCreate = () => {
    setEditing(null);
    setOpen(true);
  };

  const openEdit = (connection: DbConnectionInfo) => {
    setEditing(connection);
    setOpen(true);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const input: DbConnectionInput = {
      name: form.name.trim(),
      kind: form.kind,
      host: form.host.trim(),
      port: Number(form.port),
      databaseName: form.databaseName.trim(),
      username: form.username.trim(),
      password: form.password || undefined,
      options: {
        encrypt: form.kind === "sqlserver" ? form.encrypt : false,
        trustServerCertificate: form.kind === "sqlserver" ? form.trustServerCertificate : false,
      },
      maxRows: Number(form.maxRows),
      timeoutMs: Number(form.timeoutMs),
      enabled: form.enabled,
    };
    saveMutation.mutate({ id: editing?.id ?? null, input });
  };

  const changeKind = (kind: Kind) => {
    setForm((previous) => {
      const defaultPort = kind === "oracle" ? "1521" : "1433";
      const previousDefault = previous.kind === "oracle" ? "1521" : "1433";
      return {
        ...previous,
        kind,
        port: previous.port === "" || previous.port === previousDefault ? defaultPort : previous.port,
        encrypt: kind === "sqlserver" ? previous.encrypt : false,
        trustServerCertificate: kind === "sqlserver" ? previous.trustServerCertificate : false,
      };
    });
  };

  const remove = async (connection: DbConnectionInfo) => {
    const ok = await confirm({
      title: `删除连接 ${connection.name}？`,
      description: "删除后 Agent 将无法使用该连接，已配置的能力关联也会失效。",
      confirmLabel: "删除",
      destructive: true,
    });
    if (ok) deleteMutation.mutate(connection.id);
  };

  return (
    <div className="mx-auto grid w-full max-w-[1600px] gap-5 lg:flex lg:h-[calc(100dvh-6rem)] lg:min-h-0 lg:flex-col">
      <PageHeader
        className="shrink-0"
        title="数据库连接"
        description="维护 Agent 可访问的业务测试库。仅支持测试环境，连接账号应为只读；密码加密存储，不会回显。"
        actions={
          <>
            <Badge variant="secondary">{connections.length}</Badge>
            <Button onClick={openCreate}>
              <Plus />
              新增连接
            </Button>
          </>
        }
      />

      <Card className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2 sm:p-4">
        {connectionsQuery.isLoading ? (
          <div className="grid gap-2">
            {[0, 1, 2].map((key) => (
              <Skeleton key={key} className="h-10 w-full" />
            ))}
          </div>
        ) : connections.length === 0 ? (
          <EmptyState
            icon={<Database className="size-5" />}
            title="还没有数据库连接"
            description="新增 HIS（SQL Server）、EMR 或平台新 HIS（Oracle）的测试库连接。"
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>名称</TableHead>
                <TableHead>类型</TableHead>
                <TableHead>地址</TableHead>
                <TableHead>库 / SID</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>最近测试</TableHead>
                <TableHead className="w-40 text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {connections.map((connection) => (
                <TableRow key={connection.id}>
                  <TableCell className="font-medium">{connection.name}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{connection.kind === "oracle" ? "Oracle" : "SQL Server"}</Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {connection.host}:{connection.port}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{connection.databaseName}</TableCell>
                  <TableCell>
                    <Badge variant={connection.enabled ? "success" : "secondary"}>
                      {connection.enabled ? "启用" : "停用"}
                    </Badge>
                  </TableCell>
                  <TableCell title={connection.lastTestMessage ?? undefined}>
                    <div className="grid gap-1">
                      {testBadge(connection)}
                      {formatTestTime(connection.lastTestedAt) && (
                        <span className="text-xs text-muted-foreground">{formatTestTime(connection.lastTestedAt)}</span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={testMutation.isPending && testMutation.variables === connection.id}
                        onClick={() => testMutation.mutate(connection.id)}
                      >
                        {testMutation.isPending && testMutation.variables === connection.id ? (
                          <Loader2 className="animate-spin" />
                        ) : (
                          <Play />
                        )}
                        测试
                      </Button>
                      <Button variant="ghost" size="icon" aria-label="编辑" title="编辑" onClick={() => openEdit(connection)}>
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={connection.enabled ? "停用" : "启用"}
                        title={connection.enabled ? "停用" : "启用"}
                        onClick={() => toggleMutation.mutate(connection)}
                      >
                        <Power />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="删除"
                        title="删除"
                        className="text-destructive hover:text-destructive"
                        onClick={() => void remove(connection)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? "编辑数据库连接" : "新增数据库连接"}</DialogTitle>
            <DialogDescription>
              仅接入测试库。建议为连接使用仅 SELECT 权限的账号。
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={submit}>
            <div className="grid gap-2">
              <Label htmlFor="db-name">名称</Label>
              <Input
                id="db-name"
                value={form.name}
                placeholder="如：HIS 测试库"
                required
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label>类型</Label>
                <Combobox
                  value={form.kind}
                  onChange={(value) => changeKind(value as Kind)}
                  options={[
                    { value: "sqlserver", label: "SQL Server" },
                    { value: "oracle", label: "Oracle" },
                  ]}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="db-port">端口</Label>
                <Input
                  id="db-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={form.port}
                  required
                  onChange={(event) => setForm({ ...form, port: event.target.value })}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="db-host">主机</Label>
                <Input
                  id="db-host"
                  value={form.host}
                  placeholder="IP 或主机名"
                  required
                  onChange={(event) => setForm({ ...form, host: event.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="db-database">{form.kind === "oracle" ? "SID" : "数据库名"}</Label>
                <Input
                  id="db-database"
                  value={form.databaseName}
                  placeholder={form.kind === "oracle" ? "如：ORCL" : "如：HISDB"}
                  required
                  onChange={(event) => setForm({ ...form, databaseName: event.target.value })}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="db-username">用户名</Label>
                <Input
                  id="db-username"
                  value={form.username}
                  autoComplete="off"
                  required
                  onChange={(event) => setForm({ ...form, username: event.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="db-password">密码</Label>
                <Input
                  id="db-password"
                  type="password"
                  value={form.password}
                  autoComplete="new-password"
                  placeholder={editing ? "留空表示不修改" : undefined}
                  required={!editing}
                  onChange={(event) => setForm({ ...form, password: event.target.value })}
                />
              </div>
            </div>

            {form.kind === "sqlserver" && (
              <div className="grid gap-2 rounded-md border border-border p-3">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={form.encrypt}
                    onChange={(event) => setForm({ ...form, encrypt: event.target.checked })}
                  />
                  加密连接（encrypt）
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={form.trustServerCertificate}
                    onChange={(event) => setForm({ ...form, trustServerCertificate: event.target.checked })}
                  />
                  信任服务器证书（测试库自签证书时开启）
                </label>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="db-max-rows">最大返回行数</Label>
                <Input
                  id="db-max-rows"
                  type="number"
                  min={1}
                  max={200}
                  value={form.maxRows}
                  onChange={(event) => setForm({ ...form, maxRows: event.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="db-timeout">查询超时（毫秒）</Label>
                <Input
                  id="db-timeout"
                  type="number"
                  min={1000}
                  max={60000}
                  step={1000}
                  value={form.timeoutMs}
                  onChange={(event) => setForm({ ...form, timeoutMs: event.target.value })}
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={form.enabled}
                onChange={(event) => setForm({ ...form, enabled: event.target.checked })}
              />
              启用（停用后 Agent 不可见）
            </label>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending && <Loader2 className="animate-spin" />}
                {editing ? "保存" : "创建"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {dialog}
    </div>
  );
}
