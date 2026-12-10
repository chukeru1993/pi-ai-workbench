"use client";

import { useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Pencil, Plus, Upload, Wrench } from "lucide-react";
import { toast } from "sonner";
import type { SkillDescriptor } from "@workbench/shared";
import { apiClient } from "../../../lib/api.ts";
import { queryKeys } from "../../../lib/query.ts";
import { Badge } from "../../../components/ui/badge.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Card } from "../../../components/ui/card.tsx";
import { PageHeader } from "../../../components/ui/page-header.tsx";
import { EmptyState } from "../../../components/ui/empty-state.tsx";
import { Skeleton } from "../../../components/ui/skeleton.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table.tsx";

const SkillEditorDialog = dynamic(
  () => import("../../../components/skill-editor-dialog.tsx").then((mod) => mod.SkillEditorDialog),
  { ssr: false },
);

const MAX_IMPORT_BYTES = 512 * 1024;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export default function AdminSkillsPage() {
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorFolder, setEditorFolder] = useState<string | null>(null);

  const skillsQuery = useQuery({ queryKey: queryKeys.admin.skills, queryFn: () => apiClient.admin.skills() });
  const skills = skillsQuery.data ?? [];

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.admin.skills });
    void queryClient.invalidateQueries({ queryKey: queryKeys.capabilities });
  };

  const openEditor = (folder: string | null) => {
    setEditorFolder(folder);
    setEditorOpen(true);
  };

  const importFile = async (file: File) => {
    if (file.size > MAX_IMPORT_BYTES) {
      toast.error("Markdown 文件超过 512KB 上限");
      return;
    }
    setImporting(true);
    try {
      const created = await apiClient.admin.createSkill(await file.text());
      invalidate();
      toast.success(`已导入 ${created.name}，请继续校对内容`);
      openEditor(created.folder);
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="mx-auto grid w-full max-w-[1600px] gap-5 lg:flex lg:h-[calc(100dvh-6rem)] lg:min-h-0 lg:flex-col">
      <PageHeader
        className="shrink-0"
        title="Skill 管理"
        description="Skill 以 resources/skills/<name>/SKILL.md 文件存储。可新建、导入单个 Markdown 并在线编辑，保存后对新建会话生效。"
        actions={
          <>
            <Badge variant="secondary">{skills.length}</Badge>
            <input
              ref={fileRef}
              type="file"
              accept=".md,text/markdown"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void importFile(file);
              }}
            />
            <Button
              variant="outline"
              disabled={importing}
              onClick={() => fileRef.current?.click()}
            >
              {importing ? <Loader2 className="animate-spin" /> : <Upload />}
              导入 MD
            </Button>
            <Button onClick={() => openEditor(null)}>
              <Plus />
              新建 Skill
            </Button>
          </>
        }
      />

      <Card className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2 sm:p-4">
        {skillsQuery.isLoading ? (
          <div className="grid gap-2">
            {[0, 1, 2].map((key) => (
              <Skeleton key={key} className="h-10 w-full" />
            ))}
          </div>
        ) : skills.length === 0 ? (
          <EmptyState
            icon={<Wrench className="size-5" />}
            title="resources/skills 下暂无 skill"
            description="点「新建 Skill」从模板开始，或「导入 MD」上传已有的 SKILL.md。"
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>名称</TableHead>
                <TableHead>描述</TableHead>
                <TableHead>被能力引用</TableHead>
                <TableHead className="w-24 text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {skills.map((skill: SkillDescriptor) => (
                <TableRow key={skill.folder}>
                  <TableCell className="font-mono whitespace-nowrap font-medium">{skill.name}</TableCell>
                  <TableCell className="max-w-xl text-xs text-muted-foreground">{skill.description}</TableCell>
                  <TableCell>
                    {skill.referencedBy.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {skill.referencedBy.map((name) => (
                          <Badge key={name} variant="secondary">
                            {name}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="outline" size="sm" onClick={() => openEditor(skill.folder)}>
                      <Pencil />
                      编辑
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      {editorOpen && (
        <SkillEditorDialog
          open
          folder={editorFolder}
          onClose={() => setEditorOpen(false)}
          onSaved={invalidate}
        />
      )}
    </div>
  );
}
