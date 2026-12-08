"use client";

import { CheckCircle2, Paperclip } from "lucide-react";
import type { ReactNode } from "react";
import type { PlaybookOrigin, PlaybookType } from "@workbench/shared";
import { formatRelativeTime } from "../../lib/format.ts";
import { cn } from "../../lib/utils.ts";
import { TYPE_LABEL_SHORT } from "./labels.ts";

interface Props {
  title: string;
  type: PlaybookType;
  origin: PlaybookOrigin;
  metadataVerified?: boolean;
  product: string | null;
  category: string | null;
  updatedAt: string;
  /** Search snippet; highlight markers 【…】 are rendered as emphasis. */
  snippet?: string;
  /** Extra hints such as "命中：正文". */
  hitHint?: string;
  imageCount?: number;
  /** Right-aligned badge (status in admin views). */
  trailing?: ReactNode;
  active?: boolean;
  onSelect: () => void;
}

/**
 * One row in a knowledge list. Deliberately capped at three lines of information:
 * title, classification, and an optional snippet. Everything else (status, source,
 * verification) is a compact chip so a few hundred rows stay scannable.
 */
export function KnowledgeListItem({
  title,
  type,
  origin,
  metadataVerified,
  product,
  category,
  updatedAt,
  snippet,
  hitHint,
  imageCount,
  trailing,
  active,
  onSelect,
}: Props) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "block w-full min-w-0 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-muted/70",
        active && "bg-info/10 ring-1 ring-inset ring-info/40",
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <span className="line-clamp-2 min-w-0 flex-1 text-[13px] font-medium leading-snug [overflow-wrap:anywhere]">
          {title}
        </span>
        {trailing && <span className="shrink-0">{trailing}</span>}
      </div>

      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted-foreground">
        <span className="rounded-sm bg-muted px-1 py-px text-foreground/80">{TYPE_LABEL_SHORT[type]}</span>
        {origin === "dingtalk" && (
          <span className="rounded-sm bg-warning/10 px-1 py-px text-warning">历史导入</span>
        )}
        {metadataVerified && (
          <span className="inline-flex items-center gap-0.5 text-success">
            <CheckCircle2 className="size-3" />
            已校对
          </span>
        )}
        <span className="truncate">{product ?? "未分类"}</span>
        <span>·</span>
        <span className="truncate">{category ?? "未分类"}</span>
        {typeof imageCount === "number" && imageCount > 0 && (
          <span className="inline-flex items-center gap-0.5">
            <Paperclip className="size-3" />
            {imageCount}
          </span>
        )}
        <span className="ml-auto shrink-0">{formatRelativeTime(updatedAt)}</span>
      </div>

      {snippet && (
        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
          <Highlighted text={snippet} />
        </p>
      )}
      {hitHint && <p className="mt-0.5 text-[11px] text-warning/90">{hitHint}</p>}
    </button>
  );
}

/** FTS snippets wrap matches in 【】; render them as emphasis instead of raw marks. */
function Highlighted({ text }: { text: string }) {
  const parts = text.split(/(【[^】]*】)/g).filter(Boolean);
  return (
    <>
      {parts.map((part, index) =>
        part.startsWith("【") && part.endsWith("】") ? (
          <mark key={index} className="rounded-sm bg-warning/15 px-0.5 text-foreground">
            {part.slice(1, -1)}
          </mark>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}
