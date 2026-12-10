"use client";

import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PackageOpen, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { CapabilityDetail } from "@workbench/shared";
import { apiClient, type CapabilityInput } from "../../../lib/api.ts";
import { queryKeys } from "../../../lib/query.ts";
import { SkillPicker } from "../../../components/skill-picker.tsx";
import { ToolPicker } from "../../../components/tool-picker.tsx";
import { useConfirm } from "../../../components/ui/confirm-dialog.tsx";
import { Badge } from "../../../components/ui/badge.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Card } from "../../../components/ui/card.tsx";
import { PageHeader } from "../../../components/ui/page-header.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../../../components/ui/dialog.tsx";
import { EmptyState } from "../../../components/ui/empty-state.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { Combobox } from "../../../components/ui/combobox.tsx";
import { Skeleton } from "../../../components/ui/skeleton.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../../components/ui/table.tsx";
import { Textarea } from "../../../components/ui/textarea.tsx";

const CATEGORY_OPTIONS = ["数据", "排查", "文档", "效率", "其他"];

const STATUS_LABEL: Record<CapabilityDetail["status"], { text: string; variant: "secondary" | "success" }> = {
  draft: { text: "草稿", variant: "secondary" },
  published: { text: "已发布", variant: "success" },
  offline: { text: "已下架", variant: "secondary" },
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

interface FormState {
  name: string;
  icon: string;
  category: string;
  description: string;
  intro: string;
  examples: string;
  sortOrder: number;
  modelProvider: string;
  modelId: string;
  tools: string[];
  skills: string[];
  systemPrompt: string;
  dbConnectionIds: string[];
}

const EMPTY_FORM: FormState = {
  name: "",
  icon: "🧰",
  category: "",
  description: "",
  intro: "",
  examples: "",
  sortOrder: 0,
  modelProvider: "",
  modelId: "",
  tools: ["read", "grep", "find", "ls", "search_playbooks", "get_playbook", "get_knowledge_image"],
  skills: [],
  systemPrompt: "",
  dbConnectionIds: [],
};

function toForm(capability: CapabilityDetail): FormState {
  return {
    name: capability.name,
    icon: capability.icon ?? "🧰",
    category: capability.category ?? "",
    description: capability.description ?? "",
    intro: capability.intro ?? "",
    examples: capability.examples.join("\n"),
    sortOrder: capability.sortOrder,
    modelProvider: capability.profile?.modelProvider ?? "",
    modelId: capability.profile?.modelId ?? "",
    tools: capability.profile?.tools.length ? capability.profile.tools : ["read", "grep", "find", "ls"],
    skills: capability.profile?.skills ?? [],
    systemPrompt: capability.profile?.systemPrompt ?? "",
    dbConnectionIds: capability.dbConnectionIds ?? [],
  };
}

function toInput(form: FormState): CapabilityInput {
  return {
    name: form.name.trim(),
    icon: form.icon.trim() || null,
    category: form.category.trim() || null,
    description: form.description.trim() || null,
    intro: form.intro.trim() || null,
    examples: form.examples.split("\n").map((line) => line.trim()).filter(Boolean),
    sortOrder: form.sortOrder,
    dbConnectionIds: form.dbConnectionIds,
    profile: {
      modelProvider: form.modelProvider.trim() || null,
      modelId: form.modelId.trim() || null,
      tools: form.tools,
      skills: form.skills,
      systemPrompt: form.systemPrompt.trim() || null,
    },
  };
}

export default function AdminCapabilitiesPage() {
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [editing, setEditing] = useState<{ id: string | null; form: FormState } | null>(null);

  const capabilitiesQuery = useQuery({
    queryKey: queryKeys.admin.capabilities,
    queryFn: () => apiClient.admin.capabilities(),
  });
  const skillsQuery = useQuery({ queryKey: queryKeys.admin.skills, queryFn: () => apiClient.admin.skills() });
  const toolCatalogQuery = useQuery({ queryKey: ["tools", "catalog"], queryFn: () => apiClient.toolCatalog() });
  const dbConnectionsQuery = useQuery({
    queryKey: queryKeys.admin.dbConnections,
    queryFn: () => apiClient.admin.dbConnections(),
  });

  const capabilities = capabilitiesQuery.data ?? [];
  const skills = skillsQuery.data ?? [];
  const toolCatalog = toolCatalogQuery.data ?? [];
  const dbConnections = (dbConnectionsQuery.data ?? []).filter((connection) => connection.enabled);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: queryKeys.admin.capabilities });

  const saveMutation = useMutation({
    mutationFn: ({ id, input }: { id: string | null; input: CapabilityInput }) =>
      id ? apiClient.admin.updateCapability(id, input) : apiClient.admin.createCapability(input),
    onSuccess: (_result, variables) => {
      setEditing(null);
      void invalidate();
      toast.success(variables.id ? "能力已保存" : "能力已创建");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "published" | "offline" | "draft" }) =>
      apiClient.admin.setCapabilityStatus(id, status),
    onSuccess: (_result, variables) => {
      void invalidate();
      toast.success(variables.status === "published" ? "能力已发布" : "能力已下架");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.admin.deleteCapability(id),
    onSuccess: () => {
      void invalidate();
      toast.success("能力已删除");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const remove = async (capability: CapabilityDetail) => {
    const ok = await confirm({
      title: `删除能力「${capability.name}」？`,
      description: "存量会话不受影响，但能力卡片入口会消失，且无法恢复。",
      confirmLabel: "删除",
      destructive: true,
    });
    if (ok) deleteMutation.mutate(capability.id);
  };

  const patchForm = (patch: Partial<FormState>) => {
    setEditing((current) => (current ? { ...current, form: { ...current.form, ...patch } } : current));
  };

  const toggleDbConnection = (id: string) => {
    if (!editing) return;
    const current = editing.form.dbConnectionIds;
    patchForm({
      dbConnectionIds: current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    });
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    saveMutation.mutate({ id: editing.id, input: toInput(editing.form) });
  };

  return (
    <div className="mx-auto grid w-full max-w-[1600px] gap-5 lg:flex lg:h-[calc(100dvh-6rem)] lg:min-h-0 lg:flex-col">
      <PageHeader
        className="shrink-0"
        title="能力管理"
        description="能力卡片 = 登录后可见的产品入口，绑定模型、工具白名单、Skills 与系统提示词。"
        actions={
          <Button onClick={() => setEditing({ id: null, form: { ...EMPTY_FORM } })}>
            <Plus />
            新建能力
          </Button>
        }
      />

      {editing && (
        <Dialog open onOpenChange={(open) => !open && setEditing(null)}>
          <DialogContent className="max-w-[1100px]">
            <DialogHeader>
              <DialogTitle>{editing.id ? "编辑能力" : "新建能力"}</DialogTitle>
            </DialogHeader>
            <form className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" onSubmit={save}>

            <fieldset className="flex h-full min-w-0 flex-col gap-3 rounded-lg border border-border p-4">
              <legend className="px-1 text-xs text-muted-foreground">基础信息</legend>
              <div className="grid gap-1.5">
                <Label htmlFor="cap-name">名称</Label>
                <Input
                  id="cap-name"
                  value={editing.form.name}
                  onChange={(event) => patchForm({ name: event.target.value })}
                  required
                />
              </div>
              <div className="grid grid-cols-[80px_minmax(0,1fr)_90px] gap-3">
                <div className="grid min-w-0 gap-1.5">
                  <Label htmlFor="cap-icon">图标</Label>
                  <Input
                    id="cap-icon"
                    value={editing.form.icon}
                    onChange={(event) => patchForm({ icon: event.target.value })}
                  />
                </div>
                <div className="grid min-w-0 gap-1.5">
                  <Label htmlFor="cap-category">分类</Label>
                  <Combobox
                    id="cap-category"
                    value={editing.form.category}
                    onChange={(value) => patchForm({ category: value })}
                    allowClear
                    clearLabel="未分类"
                    options={[...new Set([...CATEGORY_OPTIONS, ...(editing.form.category ? [editing.form.category] : [])])].map(
                      (category) => ({ value: category, label: category }),
                    )}
                  />
                </div>
                <div className="grid min-w-0 gap-1.5">
                  <Label htmlFor="cap-sort">排序</Label>
                  <Input
                    id="cap-sort"
                    type="number"
                    value={editing.form.sortOrder}
                    onChange={(event) => patchForm({ sortOrder: Number(event.target.value) })}
                  />
                </div>
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="cap-description">一句话描述</Label>
                <Textarea
                  id="cap-description"
                  className="min-h-16"
                  value={editing.form.description}
                  onChange={(event) => patchForm({ description: event.target.value })}
                />
              </div>

              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Label htmlFor="cap-intro">开场引导语（成员进入对话时展示）</Label>
                <Textarea
                  id="cap-intro"
                  className="min-h-24 flex-1"
                  value={editing.form.intro}
                  onChange={(event) => patchForm({ intro: event.target.value })}
                />
              </div>

              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Label htmlFor="cap-examples">示例问题（每行一条，点击填入输入框）</Label>
                <Textarea
                  id="cap-examples"
                  className="min-h-24 flex-1"
                  value={editing.form.examples}
                  onChange={(event) => patchForm({ examples: event.target.value })}
                />
              </div>

              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Label htmlFor="cap-prompt">系统提示词（追加到 Pi 基础提示词之后）</Label>
                <Textarea
                  id="cap-prompt"
                  className="min-h-24 flex-1"
                  value={editing.form.systemPrompt}
                  onChange={(event) => patchForm({ systemPrompt: event.target.value })}
                />
              </div>
            </fieldset>

            <fieldset className="grid min-w-0 content-start gap-3 rounded-lg border border-border p-4">
              <legend className="px-1 text-xs text-muted-foreground">绑定 Agent Profile</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid min-w-0 gap-1.5">
                  <Label htmlFor="cap-provider">模型 provider（留空用全局）</Label>
                  <Input
                    id="cap-provider"
                    value={editing.form.modelProvider}
                    onChange={(event) => patchForm({ modelProvider: event.target.value })}
                    placeholder="deepseek"
                  />
                </div>
                <div className="grid min-w-0 gap-1.5">
                  <Label htmlFor="cap-model">模型 id（留空用全局）</Label>
                  <Input
                    id="cap-model"
                    value={editing.form.modelId}
                    onChange={(event) => patchForm({ modelId: event.target.value })}
                    placeholder="deepseek-flash"
                  />
                </div>
              </div>

              <div className="grid gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  工具白名单<span className="ml-2 font-normal">已选 {editing.form.tools.length} 项</span>
                </span>
                <ToolPicker
                  tools={toolCatalog}
                  value={editing.form.tools}
                  onChange={(next) => patchForm({ tools: next })}
                />
              </div>

              <div className="grid gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  数据库连接（可多选；需同时勾选 db_* 工具）
                </span>
                {dbConnections.length === 0 ? (
                  <span className="text-xs text-muted-foreground">
                    暂无启用的连接，请先到「数据库连接」添加。
                  </span>
                ) : (
                  <div className="grid max-h-40 gap-1.5 overflow-y-auto pr-1">
                    {dbConnections.map((connection) => (
                      <label
                        key={connection.id}
                        className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-2 text-xs hover:bg-muted/40"
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 size-3.5 accent-primary"
                          checked={editing.form.dbConnectionIds.includes(connection.id)}
                          onChange={() => toggleDbConnection(connection.id)}
                        />
                        <span className="min-w-0">
                          <span className="font-medium">{connection.name}</span>
                          <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                            {connection.kind === "oracle" ? "Oracle" : "SQL Server"} · {connection.host}:
                            {connection.port} · {connection.databaseName}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  Skills 白名单（发布时校验存在性）
                  <span className="ml-2 font-normal">
                    已选 {editing.form.skills.length} / 共 {skills.length}
                  </span>
                </span>
                <div className="max-h-64 overflow-y-auto pr-1">
                  <SkillPicker
                    skills={skills}
                    value={editing.form.skills}
                    onChange={(next) => patchForm({ skills: next })}
                  />
                </div>
              </div>
            </fieldset>

            <div className="flex gap-2 lg:col-span-2">
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? "保存中…" : "保存"}
              </Button>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                取消
              </Button>
            </div>
          </form>
          </DialogContent>
        </Dialog>
      )}

      <Card className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-border p-4">
          <h2 className="text-sm font-medium">能力卡片</h2>
          <Badge variant="secondary">{capabilities.length}</Badge>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2 sm:p-4">
          {capabilitiesQuery.isLoading ? (
            <div className="grid gap-2">
              {[0, 1, 2].map((key) => (
                <Skeleton key={key} className="h-10 w-full" />
              ))}
            </div>
          ) : capabilities.length === 0 ? (
            <EmptyState
              icon={<PackageOpen className="size-5" />}
              title="还没有能力卡片"
              description="点右上角「新建能力」创建第一张，发布后成员即可在能力中心看到。"
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>能力</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>模型 / Skills</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {capabilities.map((capability) => (
                  <TableRow key={capability.id}>
                    <TableCell>
                      <div className="font-medium">
                        {capability.icon} {capability.name}
                      </div>
                      <div className="mt-0.5 max-w-md truncate text-xs text-muted-foreground">
                        {capability.description ?? "—"}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_LABEL[capability.status].variant}>
                        {STATUS_LABEL[capability.status].text}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="text-xs">
                        {capability.profile?.modelProvider ?? "全局"} / {capability.profile?.modelId ?? "默认"}
                      </div>
                      <div className="font-mono mt-0.5 text-[11px] text-muted-foreground">
                        {capability.profile?.skills.join(", ") || "无 skills"}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button variant="outline" size="sm" onClick={() => setEditing({ id: capability.id, form: toForm(capability) })}>
                          <Pencil />
                          编辑
                        </Button>
                        {capability.status !== "published" ? (
                          <Button size="sm" onClick={() => statusMutation.mutate({ id: capability.id, status: "published" })}>
                            发布
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => statusMutation.mutate({ id: capability.id, status: "offline" })}
                          >
                            下架
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => void remove(capability)}>
                          <Trash2 />
                          删除
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </Card>

      {dialog}
    </div>
  );
}
