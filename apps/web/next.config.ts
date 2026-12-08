import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

const packageVersion = (() => {
  try {
    return (JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8")) as { version?: string })
      .version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
})();

const config: NextConfig = {
  reactStrictMode: true,
  // Remove the Next.js dev badge ("N") from the page corner: it overlaps the
  // app's own UI and means nothing to team members.
  devIndicators: false,
  env: { NEXT_PUBLIC_APP_VERSION: packageVersion },
  // Offline deployment: emit a self-contained server bundle under .next/standalone.
  // The build script runs with cwd=apps/web, so the tracing root is the monorepo root.
  output: "standalone",
  outputFileTracingRoot: resolve(process.cwd(), "../.."),
  // Isolate the dev server's output from production builds (see scripts/next-env.mjs).
  distDir: process.env.WORKBENCH_NEXT_DIST_DIR ?? ".next",
  // Disable webpack's persistent filesystem cache: WorkBuddy's sandbox shim
  // intercepts its bulk file writes and aborts the build. Build time only.
  webpack: (webpackConfig) => {
    webpackConfig.cache = false;
    return webpackConfig;
  },
  async rewrites() {
    const apiOrigin = process.env.WORKBENCH_API_ORIGIN ?? "http://127.0.0.1:3001";
    return [{ source: "/api/:path*", destination: `${apiOrigin}/api/:path*` }];
  },
};

export default config;
