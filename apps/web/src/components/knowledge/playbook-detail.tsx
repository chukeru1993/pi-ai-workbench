"use client";

import type { ReactNode } from "react";
import { ExternalLink, FileText, ThumbsDown, ThumbsUp } from "lucide-react";
import type { KnowledgeEvidenceUpload, PlaybookInfo } from "@workbench/shared";
import { apiClient } from "../../lib/api.ts";
import { formatRelativeTime } from "../../lib/format.ts";
import { Button } from "../ui/button.tsx";
import { Markdown } from "../chat/markdown.tsx";
import { PlaybookStatusBadge } from "./status-badge.tsx";

const TYPE_LABEL: Record<PlaybookInfo["type"], string> = {
  troubleshooting: "故障排查",
  config: "配置说明",
  sop: "操作手册",
  manual: "手册",
};

/**
 * Evidence URL. Prefers the entry's own copy under `data/knowledge/` (which survives
 * the session being deleted) and falls back to the upload route for entries distilled
 * before attachments were copied into the knowledge directory.
 */
export function evidenceUrl(playbook: PlaybookInfo, upload: KnowledgeEvidenceUpload): string {
  return upload.file
    ? `/api/knowledge/${playbook.id}/images/${encodeURIComponent(upload.file)}`
    : apiClient.uploadContentUrl(upload.id);
}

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
  const isImport = playbook.origin === "dingtalk";
  return (
    <article className="grid min-w-0 gap-4">
      <header className="grid min-w-0 gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 [overflow-wrap:anywhere] text-base font-semibold">{playbook.title}</h2>
          <PlaybookStatusBadge status={playbook.status} />
          <span className="text-xs text-muted-foreground">v{playbook.version}</span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="rounded-sm bg-muted px-1.5 py-0.5 text-foreground">{TYPE_LABEL[playbook.type]}</span>
          <span
            className={
              isImport
                ? "rounded-sm bg-warning/10 px-1.5 py-0.5 text-warning"
                : "rounded-sm bg-success/10 px-1.5 py-0.5 text-success"
            }
          >
            {isImport ? "历史导入" : "会话沉淀"}
          </span>
          <span>{[playbook.product ?? "未分类", playbook.category ?? "未分类"].join(" / ")}</span>
          <span>· 更新于 {formatRelativeTime(playbook.updatedAt)}</span>
        </div>
        {isImport && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="[overflow-wrap:anywhere]">来源：{playbook.sourceTitle ?? "（未记录）"}</span>
            {playbook.sourceUrl && (
              <a
                href={playbook.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-info hover:underline"
              >
                查看原文
                <ExternalLink className="size-3" />
              </a>
            )}
            <span>· 历史文档，请核对是否仍适用</span>
          </div>
        )}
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
                      href={evidenceUrl(playbook, upload)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <img
                        src={evidenceUrl(playbook, upload)}
                        alt={upload.filename}
                        className="max-h-36 rounded-md border border-border object-cover"
                      />
                    </a>
                  ) : (
                    <a
                      key={upload.id}
                      href={evidenceUrl(playbook, upload)}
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

      {isImport && playbook.bodyMd ? (
        <Section title={`文档原文${playbook.images.length ? `（配图 ${playbook.images.length} 张）` : ""}`}>
          <Markdown
            content={playbook.bodyMd}
            resolveImageSrc={(src) => {
              const match = /^img\/(.+)$/.exec(src);
              return match ? apiClient.knowledgeImageUrl(playbook.id, match[1]) : undefined;
            }}
          />
        </Section>
      ) : (
        <>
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
        </>
      )}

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
