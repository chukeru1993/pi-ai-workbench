"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Blocks, Loader2 } from "lucide-react";
import { apiClient } from "../../lib/api.ts";
import { useAuth } from "../../lib/auth.tsx";
import { Alert, AlertDescription } from "../../components/ui/alert.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Card } from "../../components/ui/card.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Label } from "../../components/ui/label.tsx";

export default function LoginPage() {
  const { me, loading, refresh } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && me && !me.user.mustChangePassword) router.replace("/");
  }, [loading, me, router]);

  if (loading) {
    return (
      <main className="flex min-h-dvh items-center justify-center px-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          正在验证登录状态…
        </div>
      </main>
    );
  }
  if (me && !me.user.mustChangePassword) return null;

  return (
    <main className="relative flex min-h-dvh items-center justify-center px-4 py-10">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-linear-to-b from-muted/70 to-transparent"
      />
      <div className="relative w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <div className="flex size-11 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <Blocks className="size-5" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight">团队工作台</h1>
          <p className="text-sm text-muted-foreground">预制能力 · 排查沉淀</p>
        </div>
        <Card className="p-6 shadow-sm">
          {me?.user.mustChangePassword ? <ChangePasswordForm onDone={refresh} /> : <LoginForm onDone={refresh} />}
        </Card>
        <p className="mt-6 text-center text-xs text-muted-foreground">内网使用 · 账号由管理员分配</p>
      </div>
    </main>
  );
}

function LoginForm({ onDone }: { onDone: () => Promise<void> }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiClient.auth.login(username.trim(), password);
      await onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
      <div className="grid gap-1.5">
        <Label htmlFor="username">用户名</Label>
        <Input
          id="username"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          autoComplete="username"
          autoFocus
          required
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="password">密码</Label>
        <Input
          id="password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          required
        />
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Button type="submit" className="w-full" disabled={busy}>
        {busy && <Loader2 className="animate-spin" />}
        {busy ? "登录中…" : "登录"}
      </Button>
    </form>
  );
}

function ChangePasswordForm({ onDone }: { onDone: () => Promise<void> }) {
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (newPassword !== confirm) {
      setError("两次输入的新密码不一致");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiClient.auth.changePassword(oldPassword, newPassword);
      await onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
      <Alert variant="warning">
        <AlertDescription>首次登录或密码被重置，请先修改密码。</AlertDescription>
      </Alert>
      <div className="grid gap-1.5">
        <Label htmlFor="old-password">当前密码</Label>
        <Input
          id="old-password"
          type="password"
          value={oldPassword}
          onChange={(event) => setOldPassword(event.target.value)}
          autoComplete="current-password"
          autoFocus
          required
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="new-password">新密码（至少 8 位）</Label>
        <Input
          id="new-password"
          type="password"
          value={newPassword}
          onChange={(event) => setNewPassword(event.target.value)}
          autoComplete="new-password"
          minLength={8}
          required
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="confirm-password">确认新密码</Label>
        <Input
          id="confirm-password"
          type="password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          autoComplete="new-password"
          minLength={8}
          required
        />
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Button type="submit" className="w-full" disabled={busy}>
        {busy && <Loader2 className="animate-spin" />}
        {busy ? "提交中…" : "修改密码并进入"}
      </Button>
    </form>
  );
}
