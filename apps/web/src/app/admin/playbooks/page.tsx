"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronDown,
  Download,
  Eye,
  FileText,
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
import { KnowledgeListItem } from "../../../components/knowledge/knowledge-list-item.tsx";
import { TYPE_OPTIONS } from "../../../components/knowledge/labels.ts";
import { PlaybookDetail } from "../../../components/knowledge/playbook-detail.tsx";
import { PlaybookStatusBadge } from "../../../components/knowledge/status-badge.tsx";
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
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<PlaybookInfo | null>(null);
  const [editing, setEditing] = useState(false);
  const [metaPanelOpen, setMetaPanelOpen] = useState(true);
  const [similarOpen, setSimilarOpen] = useState(true);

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
    const base = tab === "stale" ? stale : tab === "all" ? all : all.filter((item) => item.status === tab);
    const keyword = filter.trim().toLowerCase();
    if (!keyword) return base;
    return base.filter((item) =>
      [item.title, item.product ?? "", item.category ?? "", ...item.tags, ...item.errorCodes, item.sourceTitle ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(keyword),
    );
  }, [tab, all, stale, filter]);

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
    // Pending entries need the panel open to publish; published ones usually just
    // need the document, so keep it collapsed.
    setMetaPanelOpen(item.status === "pending");
    setSimilarOpen(true);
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
    mutationFn: ({ action }: { action: "reject" | "offline" }) => {
      if (!selected) throw new Error("未选择条目");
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
    const ok = await confirm({
      title: "下架这条知识？",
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
    <div className="grid gap-3">
      <header className="flex flex-wrap items-end justify-between gap-2">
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

      <div className="grid items-start gap-3 xl:grid-cols-[340px_minmax(0,1fr)]">
        <Card className="flex max-h-[calc(100dvh-7rem)] min-w-0 flex-col p-2">
          <div className="flex gap-1 overflow-x-auto border-b border-border pb-2">
            {TABS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={cn(
                  "shrink-0 rounded-md px-2 py-1 text-xs transition-colors",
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

          <div className="relative my-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="过滤标题 / 产品 / 标签 / 错误码"
              className="h-8 pl-7 text-xs"
            />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {allQuery.isLoading ? (
              <div className="grid gap-2 p-1">
                {[0, 1, 2, 3].map((key) => (
                  <Skeleton key={key} className="h-14 w-full" />
                ))}
              </div>
            ) : (
              items.map((item) => (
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
            {!allQuery.isLoading && items.length === 0 && (
              <p className="px-2 py-8 text-center text-xs text-muted-foreground">
                {filter ? "没有匹配的条目。" : "此分类暂无条目。"}
              </p>
            )}
          </div>
        </Card>

        <div className="min-w-0">
          {!selected ? (
            <Card className="min-h-80 p-5">
              <EmptyState
                icon={<ShieldCheck className="size-5" />}
                title="从左侧选择一条条目"
                description="选中后可查看原文与证据、校对元数据，并完成发布、驳回、下架或复审。"
              />
            </Card>
          ) : (
            <div className="grid gap-3">
              {/* Action bar sits at the top so decisions never scroll out of reach. */}
              <Card className="p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <PlaybookStatusBadge status={selected.status} />
                  <span className="truncate text-xs text-muted-foreground">提交人 {selected.createdBy ?? "—"}</span>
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
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 border-t border-border pt-2 text-[11px] text-muted-foreground">
                  <span>来源会话：{selected.sourceSessionId ?? "—"}</span>
                  <span>最后确认：{selected.lastVerifiedAt ? formatDateTime(selected.lastVerifiedAt) : "未确认"}</span>
                  <span>使用 {selected.usageCount} 次</span>
                  <span>
                    有帮助 {selected.helpfulCount} / 没帮助 {selected.notHelpfulCount}
                  </span>
                </div>
              </Card>

              {/* Classification + metadata. Collapsed for published entries so the
                  document gets the full column width. */}
              <Card className="p-0">
                <button
                  type="button"
                  onClick={() => setMetaPanelOpen((current) => !current)}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left"
                >
                  <span className="text-xs font-medium">归档信息与元数据</span>
                  {selected.origin === "dingtalk" && !selected.metadataVerified && (
                    <span className="rounded-sm bg-warning/10 px-1 py-px text-[11px] text-warning">未校对</span>
                  )}
                  <ChevronDown
                    className={cn(
                      "ml-auto size-4 text-muted-foreground transition-transform",
                      metaPanelOpen && "rotate-180",
                    )}
                  />
                </button>

                {metaPanelOpen && (
                  <div className="grid gap-3 border-t border-border p-3">
                    <div className="grid gap-2 sm:grid-cols-2">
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
                      <div className="grid gap-1 sm:col-span-2">
                        <Label htmlFor="review-tags">标签 / 强标识符（逗号分隔）</Label>
                        <Input
                          id="review-tags"
                          value={tagsText}
                          onChange={(event) => setTagsText(event.target.value)}
                          placeholder="表名、配置项编码、存储过程名、窗口名…"
                        />
                      </div>
                    </div>

                    <label className="flex items-start gap-2 rounded-md border border-border px-2.5 py-2">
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

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={metadataMutation.isPending}
                        onClick={() => metadataMutation.mutate()}
                      >
                        保存元数据
                      </Button>
                      <span className="text-[11px] text-muted-foreground">元数据只影响检索排序，不改动正文。</span>
                    </div>

                    {selected.status === "pending" && (
                      <div className="grid gap-1 border-t border-border pt-3">
                        <Label htmlFor="review-note">审核意见（驳回时必填）</Label>
                        <Textarea
                          id="review-note"
                          className="min-h-14"
                          value={note}
                          onChange={(event) => setNote(event.target.value)}
                        />
                      </div>
                    )}
                  </div>
                )}
              </Card>

              {/* 提交时的原始描述。审核时先看「用户到底说了什么」，再看方案。 */}
              {(selected.evidence?.problemText || (selected.origin === "session" && selected.symptom)) && (
                <Card className="p-3">
                  <h3 className="text-xs font-medium text-muted-foreground">问题原文（提交时）</h3>
                  <p className="mt-1 whitespace-pre-wrap rounded-md bg-muted/60 px-3 py-2 text-sm [overflow-wrap:anywhere]">
                    {selected.evidence?.problemText || selected.symptom}
                  </p>
                </Card>
              )}

              {/* 相似历史 / 合并：独立区块，任何状态都可见。待审核的可以选一条替代，
                  已发布的点进去对比（不能自我替代）。 */}
              <Card className="p-0">
                <button
                  type="button"
                  onClick={() => setSimilarOpen((current) => !current)}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left"
                >
                  <span className="text-xs font-medium">相似历史</span>
                  <Badge variant="secondary">{similar.length}</Badge>
                  {similarQuery.isLoading && <Loader2 className="size-3 animate-spin text-muted-foreground" />}
                  {mode === "replace" && replaceTarget && <span className="text-[11px] text-warning">已选替代</span>}
                  <ChevronDown
                    className={cn(
                      "ml-auto size-4 text-muted-foreground transition-transform",
                      similarOpen && "rotate-180",
                    )}
                  />
                </button>

                {similarOpen && (
                  <div className="grid gap-2 border-t border-border p-3">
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
                )}
              </Card>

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
                  <PlaybookDetail playbook={selected} />
                )}
              </Card>

              {selected.evidence ? (
                <Card className="p-4">
                  <h3 className="mb-2 text-xs font-medium text-muted-foreground">
                    证据附件{selected.evidence.uploads.length > 0 ? `（${selected.evidence.uploads.length}）` : ""}
                  </h3>
                  {selected.evidence.uploads.length === 0 && (
                    <p className="text-[11px] text-muted-foreground">（这条提交没有附件）</p>
                  )}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    {selected.evidence.uploads.map((upload) => (
                      <div key={upload.id} className="rounded-md border border-border p-2">
                        {upload.kind === "image" ? (
                          // Click-through to the original: error screenshots are
                          // unreadable as cropped thumbnails.
                          <a
                            href={apiClient.uploadContentUrl(upload.id)}
                            target="_blank"
                            rel="noreferrer"
                            className="block"
                            title="点击查看原图"
                          >
                            <img
                              src={apiClient.uploadContentUrl(upload.id)}
                              alt={upload.filename}
                              className="max-h-40 w-full rounded bg-muted object-contain"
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
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-6 px-1.5 text-[11px]"
                              onClick={() => void previewUpload(upload.id, upload.filename)}
                            >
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

                  {selected.evidence.keyMessages && selected.evidence.keyMessages.length > 0 && (
                    <details className="mt-3 border-t border-border pt-2">
                      <summary className="cursor-pointer text-[11px] text-muted-foreground">
                        关键对话摘要（{selected.evidence.keyMessages.length}）
                      </summary>
                      <div className="mt-2 grid gap-1.5 text-[11px]">
                        {selected.evidence.keyMessages.map((message, index) => (
                          <div key={index} className="[overflow-wrap:anywhere]">
                            <span className="text-muted-foreground">{message.role}：</span>
                            {message.excerpt}
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </Card>
              ) : selected.origin === "session" ? (
                <Card className="p-3">
                  <p className="text-[11px] text-muted-foreground">（旧提交没有证据包）</p>
                </Card>
              ) : null}

              {selected.origin === "dingtalk" && (
                <p className="flex items-start gap-1.5 px-1 text-[11px] text-muted-foreground">
                  <Sparkles className="mt-0.5 size-3 shrink-0" />
                  <span>
                    该条目由钉钉文档导入：正文与图片按原文保留，
                    <strong className="font-medium text-foreground">不支持在此处编辑正文</strong>。若要修改正文，请改归档
                    Markdown 后用 <code className="font-mono">scripts/import-knowledge.mjs</code> 重新导入（幂等，会覆盖本条）。
                    元数据由 AI 生成，建议核对标签与错误码后勾选「已校对」。
                  </span>
                </p>
              )}
            </div>
          )}
        </div>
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
