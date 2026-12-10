"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeft,
  BarChart3,
  Blocks,
  ClipboardList,
  Database,
  DatabaseBackup,
  LayoutGrid,
  ScrollText,
  ShieldCheck,
  Tags,
  Terminal,
  Users,
  Wrench,
} from "lucide-react";
import { useAuth } from "../../lib/auth.tsx";
import { cn } from "../../lib/utils.ts";
import { Badge } from "../ui/badge.tsx";
import { Button } from "../ui/button.tsx";

const NAV = [
  { href: "/admin/users", label: "用户管理", icon: Users },
  { href: "/admin/capabilities", label: "能力管理", icon: LayoutGrid },
  { href: "/admin/skills", label: "Skill 管理", icon: Wrench },
  { href: "/admin/playbooks", label: "知识审核", icon: ShieldCheck },
  { href: "/admin/taxonomy", label: "知识分类", icon: Tags },
  { href: "/admin/knowledge", label: "知识看板", icon: BarChart3 },
  { href: "/admin/databases", label: "数据库连接", icon: Database },
  { href: "/admin/db-audits", label: "查询审计", icon: ClipboardList },
  { href: "/admin/maintenance", label: "数据维护", icon: DatabaseBackup },
  { href: "/admin/audit", label: "审计与状态", icon: ScrollText },
];

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { me } = useAuth();

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <header className="sticky top-0 z-40 shrink-0 border-b border-border bg-background/90 backdrop-blur">
        <div className="flex h-14 items-center gap-3 px-4">
          <Link href="/admin/users" className="flex shrink-0 items-center gap-2 font-semibold">
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Blocks className="size-4" />
            </span>
            管理后台
          </Link>
          <Badge variant="outline" className="hidden sm:inline-flex">
            仅管理员
          </Badge>
          <div className="ml-auto flex items-center gap-1.5">
            <Button asChild variant="ghost" size="sm">
              <Link href="/">
                <ArrowLeft />
                成员工作台
              </Link>
            </Button>
            <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
              <Link href="/debug">
                <Terminal />
                调试控制台
              </Link>
            </Button>
            <span className="ml-1 hidden text-sm text-muted-foreground md:inline">{me?.user.displayName}</span>
          </div>
        </div>
      </header>

      <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-2 py-2 lg:hidden">
        {NAV.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs transition-colors",
              isActive(item.href) ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/60",
            )}
          >
            <item.icon className="size-3.5" />
            {item.label}
          </Link>
        ))}
      </nav>

      <div className="flex min-h-0 flex-1">
        {/* 左侧页签式导航：贴边、通栏高，激活项带左侧强调条。 */}
        <nav className="hidden w-56 shrink-0 flex-col gap-0.5 border-r border-border bg-card px-3 py-4 lg:sticky lg:top-14 lg:flex lg:h-[calc(100dvh-3.5rem)] lg:overflow-y-auto">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-2.5 rounded-r-md border-l-2 px-3 py-2 text-sm transition-colors",
                isActive(item.href)
                  ? "border-primary bg-muted font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              <item.icon className="size-4 shrink-0" />
              {item.label}
            </Link>
          ))}
        </nav>

        <main className="min-w-0 flex-1 overflow-y-auto px-5 py-5">{children}</main>
      </div>
    </div>
  );
}
