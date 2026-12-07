"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { PlaybookInfo } from "@workbench/shared";
import { apiClient } from "../../lib/api.ts";
import { RequireAuth } from "../../lib/auth.tsx";
import { queryKeys } from "../../lib/query.ts";
import { formatRelativeTime } from "../../lib/format.ts";
import { cn } from "../../lib/utils.ts";
import { AppShell } from "../../components/layout/app-shell.tsx";
import { PlaybookDetail } from "../../components/knowledge/playbook-detail.tsx";
import { PlaybookStatusBadge } from "../../components/knowledge/status-badge.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Card } from "../../components/ui/card.tsx";
import { Combobox } from "../../components/ui/combobox.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";

export default function KnowledgePage() {
  return (
    <RequireAuth>
      <AppShell>
        <Knowledge />
      </AppShell>
    </RequireAuth>
  );
}

function Knowledge() {
  const queryClient = useQueryClient();
  const [queryInput, setQueryInput] = useState("");
  const [params, setParams] = useState({ q: "", product: "", category: "" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const searchQuery = useQuery({
    queryKey: queryKeys.playbookSearch(params.q, params.product, params.category),
    queryFn: () => apiClient.playbooks.search(params.q, params.product || undefined, params.category || undefined),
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

  const hits = searchQuery.data ?? [];

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">知识库</h1>
        <p className="mt-1 text-sm text-muted-foreground">团队已审核发布的排查经验；搜索症状、错误码或模块名。</p>
      </header>

      <div className="grid gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        <div className="grid min-w-0 content-start gap-4">
          <Card className="p-4">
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
                placeholder="搜索症状/错误码/模块，如：208 对象名无效"
              />
              <Button type="submit" className="shrink-0">
                搜索
              </Button>
            </form>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Combobox
                value={params.product}
                onChange={(value) => setParams((current) => ({ ...current, product: value }))}
                options={products.map((item) => ({ value: item.name, label: item.name }))}
                placeholder="全部产品/业务线"
                allowClear
                clearLabel="全部产品/业务线"
              />
              <Combobox
                value={params.category}
                onChange={(value) => setParams((current) => ({ ...current, category: value }))}
                options={categories.map((item) => ({ value: item.name, label: item.name }))}
                placeholder="全部问题类型"
                allowClear
                clearLabel="全部问题类型"
              />
            </div>
          </Card>

          <Card className="p-4">
            <div className="mb-2 flex items-center gap-2">
              <h2 className="text-sm font-medium">检索结果</h2>
              <Badge variant="secondary">{hits.length}</Badge>
              {searchQuery.isFetching && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
            </div>
            {searchQuery.isError && (
              <p className="py-2 text-xs text-destructive">
                {searchQuery.error instanceof Error ? searchQuery.error.message : "检索失败"}
              </p>
            )}
            <div className="divide-y divide-border">
              {hits.map((hit) => (
                <button
                  key={hit.id}
                  type="button"
                  onClick={() => setSelectedId(hit.id)}
                  className={cn(
                    "block w-full px-1 py-3 text-left transition-colors hover:bg-muted/60",
                    selectedId === hit.id && "bg-muted/60",
                  )}
                >
                  <div className="flex items-start gap-2">
                    <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium">{hit.title}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">v{hit.version}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {hit.product ?? "未分类"} · {hit.category ?? "未分类"} · {formatRelativeTime(hit.updatedAt)}
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">{hit.snippet}</p>
                  {hit.matchedFields.length > 0 && (
                    <div className="mt-1 text-[11px] text-warning">命中：{hit.matchedFields.join(" / ")}</div>
                  )}
                </button>
              ))}
            </div>
            {!searchQuery.isLoading && hits.length === 0 && (
              <p className="py-6 text-center text-xs text-muted-foreground">
                暂无匹配方案，换个关键词或放宽筛选。
              </p>
            )}
          </Card>

          <Card className="p-4">
            <div className="mb-2 flex items-center gap-2">
              <h2 className="text-sm font-medium">我的提交</h2>
              <Badge variant="secondary">{mineQuery.data?.length ?? 0}</Badge>
            </div>
            <div className="divide-y divide-border">
              {(mineQuery.data ?? []).map((playbook) => (
                <button
                  key={playbook.id}
                  type="button"
                  onClick={() => setSelectedId(playbook.id)}
                  className={cn(
                    "flex w-full items-center gap-2 px-1 py-2.5 text-left transition-colors hover:bg-muted/60",
                    selectedId === playbook.id && "bg-muted/60",
                  )}
                >
                  <span className="line-clamp-2 min-w-0 flex-1 text-left text-sm">{playbook.title}</span>
                  <PlaybookStatusBadge status={playbook.status} className="shrink-0" />
                </button>
              ))}
            </div>
            {!mineQuery.isLoading && (mineQuery.data?.length ?? 0) === 0 && (
              <p className="py-4 text-center text-xs text-muted-foreground">
                还没有提交过方案；在对话页排查完成后可点「沉淀方案」。
              </p>
            )}
          </Card>
        </div>

        <Card className="min-w-0 overflow-x-hidden p-5">
          {!selectedId && (
            <div className="flex flex-col items-center py-16 text-center">
              <BookOpen className="size-6 text-muted-foreground" />
              <p className="mt-3 text-sm text-muted-foreground">从左侧选择一条方案查看详情。</p>
            </div>
          )}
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
