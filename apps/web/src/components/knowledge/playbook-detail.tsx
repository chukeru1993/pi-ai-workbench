"use client";

import type { ReactNode } from "react";
import { FileText, ThumbsDown, ThumbsUp } from "lucide-react";
import type { PlaybookInfo } from "@workbench/shared";
import { apiClient } from "../../lib/api.ts";
import { formatRelativeTime } from "../../lib/format.ts";
import { Button } from "../ui/button.tsx";
import { PlaybookStatusBadge } from "./status-badge.tsx";

interface FeedbackState {
  busy: boolean;
  message: string | null;
  onFeedback: (helpful: boolean) => void;
}

interface Props {
  playbook: PlaybookInfo;
  feedback?: FeedbackState;
  /** Member knowledge view: also show the submitted problem text and evidence. */
  showEvidence?: boolean;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <div className="min-w-0 [overflow-wrap:anywhere] text-sm leading-relaxed">{children}</div>
    </section>
  );
}

export function PlaybookDetail({ playbook, feedback, showEvidence = false }: Props) {
  const evidence = playbook.evidence;
  return (
    <article className="grid min-w-0 gap-4">
      <header className="grid min-w-0 gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 [overflow-wrap:anywhere] text-base font-semibold">{playbook.title}</h2>
          <PlaybookStatusBadge status={playbook.status} />
          <span className="text-xs text-muted-foreground">v{playbook.version}</span>
        </div>
        <div className="text-xs text-muted-foreground">
          {[playbook.product ?? "未分类", playbook.category ?? "未分类"].join(" / ")} · 更新于{" "}
          {formatRelativeTime(playbook.updatedAt)}
        </div>
      </header>

      {playbook.reviewNote && (
        <div className="rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-warning">
          审核意见：{playbook.reviewNote}
        </div>
      )}

      {showEvidence && evidence && (
        <>
          {evidence.problemText && (
            <Section title="问题原文">
              <p className="whitespace-pre-wrap rounded-md bg-muted/60 px-3 py-2">{evidence.problemText}</p>
            </Section>
          )}
          {evidence.uploads.length > 0 && (
            <Section title={`证据附件（${evidence.uploads.length}）`}>
              <div className="flex flex-wrap gap-2">
                {evidence.uploads.map((upload) =>
                  upload.kind === "image" ? (
                    <a
                      key={upload.id}
                      href={apiClient.uploadContentUrl(upload.id)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <img
                        src={apiClient.uploadContentUrl(upload.id)}
                        alt={upload.filename}
                        className="max-h-36 rounded-md border border-border object-cover"
                      />
                    </a>
                  ) : (
                    <a
                      key={upload.id}
                      href={apiClient.uploadContentUrl(upload.id)}
                      download
                      className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs transition-colors hover:bg-muted"
                    >
                      <FileText className="size-3.5 text-muted-foreground" />
                      <span className="max-w-48 truncate">{upload.filename}</span>
                    </a>
                  ),
                )}
              </div>
            </Section>
          )}
          {evidence.keyMessages && evidence.keyMessages.length > 0 && (
            <details className="rounded-md border border-border px-3 py-2 text-xs">
              <summary className="cursor-pointer text-muted-foreground">
                关键对话摘要（{evidence.keyMessages.length}）
              </summary>
              <div className="mt-2 grid gap-1.5">
                {evidence.keyMessages.map((message, index) => (
                  <div key={index} className="[overflow-wrap:anywhere]">
                    <span className="text-muted-foreground">{message.role}：</span>
                    {message.excerpt}
                  </div>
                ))}
              </div>
            </details>
          )}
        </>
      )}

      {playbook.symptom && <Section title="问题现象"><p className="whitespace-pre-wrap">{playbook.symptom}</p></Section>}
      {playbook.scope && <Section title="适用范围"><p>{playbook.scope}</p></Section>}
      {playbook.rootCause && <Section title="根因分析"><p className="whitespace-pre-wrap">{playbook.rootCause}</p></Section>}

      {playbook.steps.length > 0 && (
        <Section title="排查步骤">
          <ol className="grid gap-1">
            {playbook.steps.map((step, index) => (
              <li key={index} className="flex gap-2">
                <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium">
                  {index + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </Section>
      )}

      {playbook.solution && <Section title="解决方案"><p className="whitespace-pre-wrap">{playbook.solution}</p></Section>}

      {playbook.commands && (
        <Section title="相关 SQL/命令">
          <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs whitespace-pre-wrap">
            {playbook.commands}
          </pre>
        </Section>
      )}

      {playbook.notes && <Section title="注意事项"><p className="whitespace-pre-wrap">{playbook.notes}</p></Section>}

      {playbook.status === "published" && feedback && (
        <section className="grid gap-2 border-t border-border pt-4">
          <h3 className="text-sm font-medium">这条方案能解决你的问题吗？</h3>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={feedback.busy} onClick={() => feedback.onFeedback(true)}>
              <ThumbsUp />
              能解决
            </Button>
            <Button size="sm" variant="outline" disabled={feedback.busy} onClick={() => feedback.onFeedback(false)}>
              <ThumbsDown />
              不能解决
            </Button>
            <span className="text-xs text-muted-foreground">
              有帮助 {playbook.helpfulCount} · 没帮助 {playbook.notHelpfulCount}
            </span>
          </div>
          {feedback.message && <p className="text-xs text-success">{feedback.message}</p>}
        </section>
      )}
    </article>
  );
}
