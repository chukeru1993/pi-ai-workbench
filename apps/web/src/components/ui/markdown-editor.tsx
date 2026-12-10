"use client";

import MDEditor from "@uiw/react-md-editor";
import remarkFrontmatter from "remark-frontmatter";
import "@uiw/react-md-editor/markdown-editor.css";
import "@uiw/react-markdown-preview/markdown.css";
import { cn } from "../../lib/utils.ts";

interface Props {
  value: string;
  onChange: (value: string) => void;
  /** 预览里的相对图片地址（如 img/01-1.png）解析成可访问 URL。 */
  resolveImageSrc?: (src: string) => string;
  height?: number;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

/** 统一的 Markdown 编辑器：左侧编辑、右侧实时预览（GFM + 隐藏 frontmatter）。 */
export function MarkdownEditor({
  value,
  onChange,
  resolveImageSrc,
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
        previewOptions={{
          remarkPlugins: [remarkFrontmatter],
          // v5 的预览用 urlTransform 改写地址；只改写相对图片，其余保持原样（含协议白名单）。
          urlTransform: (url: string, key: string) => {
            if (resolveImageSrc && key === "src" && url.startsWith("img/")) return resolveImageSrc(url);
            if (/^(https?:|mailto:|#|\/)/.test(url)) return url;
            return url.startsWith("img/") || !url.includes(":") ? url : "";
          },
        }}
      />
    </div>
  );
}
