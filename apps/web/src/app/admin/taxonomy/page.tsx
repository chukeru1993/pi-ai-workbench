"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Tags, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { SynonymGroupInfo, TaxonomyInfo } from "@workbench/shared";
import { apiClient } from "../../../lib/api.ts";
import { queryKeys } from "../../../lib/query.ts";
import { useConfirm } from "../../../components/ui/confirm-dialog.tsx";
import { Badge } from "../../../components/ui/badge.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Card } from "../../../components/ui/card.tsx";
import { PageHeader } from "../../../components/ui/page-header.tsx";
import { EmptyState } from "../../../components/ui/empty-state.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Skeleton } from "../../../components/ui/skeleton.tsx";

const splitAliases = (value: string): string[] => [
  ...new Set(value.split(/[,，、\s]+/).map((item) => item.trim()).filter(Boolean)),
];

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export default function AdminTaxonomyPage() {
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [type, setType] = useState<TaxonomyInfo["type"]>("product");
  const [name, setName] = useState("");
  const [aliases, setAliases] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editAliases, setEditAliases] = useState("");

  const itemsQuery = useQuery({
    queryKey: queryKeys.admin.taxonomy(type),
    queryFn: () => apiClient.admin.taxonomy(type),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["admin", "taxonomy"] });

  const createMutation = useMutation({
    mutationFn: () => apiClient.admin.createTaxonomy({ type, name: name.trim(), aliases: splitAliases(aliases) }),
    onSuccess: () => {
      setName("");
      setAliases("");
      void invalidate();
      toast.success("已新增分类");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, nextName, nextAliases }: { id: string; nextName: string; nextAliases: string }) =>
      apiClient.admin.updateTaxonomy(id, { name: nextName.trim(), aliases: splitAliases(nextAliases) }),
    onSuccess: () => {
      setEditingId(null);
      void invalidate();
      toast.success("已保存");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.admin.deleteTaxonomy(id),
    onSuccess: () => {
      void invalidate();
      toast.success("已删除");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const items = itemsQuery.data ?? [];
  const currentTypeLabel = type === "product" ? "产品/业务线" : "问题类型";

  const startEdit = (item: TaxonomyInfo) => {
    setEditingId(item.id);
    setEditName(item.name);
    setEditAliases(item.aliases.join(", "));
  };

  const remove = async (item: TaxonomyInfo) => {
    const ok = await confirm({
      title: `删除「${item.name}」？`,
      description: "已归档知识里的文本不会自动修改；检索时该别名将不再生效。",
      confirmLabel: "删除",
      destructive: true,
    });
    if (ok) deleteMutation.mutate(item.id);
  };

  return (
    <div className="mx-auto grid w-full max-w-[1600px] gap-5">
<PageHeader title="知识分类" description={`${currentTypeLabel}用于归档归类和检索过滤；别名用于无 embedding 时的关键词扩展。`} />

      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-border p-0.5">
            {(["product", "category"] as const).map((item) => (
              <button
                key={item}
                type="button"
                className={
                  type === item
                    ? "rounded bg-muted px-3 py-1 text-xs font-medium"
                    : "rounded px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60"
                }
                onClick={() => {
                  setType(item);
                  setEditingId(null);
                }}
              >
                {item === "product" ? "产品/业务线" : "问题类型"}
              </button>
            ))}
          </div>
          <Badge variant="secondary">{items.length}</Badge>
        </div>

        <form
          className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) createMutation.mutate();
          }}
        >
          <Input
            placeholder={type === "product" ? "新增产品，如 HIS-住院" : "新增问题类型，如 数据库对象缺失"}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Input
            placeholder="别名，逗号分隔（可选）"
            value={aliases}
            onChange={(event) => setAliases(event.target.value)}
          />
          <Button type="submit" disabled={createMutation.isPending || !name.trim()}>
            <Plus />
            新增
          </Button>
        </form>
      </Card>

      <Card className="p-4">
        {itemsQuery.isLoading ? (
          <div className="grid gap-2">
            {[0, 1, 2].map((key) => (
              <Skeleton key={key} className="h-9 w-full" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Tags className="size-5" />}
            title={`暂无${currentTypeLabel}`}
            description="在上方输入名称后点「新增」。"
          />
        ) : (
          <div className="divide-y divide-border">
            {items.map((item) => (
              <div key={item.id} className="py-2.5">
                {editingId === item.id ? (
                  <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                    <Input value={editName} onChange={(event) => setEditName(event.target.value)} />
                    <Input value={editAliases} onChange={(event) => setEditAliases(event.target.value)} />
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        disabled={updateMutation.isPending || !editName.trim()}
                        onClick={() => updateMutation.mutate({ id: item.id, nextName: editName, nextAliases: editAliases })}
                      >
                        保存
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setEditingId(null)}>
                        取消
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm">{item.name}</strong>
                    <span className="text-[11px] text-muted-foreground">
                      {item.aliases.length ? `别名：${item.aliases.join(" / ")}` : "无别名"}
                    </span>
                    <div className="ml-auto flex gap-1.5">
                      <Button variant="outline" size="sm" onClick={() => startEdit(item)}>
                        <Pencil />
                        编辑
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        onClick={() => void remove(item)}
                      >
                        <Trash2 />
                        删除
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <SynonymSection />

      {dialog}
    </div>
  );
}

/** 同义词组维护：全局词级映射（如 患者↔病人），检索时组内任一词命中即扩展整组。 */
function SynonymSection() {
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [newTerms, setNewTerms] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTerms, setEditTerms] = useState("");

  const synonymsQuery = useQuery({
    queryKey: ["admin", "synonyms"],
    queryFn: () => apiClient.admin.synonyms(),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["admin", "synonyms"] });

  const createMutation = useMutation({
    mutationFn: (terms: string[]) => apiClient.admin.createSynonym(terms),
    onSuccess: () => {
      setNewTerms("");
      void invalidate();
      toast.success("已新增同义词组");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, terms }: { id: string; terms: string[] }) => apiClient.admin.updateSynonym(id, terms),
    onSuccess: () => {
      setEditingId(null);
      void invalidate();
      toast.success("已保存");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.admin.deleteSynonym(id),
    onSuccess: () => {
      void invalidate();
      toast.success("已删除");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const groups = synonymsQuery.data ?? [];

  const remove = async (group: SynonymGroupInfo) => {
    const ok = await confirm({
      title: `删除同义词组「${group.terms.join(" / ")}」？`,
      description: "删除后，该组词之间的自动扩展不再生效。",
      confirmLabel: "删除",
      destructive: true,
    });
    if (ok) deleteMutation.mutate(group.id);
  };

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-medium">同义词组</h2>
        <Badge variant="secondary">{groups.length}</Badge>
        <span className="text-[11px] text-muted-foreground">
          一行一组等价词（如 患者,病人）。检索时组内任一词出现在提问里，其余词自动参与匹配，双向生效。
        </span>
      </div>

      <form
        className="mt-3 flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const terms = splitAliases(newTerms);
          if (terms.length >= 2) createMutation.mutate(terms);
          else toast.error("至少填 2 个等价词");
        }}
      >
        <Input
          placeholder="新增同义词组，逗号分隔，如：患者,病人"
          value={newTerms}
          onChange={(event) => setNewTerms(event.target.value)}
          className="max-w-md"
        />
        <Button type="submit" disabled={createMutation.isPending}>
          <Plus />
          新增
        </Button>
      </form>

      <div className="mt-3">
        {synonymsQuery.isLoading ? (
          <div className="grid gap-2">
            {[0, 1].map((key) => (
              <Skeleton key={key} className="h-9 w-full" />
            ))}
          </div>
        ) : groups.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted-foreground">
            还没有同义词组。例如添加「患者,病人」后，搜「患者 门诊」也能命中写「病人 门诊」的知识。
          </p>
        ) : (
          <div className="divide-y divide-border">
            {groups.map((group) => (
              <div key={group.id} className="py-2.5">
                {editingId === group.id ? (
                  <div className="flex flex-wrap gap-2">
                    <Input
                      value={editTerms}
                      onChange={(event) => setEditTerms(event.target.value)}
                      className="max-w-md"
                    />
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        disabled={updateMutation.isPending}
                        onClick={() => {
                          const terms = splitAliases(editTerms);
                          if (terms.length >= 2) updateMutation.mutate({ id: group.id, terms });
                          else toast.error("至少保留 2 个词");
                        }}
                      >
                        保存
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setEditingId(null)}>
                        取消
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {group.terms.map((term) => (
                        <span key={term} className="rounded-sm bg-muted px-1.5 py-0.5 text-xs">
                          {term}
                        </span>
                      ))}
                    </div>
                    <div className="ml-auto flex gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setEditingId(group.id);
                          setEditTerms(group.terms.join(", "));
                        }}
                      >
                        <Pencil />
                        编辑
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        onClick={() => void remove(group)}
                      >
                        <Trash2 />
                        删除
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {dialog}
    </Card>
  );
}
