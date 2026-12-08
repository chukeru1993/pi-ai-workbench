"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Blocks, BookOpen, ChevronDown, LayoutGrid, LogOut, Settings, Terminal, TrendingUp } from "lucide-react";
import { useAuth } from "../../lib/auth.tsx";
import { cn } from "../../lib/utils.ts";
import { Button } from "../ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.tsx";

const NAV = [
  { href: "/", label: "能力中心", icon: LayoutGrid },
  { href: "/knowledge", label: "知识库", icon: BookOpen },
  { href: "/stats", label: "统计查询", icon: TrendingUp },
];

export function AppShell({
  children,
  fullHeight = false,
}: {
  children: ReactNode;
  fullHeight?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { me, logout } = useAuth();

  const onLogout = async () => {
    await logout();
    router.replace("/login");
  };

  const initial = me?.user.displayName?.slice(0, 1) || "?";

  return (
    <div className={cn("flex flex-col", fullHeight ? "h-dvh overflow-hidden" : "min-h-dvh")}>
      <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur">
        <div className="flex h-14 items-center gap-3 px-4">
          <Link href="/" className="flex shrink-0 items-center gap-2 font-semibold">
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Blocks className="size-4" />
            </span>
            <span className="hidden sm:inline">团队工作台</span>
            <span className="hidden text-[10px] font-normal text-muted-foreground sm:inline">
              v{process.env.NEXT_PUBLIC_APP_VERSION}
            </span>
          </Link>

          <nav className="flex items-center gap-1">
            {NAV.map((item) => {
              const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Button
                  key={item.href}
                  asChild
                  variant="ghost"
                  size="sm"
                  className={cn("gap-1.5 text-muted-foreground", active && "bg-muted text-foreground")}
                >
                  <Link href={item.href}>
                    <item.icon />
                    {item.label}
                  </Link>
                </Button>
              );
            })}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            {me && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="gap-2">
                    <span className="flex size-6 items-center justify-center rounded-full bg-secondary text-xs font-medium">
                      {initial}
                    </span>
                    <span className="hidden max-w-24 truncate sm:inline">{me.user.displayName}</span>
                    <ChevronDown className="size-3.5 text-muted-foreground" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>
                    <div className="text-sm font-medium">{me.user.displayName}</div>
                    <div className="text-xs font-normal text-muted-foreground">
                      {me.user.role === "admin" ? "管理员" : "成员"} · {me.user.username}
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {me.user.role === "admin" && (
                    <>
                      <DropdownMenuItem asChild>
                        <Link href="/admin">
                          <Settings />
                          管理后台
                        </Link>
                      </DropdownMenuItem>
                      <DropdownMenuItem asChild>
                        <Link href="/debug">
                          <Terminal />
                          调试控制台
                        </Link>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  <DropdownMenuItem onSelect={() => void onLogout()}>
                    <LogOut />
                    退出登录
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
