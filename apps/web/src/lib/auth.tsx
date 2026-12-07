"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import type { AuthMeInfo } from "@workbench/shared";
import { apiClient, setActiveWorkspace } from "./api.ts";

interface AuthContextValue {
  me: AuthMeInfo | null;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  me: null,
  loading: true,
  refresh: async () => {},
  logout: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<AuthMeInfo | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const next = await apiClient.auth.me();
      setActiveWorkspace(next.teamWorkspaceId);
      setMe(next);
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    await apiClient.auth.logout().catch(() => {});
    setMe(null);
  }, []);

  return <AuthContext.Provider value={{ me, loading, refresh, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}

/** Client-side gate: redirects to /login when unauthenticated or forced to
 * change password; adminOnly additionally requires the admin role.
 * The server enforces the same rules on every API call. */
export function RequireAuth({ children, adminOnly = false }: { children: ReactNode; adminOnly?: boolean }) {
  const { me, loading } = useAuth();
  const router = useRouter();
  const blocked =
    !loading && (!me || me.user.mustChangePassword || (adminOnly && me.user.role !== "admin"));

  useEffect(() => {
    if (loading || !blocked) return;
    router.replace(!me || me.user.mustChangePassword ? "/login" : "/");
  }, [loading, blocked, me, router]);

  if (loading || blocked) {
    return (
      <main className="flex min-h-dvh items-center justify-center px-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          正在验证登录状态…
        </div>
      </main>
    );
  }
  return <>{children}</>;
}