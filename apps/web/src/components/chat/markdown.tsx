"use client";

import { isValidElement, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "../ui/button.tsx";
import { cn } from "../../lib/utils.ts";

function nodeToText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeToText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeToText(node.props.children);
  return "";
}

/** 非 secure context（如 http://局域网IP）下 navigator.clipboard 不可用，降级用 textarea + execCommand 复制。 */
function copyViaTextarea(text: string): boolean {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  document.body.appendChild(textarea);
  textarea.select();
  textarea.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(textarea);
  return ok;
}

function CopyButton({ text, className }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    let ok = false;
    if (window.isSecureContext && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok) ok = copyViaTextarea(text);
    if (ok) {
      setCopied(true);
      toast.success("已复制");
      window.setTimeout(() => setCopied(false), 1500);
    } else {
      toast.error("复制失败，请手动选择文本");
    }
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label="复制代码"
      onClick={() => void copy()}
      className={cn("size-7 text-zinc-300 hover:bg-white/10 hover:text-white", className)}
    >
      {copied ? <Check /> : <Copy />}
    </Button>
  );
}

function CodeBlock({ children }: { children?: ReactNode }) {
  return (
    <div className="group relative my-3 min-w-0 max-w-full">
      <pre className="max-w-full whitespace-pre-wrap break-words rounded-md bg-zinc-950 px-4 py-3 text-xs leading-relaxed text-zinc-100 [overflow-wrap:anywhere]">
        {children}
      </pre>
      <CopyButton
        text={nodeToText(children)}
        className="absolute right-1.5 top-1.5 opacity-0 transition-opacity group-hover:opacity-100"
      />
    </div>
  );
}

export function Markdown({
  content,
  className,
  resolveImageSrc,
  headingAnchor = false,
  onImageClick,
}: {
  content: string;
  className?: string;
  /** Rewrites relative image paths (e.g. `img/01-1.png`) to a servable URL. */
  resolveImageSrc?: (src: string) => string | undefined;
  /** Renders h1–h3 with `data-md-heading`, enabling TOC jump-to-heading. */
  headingAnchor?: boolean;
  /** Opens an in-app lightbox instead of a new tab when provided. */
  onImageClick?: (preview: { src: string; alt: string }) => void;
}) {
  const heading = (Tag: "h1" | "h2" | "h3") =>
    function MdHeading({ children }: { children?: ReactNode }) {
      const text = nodeToText(children).trim();
      return (
        <Tag data-md-heading={headingAnchor && text ? text : undefined}>
          {children}
        </Tag>
      );
    };

  return (
    <div className={cn("md-body min-w-0 max-w-full", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          h1: heading("h1"),
          h2: heading("h2"),
          h3: heading("h3"),
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
          img: ({ src, alt }) => {
            const resolved = typeof src === "string" ? (resolveImageSrc?.(src) ?? src) : undefined;
            if (!resolved) return null;
            const label = alt ?? "";
            if (onImageClick) {
              return (
                <button
                  type="button"
                  onClick={() => onImageClick({ src: resolved, alt: label })}
                  className="block w-full cursor-zoom-in"
                  title="点击放大"
                >
                  <img
                    src={resolved}
                    alt={label}
                    loading="lazy"
                    className="my-2 max-h-96 w-auto max-w-full rounded-md border border-border"
                  />
                </button>
              );
            }
            return (
              <a href={resolved} target="_blank" rel="noreferrer" className="block">
                <img
                  src={resolved}
                  alt={label}
                  loading="lazy"
                  className="my-2 max-h-96 w-auto max-w-full rounded-md border border-border"
                />
              </a>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
