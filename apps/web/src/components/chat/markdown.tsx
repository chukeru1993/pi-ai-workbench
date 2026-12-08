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

function CopyButton({ text, className }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success("已复制");
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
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
}: {
  content: string;
  className?: string;
  /** Rewrites relative image paths (e.g. `img/01-1.png`) to a servable URL. */
  resolveImageSrc?: (src: string) => string | undefined;
}) {
  return (
    <div className={cn("md-body min-w-0 max-w-full", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
          img: ({ src, alt }) => {
            const resolved = typeof src === "string" ? (resolveImageSrc?.(src) ?? src) : undefined;
            if (!resolved) return null;
            return (
              <a href={resolved} target="_blank" rel="noreferrer" className="block">
                <img
                  src={resolved}
                  alt={alt ?? ""}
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
