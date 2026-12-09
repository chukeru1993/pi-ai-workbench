"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { apiClient } from "../lib/api.ts";
import { MarkdownEditor } from "./ui/markdown-editor.tsx";
import { Button } from "./ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog.tsx";

const NEW_SKILL_TEMPLATE = `---
name: new-skill
description: 一句话说明这个 Skill 解决什么问题、何时触发。
---

# 新 Skill

## 使用场景

-

## 步骤

1.
`;

interface Props {
  open: boolean;
  /** null = 新建；否则编辑该目录下的 SKILL.md */
  folder: string | null;
  onClose: () => void;
  onSaved: () => void;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function SkillEditorDialog({ open, folder, onClose, onSaved }: Props) {
  const [content, setContent] = useState(NEW_SKILL_TEMPLATE);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (!folder) {
      setContent(NEW_SKILL_TEMPLATE);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    apiClient.admin
      .skillFile(folder)
      .then((file) => {
        if (!cancelled) setContent(file.content);
      })
      .catch((cause) => {
        if (!cancelled) setError(errorText(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, folder]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      if (folder) {
        await apiClient.admin.updateSkill(folder, content);
        toast.success("Skill 已保存，对新建会话生效");
      } else {
        await apiClient.admin.createSkill(content);
        toast.success("Skill 已创建，对新建会话生效");
      }
      onSaved();
      onClose();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[94vh] w-[min(96vw,1500px)] max-w-[1500px] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{folder ? `编辑 Skill · ${folder}` : "新建 Skill"}</DialogTitle>
          <DialogDescription>
            SKILL.md 存放在 resources/skills/&lt;name&gt;/；文件开头的 YAML frontmatter 需包含 name 与
            description，name 使用小写字母、数字、连字符，保存时须与目录名一致。
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-24 text-sm text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" />
            加载 SKILL.md…
          </div>
        ) : (
          <MarkdownEditor value={content} onChange={setContent} height={600} disabled={saving} />
        )}

        {error && <p className="text-xs text-destructive">{error}</p>}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button onClick={() => void save()} disabled={saving || loading || !content.trim()}>
            {saving && <Loader2 className="animate-spin" />}
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
