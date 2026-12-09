"use client";

import { useMemo, useState } from "react";
import { Archive, Loader2, Pencil, Plus, Search, Trash2 } from "lucide-react";
import type { AgentProfileInfo, SessionInfo } from "@workbench/shared";
import { apiClient } from "../lib/api.ts";
import { cn } from "../lib/utils.ts";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { useConfirm } from "./ui/confirm-dialog.tsx";
import { Input } from "./ui/input.tsx";
import { Combobox } from "./ui/combobox.tsx";

interface Props {
  sessions: SessionInfo[];
  activeId: string | null;
  profiles: AgentProfileInfo[];
  onSelect: (id: string) => void;
  onCreate: (profileId?: string) => void;
  onChanged: () => void;
  onError: (message: string) => void;
}

type StatusFilter = "all" | "active" | "archived";

const STATUS_STYLE: Record<
  string,
  { label: string; variant: "secondary" | "info" | "success" | "destructive" | "warning" }
> = {
  idle: { label: "空闲", variant: "secondary" },
  running: { label: "运行中", variant: "info" },
  completed: { label: "完成", variant: "success" },
  failed: { label: "失败", variant: "destructive" },
  interrupted: { label: "中断", variant: "warning" },
  archived: { label: "已归档", variant: "secondary" },
};

export function SessionList({
  sessions,
  activeId,
  profiles,
  onSelect,
  onCreate,
  onChanged,
  onError,
}: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();

  const selectedProfile = profiles.find((profile) => profile.id === "default") ?? profiles[0];

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sessions.filter((session) => {
      if (filter === "active" && session.status === "archived") return false;
      if (filter === "archived" && session.status !== "archived") return false;
      if (!q) return true;
      return (
        (session.name ?? "").toLowerCase().includes(q) ||
        session.id.toLowerCase().includes(q) ||
        (session.currentModel ?? "").toLowerCase().includes(q)
      );
    });
  }, [sessions, query, filter]);

  const startRename = (session: SessionInfo) => {
    setRenaming(session.id);
    setRenameValue(session.name ?? "");
  };

  const commitRename = async (sessionId: string) => {
    setBusy(true);
    try {
      await apiClient.renameSession(sessionId, renameValue);
      setRenaming(null);
      onChanged();
    } catch (error) {
      onError(String(error));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (session: SessionInfo) => {
    const ok = await confirm({
      title: "永久删除会话？",
      description: `将删除「${session.name ?? session.id.slice(0, 8)}」的对话记录与任务记录，无法恢复。`,
      confirmLabel: "永久删除",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await apiClient.deleteSession(session.id, true);
      if (activeId === session.id) onSelect("");
      onChanged();
    } catch (error) {
      onError(String(error));
    } finally {
      setBusy(false);
    }
  };

  const archive = async (session: SessionInfo) => {
    setBusy(true);
    try {
      await apiClient.deleteSession(session.id, false);
      onChanged();
    } catch (error) {
      onError(String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="flex h-full min-h-0 flex-col border-r border-border bg-card/40">
      <div className="border-b border-border p-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium">会话</span>
          <Badge variant="secondary">{visible.length}</Badge>
          <Button
            size="sm"
            className="ml-auto h-7 px-2"
            disabled={busy}
            onClick={() => onCreate(selectedProfile?.id)}
          >
            {busy ? <Loader2 className="animate-spin" /> : <Plus />}
            新建
          </Button>
        </div>
        {selectedProfile && (
          <p className="mt-1.5 truncate text-[11px] text-muted-foreground">
            新会话：{selectedProfile.name}
            {selectedProfile.skills.length > 0 && ` · ${selectedProfile.skills.join(", ")}`}
          </p>
        )}
        <div className="relative mt-2">
          <Search className="absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-8 pl-7 text-xs"
            placeholder="搜索会话…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <Combobox
          className="mt-1.5 h-8 text-xs"
          value={filter}
          onChange={(value) => setFilter(value as StatusFilter)}
          options={[
            { value: "all", label: "全部状态" },
            { value: "active", label: "活跃" },
            { value: "archived", label: "已归档" },
          ]}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {visible.length === 0 && (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">没有匹配的会话。</p>
        )}
        {visible.map((session) => {
          const status = STATUS_STYLE[session.status] ?? STATUS_STYLE.idle;
          const isActive = session.id === activeId;
          return (
            <div
              key={session.id}
              className={cn(
                "group rounded-md px-2 py-2 transition-colors",
                renaming === session.id ? "" : "cursor-pointer hover:bg-muted",
                isActive && "bg-muted",
              )}
              onClick={() => {
                if (renaming !== session.id) onSelect(session.id);
              }}
            >
              {renaming === session.id ? (
                <div className="grid gap-1.5">
                  <Input
                    className="h-7 text-xs"
                    autoFocus
                    value={renameValue}
                    onChange={(event) => setRenameValue(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void commitRename(session.id);
                      if (event.key === "Escape") setRenaming(null);
                    }}
                  />
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      disabled={busy}
                      onClick={(event) => {
                        event.stopPropagation();
                        void commitRename(session.id);
                      }}
                    >
                      保存
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-[11px]"
                      onClick={(event) => {
                        event.stopPropagation();
                        setRenaming(null);
                      }}
                    >
                      取消
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                      {session.name ?? session.id.slice(0, 8)}
                    </span>
                    <Badge variant={status.variant}>{status.label}</Badge>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                    {session.currentModel ?? "default model"}
                    {session.agentProfileId ? ` · ${session.agentProfileId}` : ""}
                  </div>
                  <div className="mt-0.5 text-[10px] text-muted-foreground">
                    {new Date(session.updatedAt).toLocaleString("zh-CN", { hour12: false })}
                  </div>
                  <div className="mt-1.5 flex gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6 text-muted-foreground"
                      aria-label="重命名"
                      onClick={(event) => {
                        event.stopPropagation();
                        startRename(session);
                      }}
                    >
                      <Pencil />
                    </Button>
                    {session.status !== "archived" && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-6 text-muted-foreground"
                        aria-label="归档"
                        onClick={(event) => {
                          event.stopPropagation();
                          void archive(session);
                        }}
                      >
                        <Archive />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6 text-destructive hover:text-destructive"
                      aria-label="删除"
                      onClick={(event) => {
                        event.stopPropagation();
                        void remove(session);
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {dialog}
    </aside>
  );
}
