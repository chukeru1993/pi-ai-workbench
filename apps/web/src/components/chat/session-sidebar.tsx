"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Loader2, MessageSquarePlus, MoreHorizontal, Pencil, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { SessionInfo } from "@workbench/shared";
import { apiClient } from "../../lib/api.ts";
import { queryKeys } from "../../lib/query.ts";
import { formatRelativeTime } from "../../lib/format.ts";
import { cn } from "../../lib/utils.ts";
import { Button } from "../ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.tsx";
import { Input } from "../ui/input.tsx";
import { Combobox } from "../ui/combobox.tsx";
import { Skeleton } from "../ui/skeleton.tsx";

type RangeFilter = "all" | "today" | "7d";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

interface Props {
  activeId: string;
  className?: string;
}

export function SessionSidebar({ activeId, className }: Props) {
  const router = useRouter();
  const queryClient = useQueryClient();

  const [keyword, setKeyword] = useState("");
  const [capabilityId, setCapabilityId] = useState("all");
  const [range, setRange] = useState<RangeFilter>("all");
  const [showArchived, setShowArchived] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<SessionInfo | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SessionInfo | null>(null);

  const sessionsQuery = useQuery({ queryKey: queryKeys.sessions, queryFn: () => apiClient.sessions() });
  const capabilitiesQuery = useQuery({ queryKey: queryKeys.capabilities, queryFn: () => apiClient.capabilities() });

  const capabilityNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const capability of capabilitiesQuery.data ?? []) map.set(capability.id, capability.name);
    return map;
  }, [capabilitiesQuery.data]);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    const now = Date.now();
    return (sessionsQuery.data ?? [])
      .filter((session) => showArchived || session.status !== "archived")
      .filter((session) => capabilityId === "all" || session.capabilityId === capabilityId)
      .filter((session) => {
        if (range === "all") return true;
        const updated = new Date(session.updatedAt).getTime();
        return range === "today" ? now - updated < 86_400_000 : now - updated < 7 * 86_400_000;
      })
      .filter((session) => !q || (session.name ?? "").toLowerCase().includes(q))
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }, [sessionsQuery.data, keyword, capabilityId, range, showArchived]);

  const invalidateSessions = () => queryClient.invalidateQueries({ queryKey: queryKeys.sessions });

  const createMutation = useMutation({
    mutationFn: (capabilityId: string) => apiClient.createSession(undefined, capabilityId),
    onSuccess: (session) => {
      void invalidateSessions();
      router.push(`/chat/${session.id}`);
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const renameMutation = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => apiClient.renameSession(id, name),
    onSuccess: () => {
      setRenameTarget(null);
      void invalidateSessions();
      toast.success("已重命名");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteSession(id, false),
    onSuccess: (_result, id) => {
      void invalidateSessions();
      toast.success("会话已归档");
      if (id === activeId) router.replace("/");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.deleteSession(id, true),
    onSuccess: (_result, id) => {
      setDeleteTarget(null);
      void invalidateSessions();
      toast.success("会话已删除");
      if (id === activeId) router.replace("/");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const startRename = (session: SessionInfo) => {
    setRenameTarget(session);
    setRenameValue(session.name ?? "");
  };

  const capabilityName = (id: string | null) =>
    id ? capabilityNames.get(id) ?? "能力已下架" : "通用会话";

  return (
    <aside className={cn("flex min-h-0 flex-col border-r border-border bg-card/40", className)}>
      <div className="border-b border-border p-2.5">
        <Button
          className="w-full justify-start gap-2"
          size="sm"
          disabled={createMutation.isPending}
          onClick={() => setNewChatOpen(true)}
        >
          {createMutation.isPending ? <Loader2 className="animate-spin" /> : <MessageSquarePlus />}
          新对话
        </Button>

        <div className="relative mt-2">
          <Search className="absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-8 pl-7 text-xs"
            placeholder="搜索会话"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
        </div>

        <div className="mt-2 grid grid-cols-2 gap-1.5">
          <Combobox
            className="h-8 text-xs"
            value={capabilityId}
            onChange={setCapabilityId}
            options={[
              { value: "all", label: "全部能力" },
              ...(capabilitiesQuery.data ?? []).map((capability) => ({ value: capability.id, label: capability.name })),
            ]}
          />
          <Combobox
            className="h-8 text-xs"
            value={range}
            onChange={(value) => setRange(value as RangeFilter)}
            options={[
              { value: "all", label: "全部时间" },
              { value: "today", label: "今天" },
              { value: "7d", label: "近 7 天" },
            ]}
          />
        </div>

        <label className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <input
            type="checkbox"
            className="size-3 accent-primary"
            checked={showArchived}
            onChange={(event) => setShowArchived(event.target.checked)}
          />
          包含已归档
        </label>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {sessionsQuery.isLoading && (
          <div className="grid gap-2 p-1.5">
            {[0, 1, 2, 3].map((key) => (
              <Skeleton key={key} className="h-10 w-full" />
            ))}
          </div>
        )}

        {filtered.map((session) => (
          <div
            key={session.id}
            className={cn(
              "group flex items-start gap-1 rounded-md px-2 py-2 transition-colors hover:bg-muted",
              session.id === activeId && "bg-muted",
            )}
          >
            <Link href={`/chat/${session.id}`} className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium">{session.name ?? "未命名会话"}</div>
              <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                <span className="truncate">{capabilityName(session.capabilityId)}</span>
                <span>·</span>
                <span className="shrink-0">{formatRelativeTime(session.updatedAt)}</span>
                {session.status === "running" && <span className="size-1.5 animate-pulse rounded-full bg-info" />}
              </div>
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100"
                  aria-label="会话操作"
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => startRename(session)}>
                  <Pencil />
                  重命名
                </DropdownMenuItem>
                {session.status !== "archived" && (
                  <DropdownMenuItem onSelect={() => archiveMutation.mutate(session.id)}>
                    <Archive />
                    归档
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() => setDeleteTarget(session)}
                >
                  <Trash2 />
                  删除
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ))}

        {!sessionsQuery.isLoading && filtered.length === 0 && (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">没有匹配的会话。</p>
        )}
      </div>

      <Dialog open={newChatOpen} onOpenChange={setNewChatOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>选择能力开始新对话</DialogTitle>
            <DialogDescription>
              成员会话必须基于一个已发布能力；没有合适的能力请联系管理员。
            </DialogDescription>
          </DialogHeader>
          <div className="grid max-h-[60vh] gap-2 overflow-y-auto">
            {(capabilitiesQuery.data ?? []).map((capability) => (
              <button
                key={capability.id}
                type="button"
                disabled={createMutation.isPending}
                className="flex items-start gap-3 rounded-md border border-border p-3 text-left transition-colors hover:bg-muted disabled:opacity-60"
                onClick={() => {
                  setNewChatOpen(false);
                  createMutation.mutate(capability.id);
                }}
              >
                <span className="text-xl">{capability.icon ?? "🧰"}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{capability.name}</span>
                  <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">
                    {capability.description ?? "暂无描述"}
                  </span>
                </span>
              </button>
            ))}
            {capabilitiesQuery.data?.length === 0 && (
              <p className="py-4 text-center text-xs text-muted-foreground">暂无已发布能力，请联系管理员。</p>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(renameTarget)} onOpenChange={(open) => !open && setRenameTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>重命名会话</DialogTitle>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(event) => setRenameValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && renameTarget && renameValue.trim()) {
                event.preventDefault();
                renameMutation.mutate({ id: renameTarget.id, name: renameValue.trim() });
              }
            }}
            autoFocus
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameTarget(null)}>
              取消
            </Button>
            <Button
              disabled={renameMutation.isPending || !renameValue.trim()}
              onClick={() => {
                if (renameTarget) renameMutation.mutate({ id: renameTarget.id, name: renameValue.trim() });
              }}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>删除会话？</DialogTitle>
            <DialogDescription>
              将永久删除「{deleteTarget?.name ?? "未命名会话"}」及其对话记录，无法恢复。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
              }}
            >
              永久删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
}
