"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Loader2, Search, Sparkles } from "lucide-react";
import { toast } from "sonner";
import type { PlaybookInfo } from "@workbench/shared";
import { apiClient } from "../../lib/api.ts";
import { RequireAuth } from "../../lib/auth.tsx";
import { queryKeys } from "../../lib/query.ts";
import { cn } from "../../lib/utils.ts";
import { AppShell } from "../../components/layout/app-shell.tsx";
import { KnowledgeListItem } from "../../components/knowledge/knowledge-list-item.tsx";
import { TYPE_OPTIONS } from "../../components/knowledge/labels.ts";
import { PlaybookDetail } from "../../components/knowledge/playbook-detail.tsx";
import { PlaybookStatusBadge } from "../../components/knowledge/status-badge.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Card } from "../../components/ui/card.tsx";
import { Combobox } from "../../components/ui/combobox.tsx";
import { EmptyState } from "../../components/ui/empty-state.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";

const PAGE_SIZE = 20;

export default function KnowledgePage() {
  return (
    <RequireAuth>
      <AppShell>
        <Knowledge />
      </AppShell>
    </RequireAuth>
  );
}

type Tab = "search" | "mine";

function Knowledge() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("search");
  const [queryInput, setQueryInput] = useState("");
  const [params, setParams] = useState({ q: "", type: "", product: "", category: "" });
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const searchQuery = useQuery({
    queryKey: [...queryKeys.playbookSearch(params.q, params.product, params.category), params.type, limit],
    queryFn: () =>
      apiClient.playbooks.searchPage({
        q: params.q,
        type: params.type || undefined,
        product: params.product || undefined,
        category: params.category || undefined,
        limit,
      }),
  });
  const mineQuery = useQuery({ queryKey: queryKeys.myPlaybooks, queryFn: () => apiClient.playbooks.mine() });
  const taxonomyQuery = useQuery({ queryKey: queryKeys.taxonomy, queryFn: () => apiClient.taxonomy() });
  const detailQuery = useQuery({
    queryKey: queryKeys.playbook(selectedId ?? "none"),
    queryFn: () => apiClient.playbooks.get(selectedId as string),
    enabled: Boolean(selectedId),
  });

  useEffect(() => {
    setFeedbackMessage(null);
  }, [selectedId]);

  // A new filter set always restarts paging.
  useEffect(() => {
    setLimit(PAGE_SIZE);
  }, [params]);

  const products = useMemo(
    () => (taxonomyQuery.data ?? []).filter((item) => item.type === "product"),
    [taxonomyQuery.data],
  );
  const categories = useMemo(
    () => (taxonomyQuery.data ?? []).filter((item) => item.type === "category"),
    [taxonomyQuery.data],
  );

  const feedbackMutation = useMutation({
    mutationFn: ({ id, helpful }: { id: string; helpful: boolean }) => apiClient.playbooks.feedback(id, helpful),
    onSuccess: (result, variables) => {
      queryClient.setQueryData<PlaybookInfo>(queryKeys.playbook(variables.id), (current) =>
        current ? { ...current, ...result } : current,
      );
      setFeedbackMessage(
        variables.helpful ? "已记录：这条方案能解决问题" : "已记录：没有解决，建议继续排查或沉淀新方案",
      );
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
  });

  const hits = searchQuery.data?.hits ?? [];
  const total = searchQuery.data?.total ?? 0;
  const mine = mineQuery.data ?? [];
  const hasMore = total > hits.length;
  const filtersActive = Boolean(params.type || params.product || params.category);

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-6">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">知识库</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            团队沉淀与历史导入的排查经验；按错误码、配置项、表名或症状检索。
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span>
            共 <span className="font-medium text-foreground">{total}</span> 条可检索
          </span>
        </div>
      </header>

      <div className="mb-3 flex items-center gap-1 border-b border-border">
        {(
          [
            { key: "search" as Tab, label: "检索", count: total },
            { key: "mine" as Tab, label: "我的提交", count: mine.length },
          ]
        ).map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm transition-colors",
              tab === item.key
                ? "border-primary font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {item.label}
            <span className="ml-1 text-xs text-muted-foreground">{item.count}</span>
          </button>
        ))}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-3 lg:sticky lg:top-4">
          {tab === "search" && (
            <Card className="p-3">
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  setParams((current) => ({ ...current, q: queryInput.trim() }));
                }}
              >
                <Input
                  value={queryInput}
                  onChange={(event) => setQueryInput(event.target.value)}
                  placeholder="错误码 / 配置项 / 表名 / 症状"
                />
                <Button type="submit" size="icon" className="shrink-0" aria-label="搜索">
                  <Search />
                </Button>
              </form>
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                <Combobox
                  value={params.type}
                  onChange={(value) => setParams((current) => ({ ...current, type: value }))}
                  options={TYPE_OPTIONS}
                  placeholder="类型"
                  allowClear
                  clearLabel="全部类型"
                />
                <Combobox
                  value={params.product}
                  onChange={(value) => setParams((current) => ({ ...current, product: value }))}
                  options={products.map((item) => ({ value: item.name, label: item.name }))}
                  placeholder="产品"
                  allowClear
                  clearLabel="全部产品"
                />
                <Combobox
                  value={params.category}
                  onChange={(value) => setParams((current) => ({ ...current, category: value }))}
                  options={categories.map((item) => ({ value: item.name, label: item.name }))}
                  placeholder="分类"
                  allowClear
                  clearLabel="全部分类"
                />
              </div>
              {filtersActive && (
                <button
                  type="button"
                  onClick={() => setParams({ q: params.q, type: "", product: "", category: "" })}
                  className="mt-2 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  清除筛选
                </button>
              )}
            </Card>
          )}

          <Card className="flex min-w-0 flex-col p-2">
            <div className="flex items-center gap-2 px-1.5 pb-2">
              <h2 className="text-xs font-medium text-muted-foreground">
                {tab === "search" ? "检索结果" : "我提交的方案"}
              </h2>
              <Badge variant="secondary">{tab === "search" ? total : mine.length}</Badge>
              {searchQuery.isFetching && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
            </div>

            {searchQuery.isError && (
              <p className="px-1.5 pb-2 text-xs text-destructive">
                {searchQuery.error instanceof Error ? searchQuery.error.message : "检索失败"}
              </p>
            )}

            <div className="max-h-[62vh] min-h-0 divide-y divide-border overflow-y-auto">
              {tab === "search" &&
                hits.map((hit) => (
                  <KnowledgeListItem
                    key={hit.id}
                    title={hit.title}
                    type={hit.type}
                    origin={hit.origin}
                    metadataVerified={hit.metadataVerified}
                    product={hit.product}
                    category={hit.category}
                    updatedAt={hit.updatedAt}
                    snippet={hit.snippet}
                    hitHint={
                      hit.matchedFields.length > 0 && !hit.matchedFields.includes("标题")
                        ? `命中：${hit.matchedFields.join(" / ")}`
                        : undefined
                    }
                    active={selectedId === hit.id}
                    onSelect={() => setSelectedId(hit.id)}
                  />
                ))}

              {tab === "mine" &&
                mine.map((playbook) => (
                  <KnowledgeListItem
                    key={playbook.id}
                    title={playbook.title}
                    type={playbook.type}
                    origin={playbook.origin}
                    metadataVerified={playbook.metadataVerified}
                    product={playbook.product}
                    category={playbook.category}
                    updatedAt={playbook.updatedAt}
                    imageCount={playbook.images.length}
                    trailing={<PlaybookStatusBadge status={playbook.status} />}
                    active={selectedId === playbook.id}
                    onSelect={() => setSelectedId(playbook.id)}
                  />
                ))}

              {searchQuery.isLoading && tab === "search" && (
                <div className="grid gap-2 p-2">
                  {[0, 1, 2, 3].map((key) => (
                    <Skeleton key={key} className="h-14 w-full" />
                  ))}
                </div>
              )}
            </div>

            {tab === "search" && !searchQuery.isLoading && hits.length === 0 && (
              <p className="px-2 py-8 text-center text-xs text-muted-foreground">
                没有匹配的条目，换个关键词或清除筛选。
              </p>
            )}
            {tab === "mine" && !mineQuery.isLoading && mine.length === 0 && (
              <p className="px-2 py-8 text-center text-xs text-muted-foreground">
                还没有提交过方案；在对话页排查完成后可点「沉淀方案」。
              </p>
            )}

            {tab === "search" && hasMore && (
              <div className="border-t border-border pt-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full text-xs"
                  disabled={searchQuery.isFetching}
                  onClick={() => setLimit((current) => current + PAGE_SIZE)}
                >
                  {searchQuery.isFetching ? <Loader2 className="animate-spin" /> : null}
                  加载更多（还有 {total - hits.length} 条）
                </Button>
              </div>
            )}
          </Card>
        </div>

        <Card className="min-w-0 overflow-x-hidden p-5">
          {!selectedId ? (
            <EmptyState
              icon={<BookOpen className="size-5" />}
              title="选择一条知识查看详情"
              description="左侧检索或从「我的提交」进入。历史导入的条目会标注来源，引用时请注意是否仍适用。"
              action={
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Sparkles className="size-3.5" />
                  试试搜配置项编码或表名，例如 019000100070
                </div>
              }
            />
          ) : null}
          {selectedId && detailQuery.isLoading && (
            <div className="grid gap-3">
              <Skeleton className="h-6 w-2/3" />
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          )}
          {selectedId && detailQuery.isError && (
            <p className="py-6 text-center text-xs text-destructive">
              {detailQuery.error instanceof Error ? detailQuery.error.message : "加载失败"}
            </p>
          )}
          {selectedId && detailQuery.data && (
            <PlaybookDetail
              playbook={detailQuery.data}
              showEvidence
              feedback={{
                busy: feedbackMutation.isPending,
                message: feedbackMessage,
                onFeedback: (helpful) => feedbackMutation.mutate({ id: selectedId, helpful }),
              }}
            />
          )}
        </Card>
      </div>
    </div>
  );
}
