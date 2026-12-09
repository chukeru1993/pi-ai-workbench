"use client";

import { useMemo, useState, type ReactNode } from "react";
import { PageHeader } from "../components/ui/page-header.tsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Loader2, MessageSquare, Sparkles } from "lucide-react";
import { toast } from "sonner";
import type { CapabilityDetail } from "@workbench/shared";
import { apiClient } from "../lib/api.ts";
import { RequireAuth, useAuth } from "../lib/auth.tsx";
import { queryKeys } from "../lib/query.ts";
import { formatRelativeTime } from "../lib/format.ts";
import { AppShell } from "../components/layout/app-shell.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Card } from "../components/ui/card.tsx";
import { Skeleton } from "../components/ui/skeleton.tsx";

export default function HomePage() {
  return (
    <RequireAuth>
      <AppShell>
        <CapabilityCenter />
      </AppShell>
    </RequireAuth>
  );
}

function CapabilityCenter() {
  const { me } = useAuth();
  const router = useRouter();
  const [category, setCategory] = useState("all");
  const [launching, setLaunching] = useState<string | null>(null);

  const capabilitiesQuery = useQuery({ queryKey: queryKeys.capabilities, queryFn: () => apiClient.capabilities() });
  const sessionsQuery = useQuery({ queryKey: queryKeys.sessions, queryFn: () => apiClient.sessions() });

  const capabilities = capabilitiesQuery.data ?? [];
  const categories = useMemo(
    () => [...new Set(capabilities.map((item) => item.category).filter((value): value is string => Boolean(value)))],
    [capabilities],
  );
  const visible = category === "all" ? capabilities : capabilities.filter((item) => item.category === category);

  const capabilityNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const capability of capabilities) map.set(capability.id, capability.name);
    return map;
  }, [capabilities]);

  const recent = useMemo(
    () =>
      (sessionsQuery.data ?? [])
        .filter((session) => session.status !== "archived")
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
        .slice(0, 6),
    [sessionsQuery.data],
  );

  const launch = async (capability: CapabilityDetail) => {
    setLaunching(capability.id);
    try {
      const session = await apiClient.createSession(undefined, capability.id);
      router.push(`/chat/${session.id}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setLaunching(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1600px] px-4 py-5">
      <PageHeader
        title={`你好，${me?.user.displayName}`}
        description="选择一个能力开始工作，或继续最近的会话。"
      />

      <div className="mt-5">
        {me?.devMode && (
          <div className="mb-6 rounded-lg border border-warning/30 bg-warning/5 px-4 py-2.5 text-xs text-warning">
            当前为开发单用户模式（WORKBENCH_DEV_AUTH）。团队部署请关闭该模式并使用账号登录。
          </div>
        )}

      <section>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-medium">能力中心</h2>
          <Badge variant="secondary">{visible.length}</Badge>
          {categories.length > 1 && (
            <div className="ml-auto flex flex-wrap gap-1">
              <FilterChip active={category === "all"} onClick={() => setCategory("all")}>
                全部
              </FilterChip>
              {categories.map((name) => (
                <FilterChip key={name} active={category === name} onClick={() => setCategory(name)}>
                  {name}
                </FilterChip>
              ))}
            </div>
          )}
        </div>

        {capabilitiesQuery.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((key) => (
              <Skeleton key={key} className="h-40 w-full rounded-lg" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <Card className="border-dashed p-10 text-center">
            <Sparkles className="mx-auto size-6 text-muted-foreground" />
            <h3 className="mt-3 text-sm font-medium">暂无已发布的能力</h3>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
              能力卡片由管理员在后台创建并发布。发布后，成员可以在这里直接点击使用。
            </p>
            {me?.user.role === "admin" && (
              <Link
                href="/admin/capabilities"
                className="mt-4 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              >
                前往创建能力
              </Link>
            )}
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((capability) => (
              <button
                key={capability.id}
                onClick={() => void launch(capability)}
                disabled={launching !== null}
                className="group flex flex-col rounded-lg border border-border bg-card p-5 text-left shadow-xs transition-all hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="flex size-10 items-center justify-center rounded-lg bg-muted text-xl">
                    {capability.icon ?? <Sparkles className="size-5 text-muted-foreground" />}
                  </span>
                  {capability.category && <Badge variant="secondary">{capability.category}</Badge>}
                </div>
                <h3 className="mt-3 text-sm font-semibold">{capability.name}</h3>
                <p className="mt-1 line-clamp-2 min-h-10 text-xs leading-relaxed text-muted-foreground">
                  {capability.description ?? "暂无描述"}
                </p>
                <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground group-hover:text-foreground">
                  {launching === capability.id ? (
                    <>
                      <Loader2 className="size-3.5 animate-spin" />
                      正在打开…
                    </>
                  ) : (
                    <>
                      开始使用
                      <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
                    </>
                  )}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="mt-10">
        <div className="mb-3 flex items-center gap-2">
          <h2 className="text-sm font-medium">最近会话</h2>
          {recent.length > 0 && <span className="text-xs text-muted-foreground">最近 {recent.length} 条</span>}
        </div>
        {recent.length === 0 ? (
          <Card className="border-dashed p-6 text-center text-sm text-muted-foreground">
            还没有会话，从上面的能力卡片开始。
          </Card>
        ) : (
          <Card className="divide-y divide-border overflow-hidden">
            {recent.map((session) => (
              <Link
                key={session.id}
                href={`/chat/${session.id}`}
                className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/60"
              >
                <MessageSquare className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-sm">{session.name ?? "未命名会话"}</span>
                <Badge variant="secondary" className="hidden sm:inline-flex">
                  {session.capabilityId ? capabilityNames.get(session.capabilityId) ?? "能力已下架" : "通用会话"}
                </Badge>
                <span className="shrink-0 text-xs text-muted-foreground">{formatRelativeTime(session.updatedAt)}</span>
              </Link>
            ))}
          </Card>
        )}
      </section>
      </div>
    </div>
  );
}

function FilterChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? "rounded-full bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
          : "rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted"
      }
    >
      {children}
    </button>
  );
}
