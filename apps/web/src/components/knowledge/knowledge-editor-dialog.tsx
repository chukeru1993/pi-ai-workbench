"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import type { PlaybookInfo } from "@workbench/shared";
import { apiClient } from "../../lib/api.ts";
import { queryKeys } from "../../lib/query.ts";
import { Button } from "../ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog.tsx";
import { MarkdownEditor } from "../ui/markdown-editor.tsx";
import { Skeleton } from "../ui/skeleton.tsx";

interface Props {
  playbookId: string;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (playbook: PlaybookInfo) => void;
}

/**
 * 导入条目的整篇 Markdown 编辑器。
 * 保存走 PUT /admin/playbooks/:id/source：服务端用导入器同款解析器回写
 * 全部字段（含 FTS 索引重建），校验失败会逐条返回原因、不落库。
 */
export function KnowledgeEditorDialog({ playbookId, title, open, onOpenChange, onSaved }: Props) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const sourceQuery = useQuery({
    queryKey: ["playbookSource", playbookId],
    queryFn: () => apiClient.admin.playbookSource(playbookId),
    enabled: open,
  });

  useEffect(() => {
    if (sourceQuery.data) {
      setDraft(sourceQuery.data.markdown);
      setError(null);
    }
  }, [sourceQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () => apiClient.admin.savePlaybookSource(playbookId, draft),
    onSuccess: (playbook) => {
      toast.success("已保存：正文与检索索引已更新");
      void queryClient.invalidateQueries({ queryKey: queryKeys.playbook(playbookId) });
      void queryClient.invalidateQueries({ queryKey: ["admin", "playbooks"] });
      void queryClient.invalidateQueries({ queryKey: ["playbooks"] });
      onSaved?.(playbook);
      onOpenChange(false);
    },
    onError: (err) => setError(err instanceof Error ? err.message : String(err)),
  });

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(new Error("读取图片失败"));
        reader.readAsDataURL(file);
      });
      return apiClient.admin.uploadPlaybookImage(playbookId, file.name, data);
    },
    onSuccess: ({ file }) => {
      // 正文末尾（图片说明之前）插入图片，图片说明追加一条待补充描述，保证双向对应校验通过
      setDraft((current) => {
        const imageLine = `![待补充描述](img/${file})`;
        const captionLine = `- \`img/${file}\`：（待补充描述）`;
        const captionIndex = current.indexOf("## 图片说明");
        if (captionIndex >= 0) {
          const head = current.slice(0, captionIndex).trimEnd();
          const tail = current.slice(captionIndex);
          const withCaption = tail.includes("\n", 4)
            ? `${tail.trimEnd()}\n${captionLine}\n`
            : `## 图片说明\n\n${captionLine}\n`;
          return `${head}\n\n${imageLine}\n\n${withCaption}`;
        }
        return `${current.trimEnd()}\n\n${imageLine}\n\n## 图片说明\n\n${captionLine}\n`;
      });
      setError(null);
      toast.success("图片已上传，请在正文与图片说明中补充描述后保存");
    },
    onError: (err) => setError(err instanceof Error ? err.message : String(err)),
  });

  const busy = saveMutation.isPending || uploadMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="max-w-[1200px]">
        <DialogHeader>
          <DialogTitle>编辑正文 · {title}</DialogTitle>
          <DialogDescription>
            整篇 Markdown 编辑（front-matter + 段落 + 图片说明）。保存时按导入同款规则校验，通过后正文与检索索引一并更新。
          </DialogDescription>
        </DialogHeader>

        {sourceQuery.isLoading ? (
          <Skeleton className="h-[520px] w-full" />
        ) : sourceQuery.isError ? (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
            读取失败：{sourceQuery.error instanceof Error ? sourceQuery.error.message : String(sourceQuery.error)}
          </p>
        ) : (
          <MarkdownEditor
            value={draft}
            onChange={setDraft}
            height={560}
            disabled={busy}
            resolveImageSrc={(src) =>
              src.startsWith("img/") ? apiClient.knowledgeImageUrl(playbookId, src.slice(4)) : src
            }
          />
        )}

        {error && (
          <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </pre>
        )}

        <DialogFooter className="items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) uploadMutation.mutate(file);
            }}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={busy || sourceQuery.isLoading}
            onClick={() => fileRef.current?.click()}
          >
            {uploadMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <ImagePlus className="size-3.5" />}
            添加图片
          </Button>
          <span className="mr-auto text-[11px] text-muted-foreground">
            图片上传后会在正文末尾插入引用，请在「图片说明」里补描述
          </span>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            size="sm"
            disabled={busy || sourceQuery.isLoading || !draft.trim()}
            onClick={() => {
              setError(null);
              saveMutation.mutate();
            }}
          >
            {saveMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
