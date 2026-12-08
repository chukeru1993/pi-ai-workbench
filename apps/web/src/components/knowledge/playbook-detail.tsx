"use client";

import { ExternalLink, ThumbsDown, ThumbsUp } from "lucide-react";
import type { KnowledgeEvidenceUpload, PlaybookInfo } from "@workbench/shared";
import { apiClient } from "../../lib/api.ts";
import { formatRelativeTime } from "../../lib/format.ts";
import { Button } from "../ui/button.tsx";
import { KnowledgeContent } from "./knowledge-content.tsx";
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
    ? apiClient.knowledgeImageUrl(playbook.id, upload.file)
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
  /** Admin review: keep the text-file preview button for non-image uploads. */
  onPreviewFile?: (upload: KnowledgeEvidenceUpload) => void;
}

export function PlaybookDetail({ playbook, feedback, showEvidence = false, onPreviewFile }: Props) {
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

      <KnowledgeContent playbook={playbook} showEvidence={showEvidence} onPreviewFile={onPreviewFile} />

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
