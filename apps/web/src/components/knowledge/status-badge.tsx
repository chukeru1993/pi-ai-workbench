import type { PlaybookStatus } from "@workbench/shared";
import { Badge } from "../ui/badge.tsx";

const MAP: Record<
  PlaybookStatus,
  { label: string; variant: "default" | "secondary" | "success" | "warning" | "destructive" | "info" }
> = {
  draft: { label: "草稿", variant: "secondary" },
  pending: { label: "待审核", variant: "warning" },
  published: { label: "已发布", variant: "success" },
  rejected: { label: "已驳回", variant: "destructive" },
  offline: { label: "已下架", variant: "secondary" },
  superseded: { label: "已更新", variant: "secondary" },
};

export function PlaybookStatusBadge({ status, className }: { status: PlaybookStatus; className?: string }) {
  const meta = MAP[status];
  return (
    <Badge variant={meta.variant} className={className}>
      {meta.label}
    </Badge>
  );
}
