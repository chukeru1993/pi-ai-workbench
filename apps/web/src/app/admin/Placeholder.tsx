"use client";

import { Construction } from "lucide-react";
import { Badge } from "../../components/ui/badge.tsx";
import { EmptyState } from "../../components/ui/empty-state.tsx";

export function Placeholder({ title, stage, description }: { title: string; stage: string; description: string }) {
  return (
    <EmptyState
      icon={<Construction className="size-5" />}
      title={title}
      description={description}
      action={<Badge variant="warning">计划于 {stage} 实现</Badge>}
    />
  );
}
