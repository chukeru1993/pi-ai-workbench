"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, Eye, FileText, Pencil, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import type { KnowledgeSimilarMatch, PlaybookInfo, TaxonomyInfo } from "@workbench/shared";
import { apiClient } from "../../../lib/api.ts";
import { formatDateTime, formatRelativeTime } from "../../../lib/format.ts";
import { queryKeys } from "../../../lib/query.ts";
import { cn } from "../../../lib/utils.ts";
import { PlaybookForm } from "../../../components/PlaybookForm.tsx";
import { PlaybookDetail } from "../../../components/knowledge/playbook-detail.tsx";
import { useConfirm } from "../../../components/ui/confirm-dialog.tsx";
import { Badge } from "../../../components/ui/badge.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Card } from "../../../components/ui/card.tsx";
import { Combobox } from "../../../components/ui/combobox.tsx";
import { EmptyState } from "../../../components/ui/empty-state.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { Skeleton } from "../../../components/ui/skeleton.tsx";
import { Textarea } from "../../../components/ui/textarea.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../../../components/ui/dialog.tsx";

type TabKey = "pending" | "published" | "rejected" | "offline" | "superseded" | "stale" | "all";

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "pending", label: "待审核" },
  { key: "published", label: "已发布" },
  { key: "rejected", label: "已驳回" },
  { key: "offline", label: "已下架" },
  { key: "superseded", label: "已替代" },
  { key: "stale", label: "待复审" },
  { key: "all", label: "全部" },
];

const splitList = (value: string): string[] => [
  ...new Set(value.split(/[,，、\s]+/).map((item) => item.trim()).filter(Boolean)),
];

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export default function AdminPlaybooksPage() {
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();

  const [tab, setTab] = useState<TabKey>("pending");
  const [selected, setSelected] = useState<PlaybookInfo | null>(null);
  const [editing, setEditing] = useState(false);
  const [product, setProduct] = useState("");
  const [category, setCategory] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [errorCodesText, setErrorCodesText] = useState("");
  const [mode, setMode] = useState<"new" | "replace">("new");
  const [replaceTarget, setReplaceTarget] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<{ filename: string; text: string } | null>(null);

  const allQuery = useQuery({ queryKey: queryKeys.admin.playbooks, queryFn: () => apiClient.admin.playbooks() });
  const staleQuery = useQuery({
    queryKey: queryKeys.admin.stalePlaybooks,
    queryFn: () => apiClient.admin.stalePlaybooks(),
  });
  const taxonomyQuery = useQuery({
    queryKey: queryKeys.admin.taxonomy("all"),
    queryFn: () => apiClient.admin.taxonomy(),
  });
  const similarQuery = useQuery({
    queryKey: queryKeys.admin.similarPlaybooks(selected?.id ?? "none"),
    queryFn: () => apiClient.admin.similarPlaybooks(selected!.id),
    enabled: Boolean(selected),
  });

  const all = allQuery.data ?? [];
  const stale = staleQuery.data ?? [];
  const taxonomy = taxonomyQuery.data ?? [];
  const products = taxonomy.filter((item) => item.type === "product");
  const categories = taxonomy.filter((item) => item.type === "category");
  const productOptions = products.map((item: TaxonomyInfo) => ({ value: item.name, label: item.name }));
  if (product && !productOptions.some((option) => option.value === product)) {
    productOptions.push({ value: product, label: product });
  }
  const categoryOptions = categories.map((item: TaxonomyInfo) => ({ value: item.name, label: item.name }));
  if (category && !categoryOptions.some((option) => option.value === category)) {
    categoryOptions.push({ value: category, label: category });
  }
  const similar = similarQuery.data ?? [];

  const counts = useMemo(
    () => ({
      pending: all.filter((item) => item.status === "pending").length,
      published: all.filter((item) => item.status === "published").length,
      rejected: all.filter((item) => item.status === "rejected").length,
      offline: all.filter((item) => item.status === "offline").length,
      superseded: all.filter((item) => item.status === "superseded").length,
      stale: stale.length,
      all: all.length,
    }),
    [all, stale],
  );

  const items = useMemo(() => {
    if (tab === "stale") return stale;
    if (tab === "all") return all;
    return all.filter((item) => item.status === tab);
  }, [tab, all, stale]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.admin.playbooks });
    void queryClient.invalidateQueries({ queryKey: queryKeys.admin.stalePlaybooks });
    void queryClient.invalidateQueries({ queryKey: queryKeys.admin.knowledgeStats });
  };

  const open = (item: PlaybookInfo) => {
    setSelected(item);
    setEditing(false);
    setProduct(item.product ?? "");
    setCategory(item.category ?? "");
    setTagsText(item.tags.join(", "));
    setErrorCodesText(item.errorCodes.join(", "));
    setMode("new");
    setReplaceTarget(null);
    setNote("");
  };

  const updateMutation = useMutation({
    mutationFn: ({ id, values }: { id: string; values: Parameters<typeof apiClient.admin.updatePlaybook>[1] }) =>
      apiClient.admin.updatePlaybook(id, values),
    onSuccess: (updated) => {
      setSelected(updated);
      setEditing(false);
      invalidate();
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.similarPlaybooks(updated.id) });
      toast.success("方案内容已保存");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const publishMutation = useMutation({
    mutationFn: () => {
      if (!selected) throw new Error("未选择提交");
      if (!product.trim() || !category.trim()) throw new Error("归档前必须填写产品/业务线和问题类型。");
      if (mode === "replace" && !replaceTarget) throw new Error("请先在相似历史中选择要替代的方案。");
      return apiClient.admin.publishPlaybook(selected.id, {
        mode,
        supersedesId: mode === "replace" ? replaceTarget : null,
        product: product.trim(),
        category: category.trim(),
        tags: splitList(tagsText),
        errorCodes: splitList(errorCodesText),
        note: note.trim() || undefined,
      });
    },
    onSuccess: () => {
      setSelected(null);
      invalidate();
      toast.success("已发布");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const reviewMutation = useMutation({
    mutationFn: ({ action }: { action: "reject" | "offline" }) => {
      if (!selected) throw new Error("未选择提交");
      if (action === "reject" && !note.trim()) throw new Error("驳回时需要填写审核意见。");
      return apiClient.admin.reviewPlaybook(selected.id, action, action === "reject" ? note.trim() : undefined);
    },
    onSuccess: (_result, variables) => {
      setSelected(null);
      setNote("");
      invalidate();
      toast.success(variables.action === "reject" ? "已驳回" : "已下架");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const verifyMutation = useMutation({
    mutationFn: () => {
      if (!selected) throw new Error("未选择提交");
      return apiClient.admin.verifyPlaybook(selected.id);
    },
    onSuccess: (updated) => {
      setSelected(updated);
      invalidate();
      toast.success("已确认仍有效");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const offline = async () => {
    const ok = await confirm({
      title: "下架这条方案？",
      description: "下架后成员检索不到，但记录保留，可重新审核发布。",
      confirmLabel: "下架",
      destructive: true,
    });
    if (ok) reviewMutation.mutate({ action: "offline" });
  };

  const previewUpload = async (id: string, filename: string) => {
    try {
      const response = await fetch(apiClient.uploadContentUrl(id), { credentials: "include" });
      if (!response.ok) throw new Error(`预览失败：HTTP ${response.status}`);
      setPreview({ filename, text: (await response.text()).slice(0, 8000) });
    } catch (error) {
      toast.error(errorText(error));
    }
  };

  return (
    <div className="grid gap-4">
      <header className="flex flex-wrap items-center gap-2">
        <div>
          <h1 className="text-lg font-semibold">知识审核</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            审核成员提交的排查方案：补全归类、判断是否需要替代历史版本，然后发布或驳回。
          </p>
        </div>
        {counts.pending > 0 && (
          <Badge variant="warning" className="ml-auto">
            {counts.pending} 条待审核
          </Badge>
        )}
      </header>

      <div className="grid gap-4 xl:grid-cols-[280px_minmax(0,1fr)_330px]">
        <Card className="flex min-h-80 min-w-0 max-h-[calc(100dvh-8.5rem)] flex-col">
          <div className="flex flex-wrap gap-1 border-b border-border p-2.5">
            {TABS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={cn(
                  "rounded-md px-2 py-1 text-xs transition-colors",
                  tab === item.key
                    ? "bg-primary font-medium text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted",
                )}
              >
                {item.label}
                <span className="ml-1 opacity-70">{counts[item.key]}</span>
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {allQuery.isLoading ? (
              <div className="grid gap-2 p-1.5">
                {[0, 1, 2, 3].map((key) => (
                  <Skeleton key={key} className="h-11 w-full" />
                ))}
              </div>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => open(item)}
                  className={cn(
                    "block w-full rounded-md px-2.5 py-2 text-left transition-colors hover:bg-muted",
                    selected?.id === item.id && "bg-muted",
                  )}
                >
                  <div className="truncate text-[13px] font-medium">{item.title}</div>
                  <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                    <span className="truncate">
                      {item.product ?? "未分类"} · {item.category ?? "未分类"}
                    </span>
                    <span className="ml-auto shrink-0">{formatRelativeTime(item.updatedAt)}</span>
                  </div>
                </button>
              ))
            )}
            {!allQuery.isLoading && items.length === 0 && (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">此分类暂无提交。</p>
            )}
          </div>
        </Card>

        <Card className="min-h-80 min-w-0 overflow-x-hidden p-5">
          {!selected ? (
            <EmptyState
              icon={<ShieldCheck className="size-5" />}
              title="从左侧选择一条提交"
              description="选中后可以查看问题原文、证据附件与 AI 方案，并在右侧完成归档发布。"
            />
          ) : (
            <div className="grid gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-medium">提交详情</h2>
                <Badge variant="secondary">提交人 {selected.createdBy ?? "—"}</Badge>
                {selected.status === "pending" && !editing && (
                  <Button variant="outline" size="sm" className="ml-auto" onClick={() => setEditing(true)}>
                    <Pencil />
                    编辑方案
                  </Button>
                )}
              </div>

              <div className="grid gap-1 text-[11px] text-muted-foreground">
                <span>来源会话：{selected.sourceSessionId ?? "—"}</span>
                <span>
                  最后确认：{selected.lastVerifiedAt ? formatDateTime(selected.lastVerifiedAt) : "未确认"} · 使用{" "}
                  {selected.usageCount} 次 · 有帮助 {selected.helpfulCount} / 没帮助 {selected.notHelpfulCount}
                </span>
              </div>

              <div>
                <h3 className="text-xs font-medium text-muted-foreground">问题原文</h3>
                <p className="mt-1 whitespace-pre-wrap rounded-md bg-muted/60 px-3 py-2 text-sm [overflow-wrap:anywhere]">
                  {selected.evidence?.problemText || selected.symptom || "（旧提交没有证据包）"}
                </p>
              </div>

              {selected.evidence && selected.evidence.uploads.length > 0 && (
                <div className="grid gap-2">
                  <h3 className="text-xs font-medium text-muted-foreground">证据附件</h3>
                  <div className="flex flex-wrap gap-2">
                    {selected.evidence.uploads.map((upload) => (
                      <div key={upload.id} className="w-48 rounded-md border border-border p-2 text-xs">
                        {upload.kind === "image" ? (
                          <a href={apiClient.uploadContentUrl(upload.id)} target="_blank" rel="noreferrer">
                            <img
                              src={apiClient.uploadContentUrl(upload.id)}
                              alt={upload.filename}
                              className="h-24 w-full rounded object-cover"
                            />
                          </a>
                        ) : (
                          <div className="flex h-24 items-center justify-center rounded bg-muted">
                            <FileText className="size-6 text-muted-foreground" />
                          </div>
                        )}
                        <div className="mt-1.5 break-all text-[11px]">{upload.filename}</div>
                        <div className="mt-1.5 flex gap-1.5">
                          {upload.kind !== "image" && (
                            <Button variant="outline" size="sm" className="h-6 px-1.5 text-[11px]" onClick={() => void previewUpload(upload.id, upload.filename)}>
                              <Eye />
                              预览
                            </Button>
                          )}
                          <Button asChild variant="outline" size="sm" className="h-6 px-1.5 text-[11px]">
                            <a href={apiClient.uploadContentUrl(upload.id)} download>
                              <Download />
                              下载
                            </a>
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="border-t border-border pt-4">
                {editing ? (
                  <PlaybookForm
                    initial={selected}
                    submitLabel="保存方案内容"
                    busy={updateMutation.isPending}
                    onSubmit={(values) => updateMutation.mutate({ id: selected.id, values })}
                    onCancel={() => setEditing(false)}
                  />
                ) : (
                  <PlaybookDetail playbook={selected} />
                )}
              </div>
            </div>
          )}
        </Card>

        <Card className="h-fit min-w-0 overflow-x-hidden p-4">
          {!selected ? (
            <p className="py-6 text-center text-xs text-muted-foreground">选择提交后可补全归类并发布。</p>
          ) : (
            <div className="grid gap-3">
              <h2 className="text-sm font-medium">归档与审核</h2>

              <div className="grid gap-1.5">
                <Label>产品/业务线 *</Label>
                <Combobox
                  value={product}
                  onChange={setProduct}
                  options={productOptions}
                  placeholder="选择产品/业务线"
                  allowClear
                />
              </div>

              <div className="grid gap-1.5">
                <Label>问题类型 *</Label>
                <Combobox
                  value={category}
                  onChange={setCategory}
                  options={categoryOptions}
                  placeholder="选择问题类型"
                  allowClear
                />
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="review-tags">标签（逗号分隔）</Label>
                <Input id="review-tags" value={tagsText} onChange={(event) => setTagsText(event.target.value)} />
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="review-errors">错误码（逗号分隔）</Label>
                <Input
                  id="review-errors"
                  value={errorCodesText}
                  onChange={(event) => setErrorCodesText(event.target.value)}
                />
              </div>

              <div className="grid gap-2 border-t border-border pt-3">
                <div className="flex items-center gap-2">
                  <h3 className="text-xs font-medium">相似历史</h3>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto h-6 px-1.5 text-[11px]"
                    onClick={() => {
                      setMode("new");
                      setReplaceTarget(null);
                    }}
                  >
                    改为新建
                  </Button>
                </div>
                {similarQuery.isLoading && <Skeleton className="h-10 w-full" />}
                {!similarQuery.isLoading && similar.length === 0 && (
                  <p className="text-[11px] text-muted-foreground">暂无相似历史。</p>
                )}
                {similar.map((match: KnowledgeSimilarMatch) => (
                  <button
                    key={match.playbook.id}
                    type="button"
                    onClick={() => {
                      setMode("replace");
                      setReplaceTarget(match.playbook.id);
                    }}
                    className={cn(
                      "w-full min-w-0 rounded-md border px-2 py-1.5 text-left text-xs transition-colors",
                      replaceTarget === match.playbook.id
                        ? "border-foreground/40 bg-muted"
                        : "border-border hover:bg-muted/60",
                    )}
                  >
                    <div className="truncate font-medium">{match.playbook.title}</div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {match.playbook.product ?? "未分类"} · v{match.playbook.version}
                    </div>
                    {match.matchedKeywords.length > 0 && (
                      <div className="mt-0.5 text-[11px] text-warning">命中：{match.matchedKeywords.join(" / ")}</div>
                    )}
                  </button>
                ))}
                {mode === "replace" && replaceTarget && (
                  <p className="text-[11px] text-warning">发布后将替代选中的历史方案，旧版本对成员隐藏。</p>
                )}
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="review-note">审核意见（驳回时必填）</Label>
                <Textarea
                  id="review-note"
                  className="min-h-14"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </div>

              <div className="grid gap-1.5">
                {selected.status === "pending" && (
                  <Button disabled={publishMutation.isPending} onClick={() => publishMutation.mutate()}>
                    <CheckCircle2 />
                    {mode === "replace" ? "替代选中历史并发布" : "发布为新知识"}
                  </Button>
                )}
                {selected.status === "pending" && (
                  <Button
                    variant="outline"
                    disabled={reviewMutation.isPending}
                    onClick={() => reviewMutation.mutate({ action: "reject" })}
                  >
                    驳回
                  </Button>
                )}
                {selected.status === "published" && (
                  <>
                    <Button disabled={verifyMutation.isPending} onClick={() => verifyMutation.mutate()}>
                      <CheckCircle2 />
                      确认仍有效
                    </Button>
                    <Button variant="destructive" disabled={reviewMutation.isPending} onClick={() => void offline()}>
                      下架
                    </Button>
                  </>
                )}
                {selected.status !== "pending" && selected.status !== "published" && (
                  <p className="text-xs text-muted-foreground">当前状态没有可执行操作。</p>
                )}
              </div>
            </div>
          )}
        </Card>
      </div>

      <Dialog open={Boolean(preview)} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{preview?.filename}</DialogTitle>
          </DialogHeader>
          <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 font-mono text-xs">
            {preview?.text}
          </pre>
        </DialogContent>
      </Dialog>

      {dialog}
    </div>
  );
}
