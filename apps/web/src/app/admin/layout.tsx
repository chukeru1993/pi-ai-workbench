"use client";

import type { ReactNode } from "react";
import { RequireAuth } from "../../lib/auth.tsx";
import { AdminShell } from "../../components/layout/admin-shell.tsx";

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <RequireAuth adminOnly>
      <AdminShell>{children}</AdminShell>
    </RequireAuth>
  );
}
