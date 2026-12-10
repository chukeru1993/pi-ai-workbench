"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FilePenLine,
  GitCompare,
  Loader2,
  Pencil,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import type { KnowledgeSimilarMatch, PlaybookInfo, TaxonomyInfo } from "@workbench/shared";
import { apiClient } from "../../../lib/api.ts";
import { formatDateTime } from "../../../lib/format.ts";
import { queryKeys } from "../../../lib/query.ts";
import { cn } from "../../../lib/utils.ts";
import { PlaybookForm } from "../../../components/PlaybookForm.tsx";
import { KnowledgeEditorDialog } from "../../../components/knowledge/knowledge-editor-dialog.tsx";
import { KnowledgeListItem } from "../../../components/knowledge/knowledge-list-item.tsx";
import { TYPE_OPTIONS } from "../../../components/knowledge/labels.ts";
import { PlaybookDetail } from "../../../components/knowledge/playbook-detail.tsx";
import { PlaybookStatusBadge } from "../../../components/knowledge/status-badge.tsx";
import { Badge } from "../../../components/ui/badge.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Card } from "../../../components/ui/card.tsx";
import { Combobox } from "../../../components/ui/combobox.tsx";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../../components/ui/dialog.tsx";
import { EmptyState } from "../../../components/ui/empty-state.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { Skeleton } from "../../../components/ui/skeleton.tsx";
import { Textarea } from "../../../components/ui/textarea.tsx";

type TabKey = "pending" | "published" | "rejected" | "offline" | "superseded" | "stale" | "unverified" | "verified" | "all";
type DetailTab = "body" | "similar" | "archive";

/** Flattened text lines of an entry, used for the version-chain diff. */
function versionLines(playbook: PlaybookInfo): string[] {
  if (playbook.origin === "dingtalk" && playbook.bodyMd) {
    return playbook.bodyMd.replace(/\r\n/g, "\n").split("\n").slice(0, 2000);
  }
  const lines: string[] = [];
  const push = (label: string, value?: string | null) => {
    if (!value?.trim()) return;
    lines.push(`【${label}】`);
    lines.push(...value.replace(/\r\n/g, "\n").split("\n"));
  };
  push("适用范围", playbook.scope);
  push("问题现象", playbook.symptom);
  push("根因分析", playbook.rootCause);
  if (playbook.steps.length > 0) {
    lines.push("【排查步骤】");
    playbook.steps.forEach((step, index) => lines.push(`${index + 1}. ${step}`));
  }
  push("解决方案", playbook.solution);
  push("相关 SQL/命令", playbook.commands);
  push("注意事项", playbook.notes);
  return lines.slice(0, 2000);
}

type DiffRow = { type: "same" | "del" | "add"; text: string };

/** Line-level LCS diff (old → new). Bodies are capped at 2000 lines upstream. */
function diffLines(oldLines: string[], newLines: string[]): DiffRow[] {
  const n = oldLines.length;
  const m = newLines.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i][j] = oldLines[i] === newLines[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      rows.push({ type: "same", text: oldLines[i] });
      i += 1;
      j += 1;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      rows.push({ type: "del", text: oldLines[i] });
      i += 1;
    } else {
      rows.push({ type: "add", text: newLines[j] });
      j += 1;
    }
  }
  while (i < n) {
    rows.push({ type: "del", text: oldLines[i] });
    i += 1;
  }
  while (j < m) {
    rows.push({ type: "add", text: newLines[j] });
    j += 1;
  }
  return rows;
}

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "pending", label: "待审核" },
  { key: "published", label: "已发布" },
  { key: "rejected", label: "已驳回" },
  { key: "offline", label: "已下架" },
  { key: "superseded", label: "已替代" },
  { key: "stale", label: "待复审" },
  { key: "unverified", label: "待校对" },
  { key: "verified", label: "已校对" },
  { key: "all", label: "全部" },
];

const PAGE_SIZE = 8;

const splitList = (value: string): string[] => [
  ...new Set(value.split(/[,，、\s]+/).map((item) => item.trim()).filter(Boolean)),
];

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export default function AdminPlaybooksPage() {
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<TabKey>("pending");
  const [filter, setFilter] = useState("");
  const [debouncedFilter, setDebouncedFilter] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<PlaybookInfo | null>(null);
  const [editing, setEditing] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);

  const [type, setType] = useState<string>("");
  const [product, setProduct] = useState("");
  const [category, setCategory] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [errorCodesText, setErrorCodesText] = useState("");
  const [verified, setVerified] = useState(false);
  const [mode, setMode] = useState<"new" | "replace">("new");
  const [replaceTarget, setReplaceTarget] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<{ filename: string; text: string } | null>(null);
  /** Review detail tabs: document / similar history / archive & metadata. */
  const [detailTab, setDetailTab] = useState<DetailTab>("body");
  const [offlineOpen, setOfflineOpen] = useState(false);
  const [offlineReason, setOfflineReason] = useState("");
  const [compareOpen, setCompareOpen] = useState(false);

  const predecessorQuery = useQuery({
    queryKey: ["playbookCompare", selected?.supersedesId ?? "none"],
    queryFn: () => apiClient.playbooks.get(selected!.supersedesId as string),
    enabled: compareOpen && Boolean(selected?.supersedesId),
  });

  const allQuery = useQuery({ queryKey: queryKeys.admin.playbooks, queryFn: () => apiClient.admin.playbooks() });
  const staleQuery = useQuery({
    queryKey: queryKeys.admin.stalePlaybooks,
    queryFn: () => apiClient.admin.stalePlaybooks(),
  });
  const taxonomyQuery = useQuery({
    queryKey: queryKeys.admin.taxonomy("all"),
    queryFn: () => apiClient.admin.taxonomy(),
  });
  const usersQuery = useQuery({ queryKey: queryKeys.admin.users, queryFn: () => apiClient.admin.users() });
  const adminSearchQuery = useQuery({
    queryKey: ["admin", "playbookSearch", debouncedFilter],
    queryFn: () => apiClient.admin.searchPlaybooks({ q: debouncedFilter, limit: 500 }),
    enabled: Boolean(debouncedFilter),
  });

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedFilter(filter.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [filter]);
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
  const userNames = useMemo(
    () => new Map((usersQuery.data ?? []).map((user) => [user.id, user.displayName || user.username])),
    [usersQuery.data],
  );
  const searchRank = useMemo(
    () => new Map((adminSearchQuery.data?.hits ?? []).map((hit, index) => [hit.id, index] as const)),
    [adminSearchQuery.data],
  );
  const searching = Boolean(debouncedFilter) && adminSearchQuery.isFetching;
  const submitterName = (id: string | null) => {
    if (!id) return "—";
    const name = userNames.get(id);
    if (name) return name;
    return usersQuery.isLoading ? "加载中…" : "未知用户";
  };

  const counts = useMemo(
    () => ({
      pending: all.filter((item) => item.status === "pending").length,
      published: all.filter((item) => item.status === "published").length,
      rejected: all.filter((item) => item.status === "rejected").length,
      offline: all.filter((item) => item.status === "offline").length,
      superseded: all.filter((item) => item.status === "superseded").length,
      stale: stale.length,
      unverified: all.filter((item) => !item.metadataVerified).length,
      verified: all.filter((item) => item.metadataVerified).length,
      all: all.length,
    }),
    [all, stale],
  );

  const items = useMemo(() => {
    const base =
      tab === "stale"
        ? stale
        : tab === "unverified"
          ? all.filter((item) => !item.metadataVerified)
          : tab === "verified"
            ? all.filter((item) => item.metadataVerified)
            : tab === "all"
              ? all
              : all.filter((item) => item.status === tab);
    if (!debouncedFilter) return base;
    return base
      .filter((item) => searchRank.has(item.id))
      .sort((left, right) => (searchRank.get(left.id) ?? 0) - (searchRank.get(right.id) ?? 0));
  }, [tab, all, stale, debouncedFilter, searchRank]);

  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages - 1);
  const pagedItems = items.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.admin.playbooks });
    void queryClient.invalidateQueries({ queryKey: queryKeys.admin.stalePlaybooks });
    void queryClient.invalidateQueries({ queryKey: queryKeys.admin.knowledgeStats });
    void queryClient.invalidateQueries({ queryKey: ["playbooks"] });
  };

  const open = (item: PlaybookInfo) => {
    setSelected(item);
    setEditing(false);
    setType(item.type);
    setProduct(item.product ?? "");
    setCategory(item.category ?? "");
    setTagsText(item.tags.join(", "));
    setErrorCodesText(item.errorCodes.join(", "));
    setVerified(item.metadataVerified);
    setMode("new");
    setReplaceTarget(null);
    setNote("");
    setDetailTab("body");
    setCompareOpen(false);
    setOfflineOpen(false);
  };

  /** Only unpublished entries can supersede an existing one. */
  const canSupersede = selected?.status === "pending" || selected?.status === "rejected";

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

  const metadataMutation = useMutation({
    mutationFn: () => {
      if (!selected) throw new Error("未选择条目");
      return apiClient.admin.updatePlaybookMetadata(selected.id, {
        type: type || undefined,
        product,
        category,
        tags: splitList(tagsText),
        errorCodes: splitList(errorCodesText),
        metadataVerified: verified,
      });
    },
    onSuccess: (updated) => {
      setSelected(updated);
      invalidate();
      toast.success(verified ? "元数据已保存，并标记为已校对" : "元数据已保存");
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const publishMutation = useMutation({
    mutationFn: () => {
      if (!selected) throw new Error("未选择条目");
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
    mutationFn: ({ action, reason }: { action: "reject" | "offline"; reason?: string }) => {
      if (!selected) throw new Error("未选择条目");
      if (action === "reject" && !note.trim()) throw new Error("驳回时需要填写审核意见。");
      const noteText = action === "reject" ? note.trim() : reason;
      return apiClient.admin.reviewPlaybook(selected.id, action, noteText || undefined);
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
      if (!selected) throw new Error("未选择条目");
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
    // 下架原因可选填写；原因写入 reviewNote，重新审核时可见。
    setOfflineReason("");
    setOfflineOpen(true);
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
    <div className="flex flex-col gap-3 xl:h-[calc(100dvh-6rem)]">
      <header className="flex shrink-0 flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold">知识审核</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            审核成员提交的排查方案、校对导入条目的元数据，然后发布、驳回或下架。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>
            已发布 <span className="font-medium text-foreground">{counts.published}</span>
          </span>
          <span>·</span>
          <span>
            待复审 <span className="font-medium text-foreground">{counts.stale}</span>
          </span>
          {counts.pending > 0 && <Badge variant="warning">{counts.pending} 条待审核</Badge>}
        </div>
      </header>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[400px_minmax(0,1fr)]">
        <Card className="flex min-h-0 min-w-0 flex-col p-2">
          <div className="flex flex-wrap gap-1 border-b border-border pb-2">
            {TABS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setTab(item.key);
                  setPage(0);
                }}
                className={cn(
                  "rounded-md border px-2 py-1 text-xs transition-colors",
                  tab === item.key
                    ? "border-primary bg-primary font-medium text-primary-foreground"
                    : "border-transparent text-muted-foreground hover:bg-muted",
                )}
              >
                {item.label}
                <span className="ml-1 opacity-70">{counts[item.key]}</span>
              </button>
            ))}
          </div>

          <div className="relative my-1.5">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                setPage(0);
              }}
              placeholder="搜索标题、关键字、错误码、配置项编码、表名…"
              className="h-9 pl-8 pr-8 text-sm"
            />
            {searching && (
              <Loader2 className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
            )}
          </div>

          <div key={`${tab}-${debouncedFilter}-${currentPage}`} className="min-h-0 flex-1 overflow-y-auto">
            {allQuery.isLoading || searching ? (
              <div className="grid gap-2 p-1">
                {[0, 1, 2, 3].map((key) => (
                  <Skeleton key={key} className="h-14 w-full" />
                ))}
              </div>
            ) : (
              pagedItems.map((item) => (
                <KnowledgeListItem
                  key={item.id}
                  title={item.title}
                  type={item.type}
                  origin={item.origin}
                  metadataVerified={item.metadataVerified}
                  product={item.product}
                  category={item.category}
                  updatedAt={item.updatedAt}
                  imageCount={item.images.length}
                  trailing={<PlaybookStatusBadge status={item.status} />}
                  active={selected?.id === item.id}
                  onSelect={() => open(item)}
                />
              ))
            )}
            {!allQuery.isLoading && !searching && items.length === 0 && (
              <p className="px-2 py-8 text-center text-xs text-muted-foreground">
                {debouncedFilter
                  ? adminSearchQuery.isError
                    ? "搜索失败，请稍后重试。"
                    : "没有匹配的条目。"
                  : "此分类暂无条目。"}
              </p>
            )}
          </div>

          {items.length > 0 && (
            <div className="mt-1 flex shrink-0 items-center justify-between border-t border-border px-1 pt-2 text-[11px] text-muted-foreground">
              <span>
                共 {items.length} 条 · 第 {currentPage + 1} / {totalPages} 页
              </span>
              <div className="flex gap-1">
                <Button
                  variant="outline"
                  size="icon"
                  className="size-7"
                  aria-label="上一页"
                  disabled={currentPage === 0}
                  onClick={() => setPage(currentPage - 1)}
                >
                  <ChevronLeft className="size-3.5" />
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  className="size-7"
                  aria-label="下一页"
                  disabled={currentPage >= totalPages - 1}
                  onClick={() => setPage(currentPage + 1)}
                >
                  <ChevronRight className="size-3.5" />
                </Button>
              </div>
            </div>
          )}
        </Card>

        <div className="flex min-h-0 min-w-0 flex-col">
          {!selected ? (
            <Card className="flex min-h-80 flex-1 items-center justify-center p-5 xl:min-h-0">
              <EmptyState
                icon={<ShieldCheck className="size-5" />}
                title="从左侧选择一条条目"
                description="选中后可查看原文与证据、校对元数据，并完成发布、驳回、下架或复审。"
              />
            </Card>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              {/* Action bar stays above the scrolling detail. */}
              <Card className="shrink-0 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <PlaybookStatusBadge status={selected.status} />
                  <span className="truncate text-xs text-muted-foreground">
                    v{selected.version} · 提交人 {submitterName(selected.createdBy)}
                  </span>
                  <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    {selected.status === "pending" && (
                      <>
                        <Button
                          size="sm"
                          disabled={publishMutation.isPending}
                          onClick={() => publishMutation.mutate()}
                        >
                          <CheckCircle2 />
                          {mode === "replace" ? "替代并发布" : "发布"}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={reviewMutation.isPending}
                          onClick={() => reviewMutation.mutate({ action: "reject" })}
                        >
                          驳回
                        </Button>
                      </>
                    )}
                    {selected.status === "published" && (
                      <>
                        <Button
                          size="sm"
                          disabled={verifyMutation.isPending}
                          onClick={() => verifyMutation.mutate()}
                        >
                          <CheckCircle2 />
                          确认仍有效
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={reviewMutation.isPending}
                          onClick={() => void offline()}
                        >
                          下架
                        </Button>
                      </>
                    )}
                    {selected.status === "offline" && (
                      <Button size="sm" disabled={publishMutation.isPending} onClick={() => publishMutation.mutate()}>
                        <CheckCircle2 />
                        重新发布
                      </Button>
                    )}
                    {selected.status !== "pending" && selected.origin !== "dingtalk" && (
                      <Button size="sm" variant="outline" onClick={() => setEditing(true)} disabled={editing}>
                        <Pencil />
                        编辑内容
                      </Button>
                    )}
                    {selected.supersedesId && (
                      <Button size="sm" variant="outline" onClick={() => setCompareOpen(true)}>
                        <GitCompare />
                        版本对比
                      </Button>
                    )}
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 border-t border-border pt-2 text-[11px] text-muted-foreground">
                  <span>最后确认：{selected.lastVerifiedAt ? formatDateTime(selected.lastVerifiedAt) : "未确认"}</span>
                  <span>使用 {selected.usageCount} 次</span>
                  <span>
                    有帮助 {selected.helpfulCount} / 没帮助 {selected.notHelpfulCount}
                  </span>
                </div>
              </Card>

              <div className="flex shrink-0 items-center gap-1 border-b border-border">
                {(
                  [
                    { key: "body" as DetailTab, label: "知识正文" },
                    { key: "similar" as DetailTab, label: `相似历史 (${similar.length})` },
                    { key: "archive" as DetailTab, label: "归档与元数据" },
                  ]
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setDetailTab(item.key)}
                    className={cn(
                      "-mb-px border-b-2 px-3 py-1.5 text-xs transition-colors",
                      detailTab === item.key
                        ? "border-primary font-medium text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div key={`${selected.id}-${detailTab}`} className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto pr-1">
                {detailTab === "archive" && (
              <>
              <Card className="p-4">
                  <h3 className="text-sm font-medium">检索元数据</h3>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">只影响检索排序，不改动正文。</p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                      <div className="grid gap-1">
                        <Label>内容类型</Label>
                        <Combobox value={type} onChange={setType} options={TYPE_OPTIONS} placeholder="选择类型" allowClear />
                      </div>
                      <div className="grid gap-1">
                        <Label>产品/业务线 *</Label>
                        <Combobox
                          value={product}
                          onChange={setProduct}
                          options={productOptions}
                          placeholder="选择产品/业务线"
                          allowClear
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label>问题类型 *</Label>
                        <Combobox
                          value={category}
                          onChange={setCategory}
                          options={categoryOptions}
                          placeholder="选择问题类型"
                          allowClear
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label htmlFor="review-errors">错误码（逗号分隔）</Label>
                        <Input
                          id="review-errors"
                          value={errorCodesText}
                          onChange={(event) => setErrorCodesText(event.target.value)}
                        />
                      </div>
                      <div className="grid gap-1 xl:col-span-2">
                        <Label htmlFor="review-tags">标签 / 强标识符（逗号分隔）</Label>
                        <Input
                          id="review-tags"
                          value={tagsText}
                          onChange={(event) => setTagsText(event.target.value)}
                          placeholder="表名、配置项编码、存储过程名、窗口名…"
                        />
                      </div>
                  </div>

                  <label className="mt-3 flex items-start gap-2.5 rounded-md border border-border px-3 py-2">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={verified}
                        onChange={(event) => setVerified(event.target.checked)}
                      />
                      <span className="grid gap-0.5">
                        <span className="text-xs font-medium">元数据已人工校对</span>
                        <span className="text-[11px] text-muted-foreground">
                          标记后该条目在检索结果中排序提升；AI 导入的初稿建议核对标签与错误码后再勾选。
                        </span>
                      </span>
                  </label>

                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                      <span className="mr-auto text-[11px] text-muted-foreground">元数据只影响检索排序，不改动正文。</span>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={metadataMutation.isPending}
                        onClick={() => metadataMutation.mutate()}
                      >
                        保存元数据
                      </Button>
                  </div>

                  {selected.status === "pending" && (
                      <div className="mt-3 grid gap-1 border-t border-border pt-3">
                        <Label htmlFor="review-note">审核意见（驳回时必填）</Label>
                        <Textarea
                          id="review-note"
                          className="min-h-14"
                          value={note}
                          onChange={(event) => setNote(event.target.value)}
                        />
                      </div>
                  )}
              </Card>

              <Card className="p-4">
                  <h3 className="text-sm font-medium">归档信息</h3>
                  <div className="mt-2 grid gap-x-8 gap-y-1.5 text-xs md:grid-cols-2">
                    {(
                      [
                        ["来源会话", selected.sourceSessionId ?? "—"],
                        ["提交人", submitterName(selected.createdBy)],
                        ["导入方式", selected.origin === "dingtalk" ? "钉钉文档导入" : "会话沉淀"],
                        ["来源标题", selected.sourceTitle ?? "（未记录）"],
                        ["创建时间", formatDateTime(selected.createdAt)],
                        ["发布时间", selected.publishedAt ? formatDateTime(selected.publishedAt) : "未发布"],
                        ["版本", `v${selected.version}`],
                        ["最后确认", selected.lastVerifiedAt ? formatDateTime(selected.lastVerifiedAt) : "未确认"],
                      ] as Array<[string, string]>
                    ).map(([label, value]) => (
                      <div key={label} className="flex min-w-0 items-center gap-2">
                        <span className="w-20 shrink-0 text-muted-foreground">{label}</span>
                        <span className="min-w-0 truncate font-mono text-[11px]" title={value}>
                          {value}
                        </span>
                      </div>
                    ))}
                  </div>

                  {selected.origin === "dingtalk" && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="outline" onClick={() => setEditorOpen(true)}>
                        <FilePenLine className="size-3.5" />
                        编辑正文
                      </Button>
                      <span className="text-[11px] text-muted-foreground">
                        整篇 Markdown 编辑：保存后正文与检索索引一并更新，图片可随正文补传。元数据由 AI 生成，建议核对后勾选「已校对」。
                      </span>
                    </div>
                  )}
              </Card>
              </>
              )}

              {detailTab === "similar" && (
              <>
              <Card className="p-0">
                  <div className="grid gap-2 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[11px] text-muted-foreground">
                        {canSupersede
                          ? "选中一条即「合并」：发布后替代它，旧版本对成员隐藏。"
                          : "只有「待审核 / 已驳回」的条目才能合并；这条已发布，点击只是打开对方做对比。"}
                      </p>
                      {canSupersede && mode === "replace" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="ml-auto h-6 px-1.5 text-[11px]"
                          onClick={() => {
                            setMode("new");
                            setReplaceTarget(null);
                          }}
                        >
                          取消合并，改为新建
                        </Button>
                      )}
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
                          if (canSupersede) {
                            setMode("replace");
                            setReplaceTarget(match.playbook.id);
                          } else {
                            open(match.playbook);
                          }
                        }}
                        className={cn(
                          "w-full min-w-0 rounded-md border px-2 py-1.5 text-left text-xs transition-colors",
                          replaceTarget === match.playbook.id
                            ? "border-foreground/40 bg-muted"
                            : "border-border hover:bg-muted/60",
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-medium">{match.playbook.title}</span>
                          {match.playbook.metadataVerified && (
                            <span
                              title="元数据已人工校对（在检索结果中排序更靠前）"
                              className="inline-flex shrink-0 items-center gap-0.5 rounded-sm bg-success/10 px-1 py-px text-[10px] text-success"
                            >
                              <CheckCircle2 className="size-2.5" />
                              已校对
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {match.playbook.product ?? "未分类"} · v{match.playbook.version} ·{" "}
                          {match.playbook.origin === "dingtalk" ? "历史导入" : "会话沉淀"}
                        </div>
                        {match.matchedKeywords.length > 0 && (
                          <div className="mt-0.5 text-[11px] text-warning">
                            命中：{match.matchedKeywords.join(" / ")}
                          </div>
                        )}
                      </button>
                    ))}
                    {mode === "replace" && replaceTarget && (
                      <p className="text-[11px] text-warning">发布后将替代选中的历史方案，旧版本对成员隐藏。</p>
                    )}
                  </div>
              </Card>
              </>
              )}

              {detailTab === "body" && (
              <Card className="min-w-0 overflow-x-hidden p-5">
                {editing ? (
                  <PlaybookForm
                    initial={selected}
                    submitLabel="保存方案内容"
                    busy={updateMutation.isPending}
                    onSubmit={(values) => updateMutation.mutate({ id: selected.id, values })}
                    onCancel={() => setEditing(false)}
                  />
                ) : (
                  <PlaybookDetail
                    playbook={selected}
                    showEvidence
                    onPreviewFile={(upload) => {
                      if (upload.kind !== "image") void previewUpload(upload.id, upload.filename);
                    }}
                  />
                )}
              </Card>
              )}
              </div>
            </div>
          )}
        </div>
      </div>

      {selected && (
        <KnowledgeEditorDialog
          playbookId={selected.id}
          title={selected.title}
          open={editorOpen}
          onOpenChange={setEditorOpen}
          onSaved={(playbook) => {
            setSelected(playbook);
            invalidate();
          }}
        />
      )}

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

      <Dialog open={compareOpen} onOpenChange={(open) => !open && setCompareOpen(false)}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>版本对比</DialogTitle>
            <DialogDescription>
              {predecessorQuery.data
                ? `当前 v${selected?.version} vs 被替代版本 v${predecessorQuery.data.version} · ${predecessorQuery.data.title}`
                : "正在加载被替代版本…"}
            </DialogDescription>
          </DialogHeader>
          {predecessorQuery.data && selected ? (
            <div className="max-h-[65vh] overflow-y-auto rounded-md border border-border font-mono text-[11px] leading-relaxed">
              {diffLines(versionLines(predecessorQuery.data), versionLines(selected)).map((row, index) =>
                row.type === "same" ? (
                  <div key={index} className="px-2 py-px text-muted-foreground">
                    <span className="mr-1 select-none opacity-50"> </span>
                    {row.text || " "}
                  </div>
                ) : row.type === "del" ? (
                  <div key={index} className="bg-destructive/10 px-2 py-px text-destructive">
                    <span className="mr-1 select-none">−</span>
                    {row.text || " "}
                  </div>
                ) : (
                  <div key={index} className="bg-success/10 px-2 py-px text-success">
                    <span className="mr-1 select-none">＋</span>
                    {row.text || " "}
                  </div>
                ),
              )}
            </div>
          ) : (
            <Skeleton className="h-40 w-full" />
          )}
          <p className="text-[11px] text-muted-foreground">
            红色 − 为被替代版本独有，绿色 ＋ 为当前版本新增；只读对比，不改动任何数据。
          </p>
        </DialogContent>
      </Dialog>

      <Dialog open={offlineOpen} onOpenChange={(open) => !open && setOfflineOpen(false)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>下架这条知识？</DialogTitle>
            <DialogDescription>下架后成员与 Agent 检索不到，记录保留，可重新审核发布。</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1">
            <Label htmlFor="offline-reason">下架原因（可选，写入审核备注）</Label>
            <Textarea
              id="offline-reason"
              className="min-h-16"
              value={offlineReason}
              onChange={(event) => setOfflineReason(event.target.value)}
              placeholder="例如：与 KB-xxxx 重复 / 方案已失效 / 元数据有误待重导"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setOfflineOpen(false)}>
              取消
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={reviewMutation.isPending}
              onClick={() => {
                reviewMutation.mutate({ action: "offline", reason: offlineReason.trim() || undefined });
                setOfflineOpen(false);
              }}
            >
              确认下架
            </Button>
          </div>
        </DialogContent>
      </Dialog>

    </div>
  );
}
