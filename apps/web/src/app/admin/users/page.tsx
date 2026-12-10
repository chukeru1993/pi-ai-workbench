"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Search, ShieldCheck, ShieldOff, UserCheck, UserX, Users } from "lucide-react";
import { toast } from "sonner";
import type { UserInfo } from "@workbench/shared";
import { apiClient } from "../../../lib/api.ts";
import { useAuth } from "../../../lib/auth.tsx";
import { queryKeys } from "../../../lib/query.ts";
import { useConfirm } from "../../../components/ui/confirm-dialog.tsx";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { Badge } from "../../../components/ui/badge.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Card } from "../../../components/ui/card.tsx";
import { PageHeader } from "../../../components/ui/page-header.tsx";
import { EmptyState } from "../../../components/ui/empty-state.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { Combobox } from "../../../components/ui/combobox.tsx";
import { Skeleton } from "../../../components/ui/skeleton.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table.tsx";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

interface CreateUserInput {
  username: string;
  displayName: string;
  role?: string;
  password?: string;
}

export default function AdminUsersPage() {
  const { me } = useAuth();
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [keyword, setKeyword] = useState("");
  const [notice, setNotice] = useState<{ username: string; password: string } | null>(null);

  const usersQuery = useQuery({ queryKey: queryKeys.admin.users, queryFn: () => apiClient.admin.users() });

  const createMutation = useMutation({
    mutationFn: (input: CreateUserInput) => apiClient.admin.createUser(input),
    onSuccess: (result) => {
      if (result.initialPassword) {
        setNotice({ username: result.user.username, password: result.initialPassword });
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.users });
      toast.success("账号已创建");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { role?: string; status?: string; password?: string } }) =>
      apiClient.admin.updateUser(id, patch),
    onSuccess: (result, variables) => {
      if (result.initialPassword) {
        setNotice({ username: result.user.username, password: result.initialPassword });
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.users });
      toast.success(variables.patch.password !== undefined ? "密码已重置" : "账号已更新");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const users = usersQuery.data ?? [];
  const visible = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (user) => user.username.toLowerCase().includes(q) || user.displayName.toLowerCase().includes(q),
    );
  }, [users, keyword]);

  const toggleStatus = async (user: UserInfo) => {
    const disabling = user.status === "active";
    const ok = await confirm({
      title: `${disabling ? "停用" : "启用"} ${user.username}？`,
      description: disabling ? "该账号的登录会话会立即失效，之后将无法登录。" : "启用后该账号可以重新登录。",
      confirmLabel: disabling ? "停用" : "启用",
      destructive: disabling,
    });
    if (ok) updateMutation.mutate({ id: user.id, patch: { status: disabling ? "disabled" : "active" } });
  };

  const toggleRole = async (user: UserInfo) => {
    const promoting = user.role !== "admin";
    const ok = await confirm({
      title: `${promoting ? "提升" : "降级"} ${user.username}？`,
      description: promoting ? "管理员可以访问管理后台的全部功能。" : "降为成员后仅能使用成员工作台。",
      confirmLabel: promoting ? "升为管理员" : "降为成员",
      destructive: !promoting,
    });
    if (ok) updateMutation.mutate({ id: user.id, patch: { role: promoting ? "admin" : "member" } });
  };

  const resetPassword = async (user: UserInfo) => {
    const ok = await confirm({
      title: `重置 ${user.username} 的密码？`,
      description: "将生成新的初始密码，该账号下次登录必须修改密码。",
      confirmLabel: "重置密码",
      destructive: true,
    });
    if (ok) updateMutation.mutate({ id: user.id, patch: { password: "" } });
  };

  return (
    <div className="mx-auto grid w-full max-w-[1600px] gap-5 lg:flex lg:h-[calc(100dvh-6rem)] lg:min-h-0 lg:flex-col">
      <PageHeader
        className="shrink-0"
        title="用户管理"
        description="创建账号、启停用、调整角色与重置密码。新账号首次登录必须修改密码。"
      />

      <div className="shrink-0">
        <CreateUserForm busy={createMutation.isPending} onCreate={(input) => createMutation.mutateAsync(input)} />
      </div>

      {notice && (
        <Alert variant="success" className="shrink-0">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span>
              初始密码（仅显示这一次，请转交给成员）：
              <span className="font-mono ml-1 font-medium">
                {notice.username} / {notice.password}
              </span>
            </span>
            <Button size="sm" variant="outline" onClick={() => setNotice(null)}>
              我已记录
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <Card className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border p-4">
          <h2 className="text-sm font-medium">账号列表</h2>
          <Badge variant="secondary">{users.length}</Badge>
          <div className="relative ml-auto w-full sm:w-64">
            <Search className="absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="h-8 pl-7 text-xs"
              placeholder="搜索用户名或显示名"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2 sm:p-4">
          {usersQuery.isLoading ? (
            <div className="grid gap-2">
              {[0, 1, 2, 3].map((key) => (
                <Skeleton key={key} className="h-10 w-full" />
              ))}
            </div>
          ) : visible.length === 0 ? (
            <EmptyState
              icon={<Users className="size-5" />}
              title={keyword ? "没有匹配的账号" : "还没有账号"}
              description={keyword ? "换个关键词试试。" : "在上方创建第一个账号。"}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>用户</TableHead>
                  <TableHead>角色</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>待改密</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((user) => {
                  const isSelf = user.id === me?.user.id;
                  return (
                    <TableRow key={user.id}>
                      <TableCell>
                        <div className="flex items-center gap-1.5 font-medium">
                          {user.displayName}
                          {isSelf && <Badge variant="outline">我</Badge>}
                        </div>
                        <div className="font-mono text-xs text-muted-foreground">@{user.username}</div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={user.role === "admin" ? "default" : "secondary"}>
                          {user.role === "admin" ? "管理员" : "成员"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={user.status === "active" ? "success" : "secondary"}>
                          {user.status === "active" ? "启用" : "停用"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {user.mustChangePassword ? (
                          <Badge variant="warning">是</Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {!isSelf && (
                            <>
                              <Button variant="outline" size="sm" onClick={() => void toggleStatus(user)}>
                                {user.status === "active" ? <UserX /> : <UserCheck />}
                                {user.status === "active" ? "停用" : "启用"}
                              </Button>
                              <Button variant="outline" size="sm" onClick={() => void toggleRole(user)}>
                                {user.role === "admin" ? <ShieldOff /> : <ShieldCheck />}
                                {user.role === "admin" ? "降为成员" : "升为管理员"}
                              </Button>
                            </>
                          )}
                          <Button variant="outline" size="sm" onClick={() => void resetPassword(user)}>
                            <KeyRound />
                            重置密码
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </div>
      </Card>

      {dialog}
    </div>
  );
}

function CreateUserForm({
  busy,
  onCreate,
}: {
  busy: boolean;
  onCreate: (input: CreateUserInput) => Promise<unknown>;
}) {
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState("member");
  const [password, setPassword] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await onCreate({
        username: username.trim(),
        displayName: displayName.trim(),
        role,
        ...(password ? { password } : {}),
      });
      setUsername("");
      setDisplayName("");
      setPassword("");
      setRole("member");
    } catch {
      // Parent mutation reports the error via toast.
    }
  };

  return (
    <Card className="p-4">
      <h2 className="text-sm font-medium">创建账号</h2>
      <form className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-[1fr_1fr_140px_1fr_auto] xl:items-end" onSubmit={(event) => void submit(event)}>
        <div className="grid gap-1.5">
          <Label htmlFor="new-username">用户名</Label>
          <Input
            id="new-username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="2-32 位字母/数字/_.-"
            required
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="new-display-name">显示名</Label>
          <Input
            id="new-display-name"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            required
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="new-role">角色</Label>
          <Combobox
            id="new-role"
            value={role}
            onChange={setRole}
            options={[
              { value: "member", label: "成员" },
              { value: "admin", label: "管理员" },
            ]}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="new-password">初始密码（留空自动生成）</Label>
          <Input
            id="new-password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            minLength={password ? 8 : undefined}
            autoComplete="new-password"
          />
        </div>
        <Button type="submit" disabled={busy} className="w-full xl:w-auto">
          {busy ? "创建中…" : "创建"}
        </Button>
      </form>
    </Card>
  );
}
