"use client";

import MDEditor from "@uiw/react-md-editor";
import remarkFrontmatter from "remark-frontmatter";
import "@uiw/react-md-editor/markdown-editor.css";
import "@uiw/react-markdown-preview/markdown.css";
import { cn } from "../../lib/utils.ts";

interface Props {
  value: string;
  onChange: (value: string) => void;
  height?: number;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

/** 统一的 Markdown 编辑器：左侧编辑、右侧实时预览（GFM + 隐藏 frontmatter）。 */
export function MarkdownEditor({
  value,
  onChange,
  height = 480,
  placeholder,
  disabled = false,
  className,
}: Props) {
  return (
    <div data-color-mode="light" className={cn("min-w-0", className)}>
      <MDEditor
        value={value}
        onChange={(next) => onChange(next ?? "")}
        height={height}
        preview="live"
        visibleDragbar={false}
        textareaProps={{ placeholder, disabled }}
        previewOptions={{ remarkPlugins: [remarkFrontmatter] }}
      />
    </div>
  );
}
