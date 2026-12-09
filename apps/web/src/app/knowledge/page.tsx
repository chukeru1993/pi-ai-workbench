"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "../../components/ui/page-header.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, ChevronLeft, ChevronRight, Loader2, Search, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import type { PlaybookInfo } from "@workbench/shared";
import { apiClient } from "../../lib/api.ts";
import { RequireAuth } from "../../lib/auth.tsx";
import { queryKeys } from "../../lib/query.ts";
import { cn } from "../../lib/utils.ts";
import { AppShell } from "../../components/layout/app-shell.tsx";
import { KnowledgeListItem } from "../../components/knowledge/knowledge-list-item.tsx";
import { PlaybookDetail } from "../../components/knowledge/playbook-detail.tsx";
import { PlaybookStatusBadge } from "../../components/knowledge/status-badge.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Card } from "../../components/ui/card.tsx";
import { EmptyState } from "../../components/ui/empty-state.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";

const PAGE_SIZE = 8;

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
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const searchQuery = useQuery({
    queryKey: [...queryKeys.playbookSearch(query, "", ""), page],
    queryFn: () =>
      apiClient.playbooks.searchPage({
        q: query,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      }),
  });
  const mineQuery = useQuery({ queryKey: queryKeys.myPlaybooks, queryFn: () => apiClient.playbooks.mine() });
  const detailQuery = useQuery({
    queryKey: queryKeys.playbook(selectedId ?? "none"),
    queryFn: () => apiClient.playbooks.get(selectedId as string),
    enabled: Boolean(selectedId),
  });

  useEffect(() => {
    setFeedbackMessage(null);
  }, [selectedId]);

  // A new query always restarts paging.
  useEffect(() => {
    setPage(0);
  }, [query]);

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
  const searchTotalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const mineTotalPages = Math.max(1, Math.ceil(mine.length / PAGE_SIZE));
  const activeTotalPages = tab === "search" ? searchTotalPages : mineTotalPages;
  const activePage = Math.min(page, activeTotalPages - 1);
  const activeTotal = tab === "search" ? total : mine.length;
  const pagedMine = mine.slice(activePage * PAGE_SIZE, (activePage + 1) * PAGE_SIZE);

  useEffect(() => {
    if (page > activePage) setPage(activePage);
  }, [page, activePage]);

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3 px-4 py-5 xl:h-[calc(100dvh-3.5rem)]">
      <PageHeader title="知识库" description="团队沉淀与历史导入的排查经验；按错误码、配置项、表名或症状检索。" />
      <div className="flex shrink-0 items-center gap-1 border-b border-border">
          {(
            [
              { key: "search" as Tab, label: "检索", count: total },
              { key: "mine" as Tab, label: "我的提交", count: mine.length },
            ]
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setTab(item.key);
                setPage(0);
              }}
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

      {tab === "search" && (
        <Card className="shrink-0 p-3">
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setQuery(queryInput.trim());
            }}
          >
            <div className="relative min-w-0 flex-1">
              <Input
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="搜索标题、关键字、错误码、配置项编码、表名…"
                className="h-10 pr-9"
              />
              {queryInput && (
                <button
                  type="button"
                  aria-label="清空"
                  onClick={() => {
                    setQueryInput("");
                    setQuery("");
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm px-1 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
            <Button type="submit" size="sm" className="h-10 shrink-0 px-4" aria-label="搜索">
              <Search />
              搜索
            </Button>
          </form>
        </Card>
      )}

      <div className="grid min-h-0 flex-1 items-stretch gap-4 xl:grid-cols-[minmax(340px,32%)_minmax(0,1fr)]">
        <Card className="flex min-h-0 min-w-0 flex-col p-2">
          <div className="flex shrink-0 items-center gap-2 px-1.5 pb-2">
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

            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="divide-y divide-border">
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
                  pagedMine.map((playbook) => (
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
              </div>

              {searchQuery.isLoading && tab === "search" && (
                <div className="grid gap-2 p-2">
                  {[0, 1, 2, 3].map((key) => (
                    <Skeleton key={key} className="h-14 w-full" />
                  ))}
                </div>
              )}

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
            </div>

            {activeTotal > 0 && (
              <div className="mt-1 flex shrink-0 items-center justify-between border-t border-border px-1 pt-2 text-[11px] text-muted-foreground">
                <span>
                  共 {activeTotal} 条 · 第 {activePage + 1} / {activeTotalPages} 页
                </span>
                <div className="flex gap-1">
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-7"
                    aria-label="上一页"
                    disabled={activePage === 0}
                    onClick={() => setPage(activePage - 1)}
                  >
                    <ChevronLeft className="size-3.5" />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-7"
                    aria-label="下一页"
                    disabled={activePage >= activeTotalPages - 1}
                    onClick={() => setPage(activePage + 1)}
                  >
                    <ChevronRight className="size-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </Card>

        <Card key={selectedId ?? "none"} className="min-h-0 min-w-0 overflow-x-hidden overflow-y-auto p-5">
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
            <>
              <PlaybookDetail
                playbook={detailQuery.data}
                showEvidence
                feedback={{
                  busy: feedbackMutation.isPending,
                  message: feedbackMessage,
                  onFeedback: (helpful) => feedbackMutation.mutate({ id: selectedId, helpful }),
                }}
              />
              <RelatedKnowledge current={detailQuery.data} onSelect={setSelectedId} />
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

/** 同产品/分类下的其他条目，作为"相关知识"推荐（复用现有分页检索接口）。 */
function RelatedKnowledge({
  current,
  onSelect,
}: {
  current: PlaybookInfo;
  onSelect: (id: string) => void;
}) {
  const relatedQuery = useQuery({
    queryKey: ["playbookRelated", current.id, current.product, current.category],
    queryFn: () =>
      apiClient.playbooks.searchPage({
        product: current.product ?? undefined,
        category: current.category ?? undefined,
        limit: 8,
      }),
    enabled: current.status === "published",
  });
  const related = (relatedQuery.data?.hits ?? []).filter((hit) => hit.id !== current.id).slice(0, 4);
  if (related.length === 0) return null;

  return (
    <section className="mt-5 border-t border-border pt-4">
      <h3 className="mb-2 text-xs font-medium text-muted-foreground">相关知识</h3>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {related.map((hit) => (
          <button
            key={hit.id}
            type="button"
            onClick={() => onSelect(hit.id)}
            className="min-w-0 rounded-md border border-border px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted"
          >
            <span className="line-clamp-1 font-medium">{hit.title}</span>
            <span className="mt-0.5 block text-[11px] text-muted-foreground">
              {hit.product ?? "未分类"} · {hit.category ?? "未分类"} · v{hit.version}
            </span>
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] text-muted-foreground">同产品 / 同分类下检索排名靠前的其他条目。</p>
    </section>
  );
}
