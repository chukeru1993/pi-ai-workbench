"use client";

import { useState } from "react";
import { Download, FileText } from "lucide-react";
import type { KnowledgeEvidenceUpload, PlaybookInfo } from "@workbench/shared";
import { apiClient } from "../../lib/api.ts";
import { Markdown } from "../chat/markdown.tsx";
import { ImageLightbox, type ImagePreview } from "../ui/image-lightbox.tsx";

export { evidenceUrl } from "./playbook-detail.tsx";

interface Props {
  playbook: PlaybookInfo;
  /** Member knowledge view: also render the submitted problem text and evidence. */
  showEvidence?: boolean;
  /** Admin review: keep the text-file preview button for non-image uploads. */
  onPreviewFile?: (upload: KnowledgeEvidenceUpload) => void;
}

/** Extract `##` headings from a markdown body for the TOC bar. */
export function extractToc(bodyMd: string): string[] {
  const headings: string[] = [];
  for (const line of bodyMd.split("\n")) {
    const match = /^##\s+(.+?)\s*$/.exec(line);
    if (match) headings.push(match[1]);
    if (headings.length >= 12) break;
  }
  return headings;
}

function jumpToHeading(text: string): void {
  for (const element of document.querySelectorAll<HTMLElement>("[data-md-heading]")) {
    if (element.dataset.mdHeading === text) {
      element.scrollIntoView({ block: "start", behavior: "smooth" });
      return;
    }
  }
}

/**
 * Shared knowledge document renderer — the member knowledge page and the admin
 * review page render the exact same body through this component. Handles the
 * imported-body path (markdown + TOC + lightboxed images) and the structured
 * distillation path, plus evidence attachments.
 */
export function KnowledgeContent({ playbook, showEvidence = false, onPreviewFile }: Props) {
  const [preview, setPreview] = useState<ImagePreview | null>(null);
  const isImport = playbook.origin === "dingtalk";
  const toc = isImport && playbook.bodyMd ? extractToc(playbook.bodyMd) : [];
  const evidence = playbook.evidence;

  return (
    <div className="grid min-w-0 gap-4">
      {toc.length >= 2 && (
        <nav className="flex flex-wrap items-center gap-1.5 border-b border-border pb-3">
          <span className="text-[11px] font-medium text-muted-foreground">目录：</span>
          {toc.map((heading) => (
            <button
              key={heading}
              type="button"
              onClick={() => jumpToHeading(heading)}
              className="rounded-md border border-border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {heading}
            </button>
          ))}
        </nav>
      )}

      {showEvidence && evidence?.problemText && (
        <section className="grid min-w-0 gap-1">
          <h3 className="text-xs font-medium text-muted-foreground">问题原文（提交时）</h3>
          <p className="whitespace-pre-wrap rounded-md bg-muted/60 px-3 py-2 text-sm [overflow-wrap:anywhere]">
            {evidence.problemText}
          </p>
        </section>
      )}

      {isImport && playbook.bodyMd ? (
        <section className="min-w-0">
          <h3 className="mb-2 text-xs font-medium text-muted-foreground">
            文档原文{playbook.images.length ? `（配图 ${playbook.images.length} 张，点击可放大）` : ""}
          </h3>
          <Markdown
            content={playbook.bodyMd}
            headingAnchor
            onImageClick={setPreview}
            resolveImageSrc={(src) => {
              const match = /^img\/(.+)$/.exec(src);
              return match ? apiClient.knowledgeImageUrl(playbook.id, match[1]) : undefined;
            }}
          />
        </section>
      ) : (
        <div className="grid min-w-0 gap-3 text-sm leading-relaxed">
          {playbook.scope && (
            <section className="grid gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">适用范围</h3>
              <p>{playbook.scope}</p>
            </section>
          )}
          {playbook.symptom && (
            <section className="grid gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">问题现象</h3>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{playbook.symptom}</p>
            </section>
          )}
          {playbook.rootCause && (
            <section className="grid gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">根因分析</h3>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{playbook.rootCause}</p>
            </section>
          )}
          {playbook.steps.length > 0 && (
            <section className="grid gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">排查步骤</h3>
              <ol className="grid gap-1.5">
                {playbook.steps.map((step, index) => (
                  <li key={index} className="flex gap-2">
                    <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium">
                      {index + 1}
                    </span>
                    <span className="[overflow-wrap:anywhere]">{step}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {playbook.solution && (
            <section className="grid gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">解决方案</h3>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{playbook.solution}</p>
            </section>
          )}
          {playbook.commands && (
            <section className="grid gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">相关 SQL / 命令</h3>
              <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 font-mono text-xs">
                {playbook.commands}
              </pre>
            </section>
          )}
          {playbook.notes && (
            <section className="grid gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">注意事项</h3>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{playbook.notes}</p>
            </section>
          )}
        </div>
      )}

      {showEvidence && evidence && evidence.uploads.length > 0 && (
        <section className="grid min-w-0 gap-1">
          <h3 className="text-xs font-medium text-muted-foreground">
            证据附件（{evidence.uploads.length}）
          </h3>
          <div className="flex flex-wrap gap-2">
            {evidence.uploads.map((upload) => {
              const url = evidenceUrlOf(playbook, upload);
              if (upload.kind === "image") {
                return (
                  <button
                    key={upload.id}
                    type="button"
                    onClick={() => setPreview({ src: url, alt: upload.filename })}
                    className="block cursor-zoom-in"
                    title="点击放大"
                  >
                    <img
                      src={url}
                      alt={upload.filename}
                      loading="lazy"
                      className="max-h-40 rounded-md border border-border object-contain"
                    />
                  </button>
                );
              }
              return (
                <span key={upload.id} className="flex items-center gap-1">
                  <a
                    href={url}
                    download
                    className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs transition-colors hover:bg-muted"
                  >
                    <FileText className="size-3.5 text-muted-foreground" />
                    <span className="max-w-48 truncate">{upload.filename}</span>
                    <Download className="size-3 text-muted-foreground" />
                  </a>
                  {onPreviewFile && (
                    <button
                      type="button"
                      onClick={() => onPreviewFile(upload)}
                      className="rounded-md border border-border px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted"
                    >
                      预览
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        </section>
      )}

      {showEvidence && evidence && evidence.keyMessages && evidence.keyMessages.length > 0 && (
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

      <ImageLightbox preview={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

function evidenceUrlOf(playbook: PlaybookInfo, upload: KnowledgeEvidenceUpload): string {
  return upload.file
    ? apiClient.knowledgeImageUrl(playbook.id, upload.file)
    : apiClient.uploadContentUrl(upload.id);
}
