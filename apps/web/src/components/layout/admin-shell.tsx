"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeft,
  BarChart3,
  Blocks,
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
  { href: "/admin/maintenance", label: "数据维护", icon: DatabaseBackup },
  { href: "/admin/audit", label: "审计与状态", icon: ScrollText },
];

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { me } = useAuth();

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur">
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

      <nav className="flex gap-1 overflow-x-auto border-b border-border px-2 py-2 lg:hidden">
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

      <div className="mx-auto flex w-full max-w-[1400px] flex-1 gap-5 px-4 py-5">
        <nav className="hidden w-48 shrink-0 lg:block">
          <div className="sticky top-[4.5rem] grid gap-0.5">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors",
                  isActive(item.href)
                    ? "bg-muted font-medium text-foreground"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                <item.icon className="size-4" />
                {item.label}
              </Link>
            ))}
          </div>
        </nav>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
