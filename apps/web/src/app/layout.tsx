import type { Metadata } from "next";
import "./globals.css";
import { AuthProvider } from "../lib/auth.tsx";
import { Providers } from "./providers.tsx";

export const metadata: Metadata = {
  title: "团队工作台",
  description: "团队内部 AI 工作台：预制能力 · 排查沉淀",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-dvh bg-background text-foreground antialiased">
        <Providers>
          <AuthProvider>{children}</AuthProvider>
        </Providers>
      </body>
    </html>
  );
}
