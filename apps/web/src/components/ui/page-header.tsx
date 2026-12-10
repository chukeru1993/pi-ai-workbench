"use client";

import type { ReactNode } from "react";
import { cn } from "../../lib/utils.ts";

interface Props {
  title: ReactNode;
  /** 页面说明（灰色小字，统一 12px）。 */
  description?: ReactNode;
  /** 右侧操作区（筛选、统计、按钮等）。 */
  actions?: ReactNode;
  /** 供固定高度布局使用，例如 shrink-0。 */
  className?: string;
  children?: ReactNode;
}

/**
 * 全站统一的页面头：标题 18px/semibold，说明 12px 灰色，右侧操作区。
 * 成员端与管理端所有页面都用它，保证来回切换时标题层级一致。
 */
export function PageHeader({ title, description, actions, className, children }: Props) {
  return (
    <header className={cn("flex flex-wrap items-end justify-between gap-3", className)}>
      <div className="grid min-w-0 gap-1">
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
        {children}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
