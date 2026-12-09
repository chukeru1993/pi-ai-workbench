"use client";

import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { ArrowUp, Check, ChevronDown, FileText, Loader2, MessageSquarePlus, Paperclip, Square, X } from "lucide-react";
import type { UploadInfo } from "@workbench/shared";
import { apiClient } from "../../lib/api.ts";
import { Button } from "../ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog.tsx";

const ACCEPT = ".png,.jpg,.jpeg,.webp,.log,.txt,.sql,.md,.csv,.json";

interface Props {
  running: boolean;
  disabled?: boolean;
  uploading: boolean;
  pending: UploadInfo[];
  placeholder?: string;
  draftInjection?: { text: string; at: number } | null;
  onUploadFiles: (files: File[]) => void;
  onRemoveUpload: (id: string) => void;
  onSend: (text: string) => void;
  onSteer: (text: string) => void;
  onStop: () => void;
  /** 当前会话的思考强度与其模型支持的档位（发送按钮右侧下拉）。 */
  thinkingLevel?: { level: string; available: string[] } | null;
  onThinkingLevelChange?: (level: string) => void;
}

const THINKING_LEVEL_LABEL: Record<string, string> = {
  off: "关闭",
  minimal: "极简",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
  max: "最大",
};

export function Composer({
  running,
  disabled = false,
  uploading,
  pending,
  placeholder = "描述你的问题…",
  draftInjection,
  onUploadFiles,
  onRemoveUpload,
  onSend,
  onSteer,
  onStop,
  thinkingLevel,
  onThinkingLevelChange,
}: Props) {
  const [draft, setDraft] = useState("");
  const [confirmStop, setConfirmStop] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (draftInjection) {
      setDraft(draftInjection.text);
      textareaRef.current?.focus();
    }
  }, [draftInjection]);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  }, [draft]);

  const submit = () => {
    const text = draft.trim();
    if (!text || disabled) return;
    setDraft("");
    if (running) onSteer(text);
    else onSend(text);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    // IME safety: never submit while a Chinese/Japanese candidate window is open.
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    event.preventDefault();
    submit();
  };

  const onFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length > 0) onUploadFiles(files);
  };

  return (
    <div className="shrink-0 border-t border-border bg-background/95 px-3 py-3">
      <div className="mx-auto w-full max-w-3xl">
        {pending.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {pending.map((upload) => (
              <span
                key={upload.id}
                className="flex items-center gap-1.5 rounded-md border border-border bg-card py-1 pl-1 pr-1.5 text-xs"
              >
                {upload.mimeType.startsWith("image/") ? (
                  <img
                    src={apiClient.uploadContentUrl(upload.id)}
                    alt={upload.filename}
                    className="size-6 rounded object-cover"
                  />
                ) : (
                  <FileText className="size-3.5 text-muted-foreground" />
                )}
                <span className="max-w-40 truncate">{upload.filename}</span>
                <button
                  type="button"
                  aria-label={`移除 ${upload.filename}`}
                  className="rounded p-0.5 text-muted-foreground hover:bg-muted"
                  onClick={() => onRemoveUpload(upload.id)}
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <input
          ref={fileRef}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          onChange={onFiles}
        />

        <div className="flex items-end gap-1.5 rounded-xl border border-input bg-card p-1.5 shadow-xs focus-within:ring-2 focus-within:ring-ring/40">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="shrink-0 text-muted-foreground"
            aria-label="上传附件"
            disabled={uploading || disabled}
            onClick={() => fileRef.current?.click()}
          >
            {uploading ? <Loader2 className="animate-spin" /> : <Paperclip />}
          </Button>
          <textarea
            ref={textareaRef}
            rows={1}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
            disabled={disabled}
            className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-1 py-1.5 text-sm leading-relaxed outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
          />
          {running ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                disabled={!draft.trim()}
                onClick={submit}
                title="发送插话，Agent 会在当前步骤后处理"
              >
                <MessageSquarePlus />
                插话
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="icon"
                className="shrink-0"
                aria-label="停止执行"
                onClick={() => setConfirmStop(true)}
              >
                <Square />
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="icon"
              className="shrink-0"
              aria-label="发送"
              disabled={!draft.trim() || disabled}
              onClick={submit}
            >
              <ArrowUp />
            </Button>
          )}
          {thinkingLevel && onThinkingLevelChange && thinkingLevel.available.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  disabled={disabled}
                  className="flex h-9 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                  title="思考强度：决定模型推理投入的档位，对下一条消息生效"
                >
                  思考强度
                  <span className="font-medium text-foreground">
                    {THINKING_LEVEL_LABEL[thinkingLevel.level] ?? thinkingLevel.level}
                  </span>
                  <ChevronDown className="size-3" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-28">
                {thinkingLevel.available.map((level) => (
                  <DropdownMenuItem key={level} onSelect={() => onThinkingLevelChange(level)}>
                    {THINKING_LEVEL_LABEL[level] ?? level}
                    {level === thinkingLevel.level && <Check className="ml-auto size-3.5" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 px-1 text-[11px] text-muted-foreground">
          <span>Enter 发送 · Shift+Enter 换行 · 支持图片与日志附件</span>
          {running && <span className="shrink-0">执行中可「插话」补充信息</span>}
        </div>
      </div>

      <Dialog open={confirmStop} onOpenChange={setConfirmStop}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>停止本次执行？</DialogTitle>
            <DialogDescription>Agent 会立即中止当前任务，已产生的输出会保留在会话里。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmStop(false)}>
              继续执行
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmStop(false);
                onStop();
              }}
            >
              停止
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
