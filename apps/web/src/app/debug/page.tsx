"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AppAgentEvent, AgentProfileInfo, SessionInfo, SessionMessage, TaskInfo } from "@workbench/shared";
import { RefreshCw, Terminal, X } from "lucide-react";
import { apiClient, subscribeEvents } from "../../lib/api.ts";
import { RequireAuth } from "../../lib/auth.tsx";
import { newId } from "../../lib/id.ts";
import { AppShell } from "../../components/layout/app-shell.tsx";
import { SessionList } from "../../components/SessionList.tsx";
import { ChatPanel } from "../../components/ChatPanel.tsx";
import { SessionInspector, type ToolCallView } from "../../components/SessionInspector.tsx";
import { Dashboard } from "../../components/Dashboard.tsx";
import { TasksTable } from "../../components/TasksTable.tsx";
import { SettingsPanel } from "../../components/SettingsPanel.tsx";
import { Alert, AlertDescription } from "../../components/ui/alert.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { Button } from "../../components/ui/button.tsx";

type Tab = "workspace" | "dashboard" | "tasks" | "settings";

const TABS: Array<{ key: Tab; label: string }> = [
  { key: "workspace", label: "工作台" },
  { key: "dashboard", label: "看板" },
  { key: "tasks", label: "任务" },
  { key: "settings", label: "设置" },
];

/** 维护者调试控制台：保留 Stage 1 的完整调试界面（会话/任务/设置）。 */
export default function DebugPage() {
  return (
    <RequireAuth adminOnly>
      <DebugConsole />
    </RequireAuth>
  );
}

function DebugConsole() {
  const [tab, setTab] = useState<Tab>("workspace");
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [tasks, setTasks] = useState<TaskInfo[]>([]);
  const [settings, setSettings] = useState<Record<string, unknown> | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<SessionMessage[]>([]);
  const [running, setRunning] = useState(false);
  const [toolCalls, setToolCalls] = useState<ToolCallView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const streamRef = useRef("");
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const lastRefreshRef = useRef(0);

  // De-duplicate refreshes: send() and terminal events can both ask for one.
  const refresh = useCallback(async () => {
    const now = Date.now();
    if (now - lastRefreshRef.current < 200) return;
    lastRefreshRef.current = now;
    try {
      const [nextSessions, nextTasks] = await Promise.all([apiClient.sessions(), apiClient.tasks()]);
      setSessions(nextSessions);
      setTasks(nextTasks);
    } catch (err) {
      setError(String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const loadSettings = useCallback(async () => {
    try {
      setSettings(await apiClient.settings());
    } catch (err) {
      setError(String(err));
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const selectSession = useCallback(
    async (sessionId: string) => {
      unsubscribeRef.current?.();
      if (!sessionId) {
        setActiveId(null);
        setMessages([]);
        setToolCalls([]);
        return;
      }
      setActiveId(sessionId);
      setToolCalls([]);
      setError(null);
      try {
        setMessages(await apiClient.history(sessionId));
      } catch (err) {
        setError(String(err));
      }
      unsubscribeRef.current = subscribeEvents(sessionId, (event: AppAgentEvent) => {
        switch (event.type) {
          case "agent_started":
            streamRef.current = "";
            setRunning(true);
            setMessages((current) => [
              ...current,
              { id: `stream-${event.runId}`, role: "assistant", content: "", timestamp: event.timestamp },
            ]);
            break;
          case "text_delta":
            streamRef.current += event.delta;
            setMessages((current) =>
              current.map((message, index) =>
                index === current.length - 1 && message.id.startsWith("stream-")
                  ? { ...message, content: streamRef.current }
                  : message,
              ),
            );
            break;
          case "tool_call_started":
            setToolCalls((current) => [
              ...current,
              { id: event.toolCallId, name: event.toolName, status: "running", detail: JSON.stringify(event.args) },
            ]);
            break;
          case "tool_call_completed":
            setToolCalls((current) =>
              current.map((tool) =>
                tool.id === event.toolCallId
                  ? { ...tool, status: "completed", detail: JSON.stringify(event.result) }
                  : tool,
              ),
            );
            break;
          case "tool_call_failed":
            setToolCalls((current) =>
              current.map((tool) =>
                tool.id === event.toolCallId ? { ...tool, status: "failed", detail: event.message } : tool,
              ),
            );
            break;
          case "agent_completed":
          case "execution_interrupted":
            setRunning(false);
            void refresh();
            break;
          case "agent_error":
            setRunning(false);
            setError(event.message);
            void refresh();
            break;
        }
      });
    },
    [refresh],
  );

  useEffect(() => () => unsubscribeRef.current?.(), []);

  const createSession = async (profileId?: string) => {
    try {
      const created = await apiClient.createSession(profileId);
      await refresh();
      await selectSession(created.id);
    } catch (err) {
      setError(String(err));
    }
  };

  const send = async (text: string) => {
    if (!activeId || running) return;
    setMessages((current) => [
      ...current,
      { id: newId(), role: "user", content: text, timestamp: new Date().toISOString() },
    ]);
    try {
      // Terminal state & list refresh are event-driven; no extra refresh here.
      await apiClient.send(activeId, text);
    } catch (err) {
      setError(String(err));
      setRunning(false);
      void refresh();
    }
  };

  const interrupt = async () => {
    if (!activeId) return;
    try {
      await apiClient.interrupt(activeId);
      setRunning(false);
      void refresh();
    } catch (err) {
      setError(String(err));
    }
  };

  const activeSession = sessions.find((session) => session.id === activeId);
  const profiles = (settings?.profiles ?? []) as AgentProfileInfo[];

  return (
    <AppShell fullHeight>
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border px-3">
          <Terminal className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium">调试控制台</span>
          <Badge variant="outline">维护者入口 · 仅管理员</Badge>
          <nav className="ml-auto flex items-center gap-1">
            {TABS.map((item) => (
              <Button
                key={item.key}
                size="sm"
                variant={tab === item.key ? "secondary" : "ghost"}
                onClick={() => setTab(item.key)}
              >
                {item.label}
              </Button>
            ))}
            <Button variant="ghost" size="icon" aria-label="刷新会话与任务" onClick={() => void refresh()}>
              <RefreshCw />
            </Button>
          </nav>
        </header>

        {error && (
          <div className="shrink-0 px-3 pt-2">
            <Alert variant="destructive" className="flex items-start gap-2">
              <AlertDescription className="flex-1">{error}</AlertDescription>
              <button
                type="button"
                aria-label="关闭错误提示"
                className="text-destructive/70 transition-colors hover:text-destructive"
                onClick={() => setError(null)}
              >
                <X className="size-3.5" />
              </button>
            </Alert>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-hidden">
          {tab === "workspace" && (
            <div className="grid h-full grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)_300px]">
              <SessionList
                sessions={sessions}
                activeId={activeId}
                profiles={profiles}
                onSelect={(id) => void selectSession(id)}
                onCreate={(profileId) => void createSession(profileId)}
                onChanged={() => void refresh()}
                onError={setError}
              />
              <ChatPanel
                messages={messages}
                running={running}
                hasSession={Boolean(activeId)}
                onSend={(text) => void send(text)}
                onInterrupt={() => void interrupt()}
              />
              <SessionInspector session={activeSession} toolCalls={toolCalls} className="hidden xl:flex" />
            </div>
          )}

          {tab === "dashboard" && (
            <div className="h-full overflow-y-auto p-4">
              <Dashboard sessions={sessions} tasks={tasks} settings={settings} />
            </div>
          )}

          {tab === "tasks" && (
            <div className="h-full overflow-y-auto p-4">
              <TasksTable tasks={tasks} />
            </div>
          )}

          {tab === "settings" && (
            <div className="h-full overflow-y-auto p-4">
              <div className="mx-auto w-full max-w-3xl">
                <SettingsPanel settings={settings} onChanged={() => void loadSettings()} />
              </div>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
