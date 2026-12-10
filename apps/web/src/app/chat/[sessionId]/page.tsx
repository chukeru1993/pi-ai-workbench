"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BookmarkPlus, Loader2, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import type { KnowledgeEvidence, KnowledgeEvidenceMessage, UploadInfo } from "@workbench/shared";
import { apiClient, type PlaybookInput } from "../../../lib/api.ts";
import { RequireAuth } from "../../../lib/auth.tsx";
import { queryKeys } from "../../../lib/query.ts";
import { useSessionEvents } from "../../../lib/hooks/use-session-events.ts";
import { collectToolCalls } from "../../../lib/tool-calls.ts";
import { AppShell } from "../../../components/layout/app-shell.tsx";
import { SessionSidebar } from "../../../components/chat/session-sidebar.tsx";
import { MessageList } from "../../../components/chat/message-list.tsx";
import { Composer } from "../../../components/chat/composer.tsx";
import { ToolTimeline } from "../../../components/chat/tool-timeline.tsx";
import { PlaybookForm } from "../../../components/PlaybookForm.tsx";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { Badge } from "../../../components/ui/badge.tsx";
import { Button } from "../../../components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { Textarea } from "../../../components/ui/textarea.tsx";

const DISTILL_TRIGGER =
  "请把本次排查沉淀为排查方案，按 playbook-distill skill 输出方案草稿。要求精简：steps 3-6 条、每条不超过 50 字；solution 不超过 3 句；notes 最多 3 条、每条不超过 30 字；不要复述历史草稿，不要写空话。";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function evidenceKind(mimeType: string): "image" | "text" | "other" {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("text/") || mimeType === "application/json" || mimeType === "application/sql") return "text";
  return "other";
}

function parsePlaybook(parsed: unknown): PlaybookInput | null {
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.title !== "string" || !record.title.trim()) return null;
  return {
    title: record.title,
    symptom: typeof record.symptom === "string" ? record.symptom : null,
    scope: typeof record.scope === "string" ? record.scope : null,
    rootCause: typeof record.rootCause === "string" ? record.rootCause : null,
    steps: Array.isArray(record.steps) ? record.steps.map(String) : [],
    solution: typeof record.solution === "string" ? record.solution : null,
    commands: typeof record.commands === "string" ? record.commands : null,
    notes: typeof record.notes === "string" ? record.notes : null,
  };
}

function extractPlaybook(text: string): PlaybookInput | null {
  // 模型偶尔不按 skill 约定使用 ```playbook 围栏（会退化成 ```json 或无语言块），
  // 因此对任意围栏都尝试 JSON 解析；优先 playbook 块，且从后往前找最新草稿。
  const blocks = [...text.matchAll(/```([^\n`]*)\s*([\s\S]*?)```/g)].map((match) => ({
    lang: match[1].trim().toLowerCase(),
    body: match[2],
  }));
  const ordered = [
    ...blocks.filter(({ lang }) => lang === "playbook").reverse(),
    ...blocks.filter(({ lang }) => lang !== "playbook").reverse(),
  ];
  for (const { body } of ordered) {
    try {
      const playbook = parsePlaybook(JSON.parse(body));
      if (playbook) return playbook;
    } catch {
      // 非 JSON 围栏（如 SQL）直接跳过
    }
  }
  return null;
}

export default function ChatPage() {
  return (
    <RequireAuth>
      <ChatRoom />
    </RequireAuth>
  );
}

function ChatRoom() {
  const params = useParams<{ sessionId: string }>();
  const sessionId = params.sessionId;
  const queryClient = useQueryClient();

  const [pending, setPending] = useState<UploadInfo[]>([]);
  const [uploading, setUploading] = useState(false);
  const [injection, setInjection] = useState<{ text: string; at: number } | null>(null);

  const [draft, setDraft] = useState<PlaybookInput | null>(null);
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [evidenceUploads, setEvidenceUploads] = useState<UploadInfo[]>([]);
  const [selectedUploadIds, setSelectedUploadIds] = useState<string[]>([]);
  const [problemText, setProblemText] = useState("");
  const [keyMessages, setKeyMessages] = useState<KnowledgeEvidenceMessage[]>([]);
  const distillRef = useRef(false);

  const sessionQuery = useQuery({
    queryKey: queryKeys.session(sessionId),
    queryFn: () => apiClient.session(sessionId),
    retry: false,
  });
  const historyQuery = useQuery({
    queryKey: queryKeys.history(sessionId),
    queryFn: () => apiClient.history(sessionId),
  });
  const capabilitiesQuery = useQuery({ queryKey: queryKeys.capabilities, queryFn: () => apiClient.capabilities() });
  const uploadsQuery = useQuery({
    queryKey: queryKeys.uploads(sessionId),
    queryFn: () => apiClient.uploads(sessionId),
  });
  const thinkingLevelQuery = useQuery({
    queryKey: queryKeys.thinkingLevel(sessionId),
    queryFn: () => apiClient.thinkingLevel(sessionId),
  });
  const thinkingMutation = useMutation({
    mutationFn: (level: string) => apiClient.setThinkingLevel(sessionId, level),
    onSuccess: (result) => {
      queryClient.setQueryData(queryKeys.thinkingLevel(sessionId), result);
      toast.success(`思考强度已设为「${result.level}」，对下一条消息生效`);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
  });

  const onTerminal = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.history(sessionId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.session(sessionId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
  }, [queryClient, sessionId]);

  const onReconnect = useCallback(() => {
    toast.warning("连接已断开，正在自动重连…");
    void queryClient.invalidateQueries({ queryKey: queryKeys.history(sessionId) });
  }, [queryClient, sessionId]);

  const { messages, toolCalls, running, error, appendUserMessage, reportError, dismissError } = useSessionEvents(
    sessionId,
    historyQuery.data,
    { onTerminal, onReconnect },
  );

  const session = sessionQuery.data;
  const capability = capabilitiesQuery.data?.find((item) => item.id === session?.capabilityId) ?? null;
  const capabilityGone = Boolean(session?.capabilityId && capabilitiesQuery.data && !capability);
  const timelineCalls = useMemo(() => collectToolCalls(messages, toolCalls), [messages, toolCalls]);

  const openDraft = useCallback(
    async (playbook: PlaybookInput) => {
      setDraft(playbook);
      setSubmitted(null);
      try {
        const uploads = uploadsQuery.data ?? (await apiClient.uploads(sessionId));
        setEvidenceUploads(uploads);
        setSelectedUploadIds(uploads.map((upload) => upload.id));
        const history = historyQuery.data ?? (await apiClient.history(sessionId));
        const userMessages = history
          .filter((message) => message.role === "user" && message.content.trim() !== DISTILL_TRIGGER)
          .slice(0, 3);
        setProblemText(userMessages.map((message) => message.content).join("\n\n").slice(0, 2000));
        setKeyMessages(userMessages.map((message) => ({ role: "user" as const, excerpt: message.content.slice(0, 300) })));
      } catch (err) {
        reportError(errorText(err));
      }
    },
    [sessionId, uploadsQuery.data, historyQuery.data, reportError],
  );

  useEffect(() => {
    if (!distillRef.current || running) return;
    if (error) {
      // 仅当本次沉淀请求自身失败时才放弃；点击时会先清掉旧错误，
      // 避免上一次的解析错误把本次请求静默取消。
      distillRef.current = false;
      return;
    }
    // 锚定本次发送的触发消息，而不是比较时间戳（客户端与服务器时钟可能有偏差）。
    let triggerIndex = -1;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.role === "user" && message.content === DISTILL_TRIGGER) {
        triggerIndex = index;
        break;
      }
    }
    if (triggerIndex < 0) return;
    const replies = messages.slice(triggerIndex + 1).filter((message) => message.role === "assistant");
    if (replies.length === 0) return;
    distillRef.current = false;
    // 从最后一条回复往前找，避免模型把草稿和结尾说明拆成多条消息。
    let playbook: PlaybookInput | null = null;
    for (let index = replies.length - 1; index >= 0; index -= 1) {
      playbook = extractPlaybook(replies[index].content);
      if (playbook) break;
    }
    if (playbook) void openDraft(playbook);
    else reportError("未解析到方案草稿，请确认当前能力已挂载 playbook-distill Skill。");
  }, [running, messages, error, openDraft, reportError]);

  const sendMutation = useMutation({
    mutationFn: (payload: { text: string; uploadIds: string[] }) =>
      apiClient.send(sessionId, payload.text, payload.uploadIds.length > 0 ? payload.uploadIds : undefined),
    onSuccess: () => {
      setPending([]);
      // 首条消息后服务端可能自动命名会话，立即刷新侧栏与页头。
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
      void queryClient.invalidateQueries({ queryKey: queryKeys.session(sessionId) });
    },
    onError: (err) => reportError(errorText(err)),
  });

  const steerMutation = useMutation({
    mutationFn: (text: string) => apiClient.steer(sessionId, text),
    onSuccess: (result) =>
      toast.success(result.disposition === "queued" ? "插话已排队，将在当前步骤后生效" : "插话已送达 Agent"),
    onError: (err) => toast.error(errorText(err)),
  });

  const interruptMutation = useMutation({
    mutationFn: () => apiClient.interrupt(sessionId),
    onSuccess: () => toast.success("已请求停止"),
    onError: (err) => toast.error(errorText(err)),
  });

  const createPlaybookMutation = useMutation({
    mutationFn: (values: PlaybookInput) => {
      if (!problemText.trim()) throw new Error("请补充问题原文，审核端需要用它判断问题现象。");
      const selected = evidenceUploads.filter((upload) => selectedUploadIds.includes(upload.id));
      const evidence: KnowledgeEvidence = {
        problemText: problemText.trim(),
        capabilityId: session?.capabilityId ?? null,
        uploads: selected.map((upload) => ({
          id: upload.id,
          filename: upload.filename,
          mimeType: upload.mimeType,
          kind: evidenceKind(upload.mimeType),
        })),
        keyMessages,
      };
      return apiClient.playbooks.create(sessionId, values, evidence);
    },
    onSuccess: (created) => {
      setSubmitted(created.title);
      setDraft(null);
      setEvidenceUploads([]);
      setSelectedUploadIds([]);
      setProblemText("");
      setKeyMessages([]);
      void queryClient.invalidateQueries({ queryKey: queryKeys.myPlaybooks });
      toast.success("方案已提交审核");
    },
    onError: (err) => toast.error(errorText(err)),
  });

  const handleSend = (text: string) => {
    if (text !== DISTILL_TRIGGER) distillRef.current = false;
    const images = pending
      .filter((upload) => upload.mimeType.startsWith("image/"))
      .map((upload) => ({ mimeType: upload.mimeType, src: apiClient.uploadContentUrl(upload.id) }));
    appendUserMessage(text, images);
    sendMutation.mutate({ text, uploadIds: pending.map((upload) => upload.id) });
  };

  const startDistill = () => {
    // 清掉上一次遗留的错误提示，否则 effect 会误以为是本次请求失败而直接取消。
    dismissError();
    distillRef.current = true;
    handleSend(DISTILL_TRIGGER);
  };

  const onUploadFiles = async (files: File[]) => {
    setUploading(true);
    try {
      for (const file of files) {
        try {
          const info = await apiClient.upload(sessionId, file);
          setPending((current) => [...current, info]);
          void queryClient.invalidateQueries({ queryKey: queryKeys.uploads(sessionId) });
        } catch (err) {
          toast.error(`${file.name}：${errorText(err)}`);
        }
      }
    } finally {
      setUploading(false);
    }
  };

  const toggleUpload = (id: string) => {
    setSelectedUploadIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  const title = capability
    ? `${capability.icon ?? ""} ${capability.name}`.trim()
    : session?.name ?? "会话";
  const subtitle = capability?.description ?? (session?.capabilityId ? "能力已下架" : "通用会话");

  if (sessionQuery.isError) {
    return (
      <AppShell fullHeight>
        <div className="flex flex-1 items-center justify-center p-6">
          <Alert variant="destructive" className="max-w-md">
            <AlertDescription>会话不存在或无权访问。</AlertDescription>
          </Alert>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell fullHeight>
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[250px_minmax(0,1fr)] xl:grid-cols-[250px_minmax(0,1fr)_280px]">
        <SessionSidebar activeId={sessionId} className="hidden lg:flex" />

        <div className="flex min-h-0 min-w-0 flex-col">
          <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3">
            <Button asChild variant="ghost" size="icon" aria-label="返回能力中心">
              <Link href="/">
                <ArrowLeft />
              </Link>
            </Button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-medium">{title}</span>
                {session?.currentModel && (
                  <Badge variant="secondary" className="hidden md:inline-flex">
                    {session.currentModel}
                  </Badge>
                )}
                {running && (
                  <Badge variant="info" className="hidden sm:inline-flex">
                    <Loader2 className="animate-spin" />
                    执行中
                  </Badge>
                )}
              </div>
              <div className="truncate text-[11px] text-muted-foreground">{subtitle}</div>
            </div>
            {messages.length > 0 && !running && (
              <Button variant="outline" size="sm" className="shrink-0" onClick={startDistill}>
                <BookmarkPlus />
                沉淀方案
              </Button>
            )}
          </header>

          {capabilityGone && (
            <div className="shrink-0 px-3 pt-2">
              <Alert variant="warning" className="mx-auto max-w-3xl">
                <AlertDescription>该能力已下架，会话仍可继续查看与对话。</AlertDescription>
              </Alert>
            </div>
          )}

          {error && (
            <div className="shrink-0 px-3 pt-2">
              <Alert variant="destructive" className="mx-auto flex max-w-3xl items-start gap-2">
                <AlertDescription className="flex-1">{error}</AlertDescription>
                <button
                  type="button"
                  aria-label="关闭错误提示"
                  className="text-destructive/70 transition-colors hover:text-destructive"
                  onClick={dismissError}
                >
                  <X className="size-3.5" />
                </button>
              </Alert>
            </div>
          )}

          {submitted && (
            <div className="shrink-0 px-3 pt-2">
              <Alert variant="success" className="mx-auto max-w-3xl">
                <AlertDescription>
                  方案已提交审核（{submitted}），可在{" "}
                  <Link href="/knowledge" className="underline underline-offset-2">
                    知识库 → 我的提交
                  </Link>{" "}
                  查看状态。
                </AlertDescription>
              </Alert>
            </div>
          )}

          <MessageList
            messages={messages}
            liveToolCalls={toolCalls}
            running={running}
            emptyState={
              historyQuery.isLoading ? undefined : (
                <div className="rounded-lg border border-dashed border-border bg-card/50 px-6 py-8 text-center">
                  <Sparkles className="mx-auto size-5 text-muted-foreground" />
                  <p className="mx-auto mt-3 max-w-lg whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                    {capability?.intro ??
                      "描述你遇到的问题。可以上传报错截图或日志文件，Agent 会结合知识库给出排查建议。"}
                  </p>
                  {capability && capability.examples.length > 0 && (
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      {capability.examples.map((example) => (
                        <Button
                          key={example}
                          variant="outline"
                          size="sm"
                          onClick={() => setInjection({ text: example, at: Date.now() })}
                        >
                          {example}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              )
            }
          />

          <Composer
            running={running}
            disabled={!session}
            uploading={uploading}
            pending={pending}
            placeholder={capability ? `向「${capability.name}」描述你的问题…` : "描述你的问题…"}
            draftInjection={injection}
            onUploadFiles={(files) => void onUploadFiles(files)}
            onRemoveUpload={(id) => setPending((current) => current.filter((item) => item.id !== id))}
            onSend={handleSend}
            onSteer={(text) => steerMutation.mutate(text)}
            onStop={() => interruptMutation.mutate()}
            thinkingLevel={thinkingLevelQuery.data ?? null}
            onThinkingLevelChange={(level) => thinkingMutation.mutate(level)}
          />
        </div>

        <ToolTimeline calls={timelineCalls} running={running} className="hidden xl:flex" />
      </div>

      <Dialog open={Boolean(draft)} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>确认方案草稿并提交审核</DialogTitle>
            <DialogDescription>
              审核端只会看到问题原文、证据附件和 AI 方案，不会看到完整聊天记录。提交后状态为「待审核」。
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-1.5">
            <Label htmlFor="distill-problem">问题原文（审核端可见）</Label>
            <Textarea
              id="distill-problem"
              className="field-sizing-content min-h-16"
              value={problemText}
              onChange={(event) => setProblemText(event.target.value)}
              placeholder="补充问题现象、关键报错文本等"
            />
          </div>

          {evidenceUploads.length > 0 && (
            <div className="grid gap-1.5">
              <Label>证据附件（默认全选）</Label>
              <div className="flex flex-wrap gap-2">
                {evidenceUploads.map((upload) => (
                  <label
                    key={upload.id}
                    className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-2 py-1.5 text-xs"
                  >
                    <input
                      type="checkbox"
                      className="size-3.5 accent-primary"
                      checked={selectedUploadIds.includes(upload.id)}
                      onChange={() => toggleUpload(upload.id)}
                    />
                    {upload.mimeType.startsWith("image/") ? (
                      <img
                        src={apiClient.uploadContentUrl(upload.id)}
                        alt={upload.filename}
                        className="size-7 rounded object-cover"
                      />
                    ) : (
                      <span className="text-muted-foreground">文件</span>
                    )}
                    <span className="max-w-52 truncate">{upload.filename}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {draft && (
            <PlaybookForm
              initial={draft}
              busy={createPlaybookMutation.isPending}
              onSubmit={(values) => createPlaybookMutation.mutate(values)}
              onCancel={() => setDraft(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
