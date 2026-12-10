#!/usr/bin/env node
/**
 * Build a portable Windows x64 offline package.
 *
 * Layout:
 *   release/win-x64/
 *     node/                 Node.js win-x64 runtime
 *     app/                  server + web + resources + empty data
 *     start-all.bat ...
 *
 * Usage: node scripts/package-windows.mjs [--smoke]
 * Requires: pnpm install + pnpm build already succeeded.
 */
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createConnection } from "node:net";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const releaseDir = join(root, "release");
const stageDir = join(releaseDir, "win-x64");
const appDir = join(stageDir, "app");
const serverWorkspace = join(releaseDir, "server-workspace");
const webRuntimeDir = join(releaseDir, "web-runtime");
const nodeCacheDir = join(releaseDir, "cache");
const nodeZip = join(nodeCacheDir, "node-v22.19.0-win-x64.zip");
const nodeExtractDir = join(releaseDir, "node-extract");
const appVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version ?? "0.0.0";
const zipFile = join(releaseDir, `pi-ai-workbench-win-x64-${appVersion}.zip`);
const NODE_VERSION = "v22.19.0";
const NODE_DIR_NAME = `node-${NODE_VERSION}-win-x64`;
const isWindows = process.platform === "win32";

// Pi 的内置 grep / find 工具不随 SDK 打包，运行时分别调用 rg（ripgrep）和 fd。
// 构建时下载到包内 bin/，start-server.bat 会把 bin/ 加到 PATH 最前面。
// 后续 Pi 若新增依赖外部二进制的工具，只需在 EXTERNAL_TOOLS 加一条（文件名 + 固定版本的下载地址），
// 不用改启动脚本和运行时代码。
const EXTERNAL_TOOLS = [
  {
    binary: "rg.exe",
    url: "https://github.com/BurntSushi/ripgrep/releases/download/14.1.1/ripgrep-14.1.1-x86_64-pc-windows-msvc.zip",
  },
  {
    binary: "fd.exe",
    url: "https://github.com/sharkdp/fd/releases/download/v10.3.0/fd-v10.3.0-x86_64-pc-windows-msvc.zip",
  },
];

const SOURCE_SKIP = new Set([
  "node_modules",
  ".next",
  ".next-dev",
  "data",
  "release",
  ".git",
  ".workbuddy",
  ".screenshots",
  ".DS_Store",
  ".env",
  ".env.local",
  "0005基础信息维护子系统_export",
  "0205门诊医生工作站子系统_export",
]);

// Frontend-only packages that are not needed by the Fastify server runtime.
const WEB_ONLY_PACKAGES = [
  "next",
  "@next",
  "react",
  "react-dom",
  "lucide-react",
  "@radix-ui",
  "@tanstack",
  "react-markdown",
  "remark-gfm",
  "sonner",
  "class-variance-authority",
  "clsx",
  "tailwind-merge",
  "styled-jsx",
  "caniuse-lite",
  "postcss",
  "typescript",
  "sharp",
  "@img",
];

function log(message) {
  console.log(`[package] ${message}`);
}

function run(command, args, cwd = root) {
  log(`$ ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    shell: isWindows,
    env: process.env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`);
}

function resetDir(dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}

function copySource(src, dest) {
  cpSync(src, dest, {
    recursive: true,
    filter: (source) => !SOURCE_SKIP.has(basename(source)),
  });
}

function removeJunkFiles(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.name === ".DS_Store" || entry.name === "Thumbs.db" || entry.name === "desktop.ini") {
      rmSync(path, { force: true });
      continue;
    }
    if (entry.isDirectory() && !entry.isSymbolicLink()) removeJunkFiles(path);
  }
}

function removeBinDirs(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (!entry.isDirectory()) continue;
    if (entry.name === ".bin") rmSync(path, { recursive: true, force: true });
    else removeBinDirs(path);
  }
}

function collectSymlinks(dir, found = []) {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
      found.push(path);
      continue;
    }
    if (stat.isDirectory()) collectSymlinks(path, found);
  }
  return found;
}

function assertPosition(condition, message) {
  if (!condition) throw new Error(message);
}

function findFileRecursively(dir, fileName) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isFile() && entry.name === fileName) return path;
    if (entry.isDirectory()) {
      const found = findFileRecursively(path, fileName);
      if (found) return found;
    }
  }
  return null;
}

/** 下载 Pi 运行时依赖的外部工具（rg / fd），放进包内 bin/。 */
async function downloadExternalTools() {
  const binDir = join(stageDir, "bin");
  const cacheDir = join(releaseDir, "cache", "tools");
  const extractDir = join(releaseDir, "tools-extract");
  mkdirSync(binDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  for (const tool of EXTERNAL_TOOLS) {
    const archive = join(cacheDir, basename(new URL(tool.url).pathname));
    if (!existsSync(archive)) {
      log(`downloading ${tool.url}`);
      const response = await fetch(tool.url);
      assertPosition(response.ok, `download failed: ${response.status} ${response.statusText} (${tool.url})`);
      writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
    }
    resetDir(extractDir);
    if (isWindows) {
      run("tar.exe", ["-xf", archive, "-C", extractDir]);
    } else {
      run("unzip", ["-q", archive, "-d", extractDir]);
    }
    const extracted = findFileRecursively(extractDir, tool.binary);
    assertPosition(extracted, `${tool.binary} not found in ${archive}`);
    cpSync(extracted, join(binDir, tool.binary));
    log(`bundled bin/${tool.binary}`);
  }
  rmSync(extractDir, { recursive: true, force: true });
}

function shortHash(parts) {
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16);
}

/** 生成随包发布的升级范围说明：哪些必须替换、哪些按指纹跳过、哪些绝对不能动。 */
function prepareUpgradeGuide() {
  const lockfile = readFileSync(join(root, "pnpm-lock.yaml"), "utf8");
  const serverDepsHash = shortHash([lockfile, readFileSync(join(root, "apps/server/package.json"), "utf8")]);
  const webDepsHash = shortHash([lockfile, readFileSync(join(root, "apps/web/package.json"), "utf8")]);
  const tools = EXTERNAL_TOOLS.map((tool) => tool.binary).join(", ");
  const guide = `Pi AI Workbench 升级说明（打包时自动生成）
版本: ${appVersion}
Node 运行时: ${NODE_DIR_NAME}
外部工具: ${tools}

一、每次升级必须替换
  bin\\
  app\\apps\\server\\dist\\
  app\\apps\\server\\package.json
  app\\apps\\web\\server.js
  app\\apps\\web\\.next\\
  app\\apps\\web\\public\\        （新包存在时）
  app\\node_modules\\@workbench\\    Workbench 自有包（shared/database/extensions/agent-runtime）
  app\\resources\\              （覆盖同名文件，不删除服务器上额外添加的 skill）
  app\\.env.example
  start-all.bat / start-server.bat / start-web.bat / stop-all.bat / open-firewall.bat
  VERSION / README-Windows.md / UPGRADE.txt

二、按“依赖指纹”决定，指纹相同就不用替换
  app\\node_modules\\             后端依赖
  app\\apps\\web\\node_modules\\    前端依赖
  比较方法：打开旧包的 UPGRADE.txt，对比末尾“依赖指纹”；相同则跳过对应目录。

三、绝对不要动
  app\\data\\     数据库、会话、上传、日志
  app\\.env      密钥与模型配置
  node\\         Node 运行时（与旧包 Node 运行时一致时不用替换）

四、在旧安装目录打开 cmd，按需执行（<新包> 换成新包解压目录）
  robocopy "<新包>\\bin" "%CD%\\bin" /MIR
  robocopy "<新包>\\app\\apps\\server\\dist" "%CD%\\app\\apps\\server\\dist" /MIR
  robocopy "<新包>\\app\\apps\\web" "%CD%\\app\\apps\\web" /MIR /XD node_modules
  robocopy "<新包>\\app\\node_modules\\@workbench" "%CD%\\app\\node_modules\\@workbench" /MIR
  robocopy "<新包>\\app\\resources" "%CD%\\app\\resources" /E
  copy /Y "<新包>\\app\\apps\\server\\package.json" "%CD%\\app\\apps\\server\\package.json"
  copy /Y "<新包>\\app\\.env.example" "%CD%\\app\\.env.example"
  copy /Y "<新包>\\start-*.bat" "%CD%"
  copy /Y "<新包>\\VERSION" "<新包>\\README-Windows.md" "<新包>\\UPGRADE.txt" "%CD%"
  指纹不同时再执行：
  robocopy "<新包>\\app\\node_modules" "%CD%\\app\\node_modules" /MIR
  robocopy "<新包>\\app\\apps\\web\\node_modules" "%CD%\\app\\apps\\web\\node_modules" /MIR
  Node 运行时变化时再执行：
  robocopy "<新包>\\node" "%CD%\\node" /MIR

五、依赖指纹
  后端依赖: ${serverDepsHash}
  前端依赖: ${webDepsHash}
`;
  writeFileSync(join(stageDir, "UPGRADE.txt"), guide);
  log("wrote UPGRADE.txt");
}

async function downloadNodeRuntime() {
  if (!existsSync(nodeZip)) {
    mkdirSync(nodeCacheDir, { recursive: true });
    const url = `https://nodejs.org/dist/${NODE_VERSION}/${NODE_DIR_NAME}.zip`;
    log(`downloading ${url}`);
    const response = await fetch(url);
    assertPosition(response.ok, `download failed: ${response.status} ${response.statusText}`);
    writeFileSync(nodeZip, Buffer.from(await response.arrayBuffer()));
  }
  resetDir(nodeExtractDir);
  if (isWindows) {
    run("tar.exe", ["-xf", nodeZip, "-C", nodeExtractDir]);
  } else {
    run("unzip", ["-q", nodeZip, "-d", nodeExtractDir]);
  }
  const extracted = join(nodeExtractDir, NODE_DIR_NAME);
  assertPosition(existsSync(join(extracted, "node.exe")), `Node runtime missing: ${extracted}`);
  cpSync(extracted, join(stageDir, "node"), { recursive: true });
  // 运行时只需要 node.exe；官方包里的 npm/corepack 会带入上万个文件，
  // 既增大升级包，也让覆盖/对比变得很慢。
  for (const entry of [
    "node_modules",
    "npm",
    "npm.cmd",
    "npm.ps1",
    "npx",
    "npx.cmd",
    "npx.ps1",
    "corepack",
    "corepack.cmd",
    "install_tools.bat",
  ]) {
    rmSync(join(stageDir, "node", entry), { recursive: true, force: true });
  }
}

function prepareServerDependencies() {
  log("installing production dependencies (hoisted, server only)");
  resetDir(serverWorkspace);
  for (const file of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json"]) {
    cpSync(join(root, file), join(serverWorkspace, file));
  }
  mkdirSync(join(serverWorkspace, "apps"), { recursive: true });
  copySource(join(root, "apps/server"), join(serverWorkspace, "apps/server"));
  mkdirSync(join(serverWorkspace, "apps/web"), { recursive: true });
  cpSync(join(root, "apps/web/package.json"), join(serverWorkspace, "apps/web/package.json"));
  mkdirSync(join(serverWorkspace, "packages"), { recursive: true });
  for (const entry of readdirSync(join(root, "packages"), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    copySource(join(root, "packages", entry.name), join(serverWorkspace, "packages", entry.name));
  }
  writeFileSync(join(serverWorkspace, ".npmrc"), "node-linker=hoisted\n");
  run("pnpm", ["install", "--prod", "--ignore-scripts", "--frozen-lockfile"], serverWorkspace);

  const modules = join(serverWorkspace, "node_modules");
  for (const name of WEB_ONLY_PACKAGES) {
    rmSync(join(modules, name), { recursive: true, force: true });
  }
  removeBinDirs(modules);

  const links = collectSymlinks(modules);
  assertPosition(links.length === 0, `server node_modules still has symlinks:\n${links.slice(0, 10).join("\n")}`);

  log("copying server runtime");
  cpSync(modules, join(appDir, "node_modules"), { recursive: true });
  for (const name of ["shared", "database", "extensions", "agent-runtime", "db-gateway"]) {
    const source = join(root, "packages", name);
    const dest = join(appDir, "node_modules", "@workbench", name);
    mkdirSync(dest, { recursive: true });
    cpSync(source, dest, {
      recursive: true,
      filter: (path) => !["node_modules", ".DS_Store"].includes(basename(path)),
    });
  }
  mkdirSync(join(appDir, "apps/server"), { recursive: true });
  cpSync(join(root, "apps/server/dist"), join(appDir, "apps/server/dist"), { recursive: true });
  cpSync(join(root, "apps/server/package.json"), join(appDir, "apps/server/package.json"));
}

function prepareWeb() {
  const standalone = join(root, "apps/web/.next/standalone/apps/web");
  assertPosition(
    existsSync(join(standalone, "server.js")),
    "Next standalone build missing. Run `pnpm --filter @workbench/web build` first.",
  );

  log("copying Next standalone");
  mkdirSync(join(appDir, "apps/web"), { recursive: true });
  cpSync(standalone, join(appDir, "apps/web"), {
    recursive: true,
    filter: (path) => basename(path) !== "node_modules",
  });
  cpSync(join(root, "apps/web/.next/static"), join(appDir, "apps/web/.next/static"), { recursive: true });
  if (existsSync(join(root, "apps/web/public"))) {
    cpSync(join(root, "apps/web/public"), join(appDir, "apps/web/public"), { recursive: true });
  }

  log("installing flat web runtime dependencies");
  resetDir(webRuntimeDir);
  const webPackage = JSON.parse(readFileSync(join(root, "apps/web/package.json"), "utf8"));
  const dependencies = { ...webPackage.dependencies };
  delete dependencies["@workbench/shared"];
  writeFileSync(
    join(webRuntimeDir, "package.json"),
    JSON.stringify(
      { name: "pi-ai-workbench-web-runtime", private: true, type: "module", dependencies },
      null,
      2,
    ),
  );
  run("npm", ["install", "--omit=dev", "--omit=optional", "--ignore-scripts", "--no-audit", "--no-fund"], webRuntimeDir);
  cpSync(join(webRuntimeDir, "node_modules"), join(appDir, "apps/web/node_modules"), { recursive: true });
  removeBinDirs(join(appDir, "apps/web/node_modules"));
}

function prepareAppAssets() {
  log("copying resources and launchers");
  mkdirSync(join(appDir, "resources"), { recursive: true });
  cpSync(join(root, "resources/skills"), join(appDir, "resources/skills"), {
    recursive: true,
    filter: (source) =>
      !source.split(sep).join("/").includes("/resources/skills/sql-generator") &&
      basename(source) !== ".DS_Store",
  });
  cpSync(join(root, "resources/extensions"), join(appDir, "resources/extensions"), {
    recursive: true,
    filter: (source) => basename(source) !== ".DS_Store",
  });
  cpSync(join(root, ".env.example"), join(appDir, ".env.example"));
  mkdirSync(join(appDir, "data"), { recursive: true });
  writeFileSync(join(appDir, "data", ".keep"), "");

  for (const file of ["start-server.bat", "start-web.bat", "start-all.bat", "stop-all.bat", "open-firewall.bat", "README-Windows.md"]) {
    cpSync(join(root, "scripts/windows", file), join(stageDir, file));
  }
  writeFileSync(join(stageDir, "VERSION"), `${appVersion}\n`);
}

function assertPackageShape() {
  assertPosition(existsSync(join(appDir, "apps/server/dist/index.js")), "server dist missing");
  assertPosition(existsSync(join(appDir, "apps/web/server.js")), "web server missing");
  assertPosition(existsSync(join(appDir, "node_modules/@workbench/agent-runtime/dist/index.js")), "workspace packages missing");
  assertPosition(existsSync(join(appDir, "node_modules/@workbench/db-gateway/dist/index.js")), "db-gateway package missing");
  assertPosition(existsSync(join(stageDir, "node/node.exe")), "Node runtime missing");
  assertPosition(!existsSync(join(stageDir, "node/node_modules")), "node runtime must not contain npm modules");
  assertPosition(existsSync(join(stageDir, "UPGRADE.txt")), "UPGRADE.txt missing");
  for (const tool of EXTERNAL_TOOLS) {
    assertPosition(existsSync(join(stageDir, "bin", tool.binary)), `${tool.binary} missing from bin/`);
  }
  assertPosition(!existsSync(join(appDir, ".env")), "app/.env must not be packaged");
  assertPosition(
    !existsSync(join(appDir, "resources/skills/sql-generator")),
    "sql-generator must not be packaged; copy it separately",
  );
  const dataEntries = readdirSync(join(appDir, "data"));
  assertPosition(
    dataEntries.every((entry) => entry === ".keep"),
    `app/data must be empty, found: ${dataEntries.join(", ")}`,
  );
}

async function waitFor(url, label) {
  const deadline = Date.now() + 60_000;
  let lastError = "unknown";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 1000));
  }
  throw new Error(`timeout waiting for ${label} (${url}): ${lastError}`);
}

function stopProcess(child) {
  if (!child || child.exitCode !== null) return;
  if (isWindows) {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGTERM");
  }
}

function portOpen(port) {
  return new Promise((resolvePromise) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(1000);
    socket.once("connect", () => {
      socket.destroy();
      resolvePromise(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolvePromise(false);
    });
    socket.once("error", () => resolvePromise(false));
  });
}

async function assertSmokePortsFree() {
  for (const [port, label] of [
    [3001, "backend"],
    [3000, "web"],
  ]) {
    if (await portOpen(port)) {
      throw new Error(`port ${port} (${label}) is already in use; stop the dev server before running --smoke`);
    }
  }
}

async function smokeTest() {
  await assertSmokePortsFree();
  log("smoke test: starting packaged server and web");
  const smokeData = join(releaseDir, "smoke-data");
  rmSync(smokeData, { recursive: true, force: true });
  const server = spawn(process.execPath, ["apps/server/dist/index.js"], {
    cwd: appDir,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "3001",
      WORKBENCH_DATA_ROOT: smokeData,
      WORKBENCH_DEV_AUTH: "false",
      WORKBENCH_ADMIN_USERNAME: "admin",
      WORKBENCH_ADMIN_PASSWORD: "SmokeTest-2026",
      WORKBENCH_MODEL_PROVIDER: process.env.WORKBENCH_MODEL_PROVIDER ?? "deepseek",
      WORKBENCH_MODEL_ID: process.env.WORKBENCH_MODEL_ID ?? "deepseek-flash",
    },
    stdio: "inherit",
  });
  try {
    await waitFor("http://127.0.0.1:3001/api/health", "backend health");
    const login = await fetch("http://127.0.0.1:3001/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "SmokeTest-2026" }),
    });
    assertPosition(login.status === 200, `admin login failed: ${login.status} ${await login.text()}`);
    const setCookie = login.headers.getSetCookie?.()[0] ?? login.headers.get("set-cookie");
    assertPosition(Boolean(setCookie), "login did not return Set-Cookie");
    const cookie = setCookie.split(";")[0];
    const created = await fetch("http://127.0.0.1:3001/api/workspaces/team/sessions", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "windows-smoke" }),
    });
    assertPosition(created.status === 201, `session create failed: ${created.status} ${await created.text()}`);
    log("smoke test: backend + SQLite + Pi session OK");

    const web = spawn(process.execPath, ["server.js"], {
      cwd: join(appDir, "apps/web"),
      env: { ...process.env, NODE_ENV: "production", PORT: "3000", HOSTNAME: "127.0.0.1" },
      stdio: "inherit",
    });
    try {
      await waitFor("http://127.0.0.1:3000/login", "web login page");
      const health = await fetch("http://127.0.0.1:3000/api/health");
      assertPosition(health.ok, `web -> api proxy failed: ${health.status}`);
      log("smoke test: web + /api proxy OK");
    } finally {
      stopProcess(web);
    }
  } finally {
    stopProcess(server);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 1000));
    try {
      rmSync(smokeData, { recursive: true, force: true });
    } catch (error) {
      log(`warning: could not remove smoke data: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

function zipPackage() {
  rmSync(zipFile, { force: true });
  log("creating zip");
  if (isWindows) {
    run("tar.exe", ["-a", "-c", "-f", zipFile, "-C", stageDir, "."]);
  } else {
    run("zip", ["-r", "-q", "-X", zipFile, "."], stageDir);
  }
  const size = statSync(zipFile).size;
  log(`done: ${zipFile} (${(size / 1024 / 1024).toFixed(1)} MB)`);
}

async function main() {
  log(`root: ${root}`);
  log(`version: ${appVersion}`);
  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(appDir, { recursive: true });

  prepareServerDependencies();
  prepareWeb();
  prepareAppAssets();
  await downloadNodeRuntime();
  await downloadExternalTools();
  prepareUpgradeGuide();

  removeJunkFiles(stageDir);
  const links = collectSymlinks(stageDir);
  assertPosition(links.length === 0, `package contains symlinks:\n${links.slice(0, 10).join("\n")}`);
  assertPackageShape();

  if (process.argv.includes("--smoke")) {
    await smokeTest();
  }

  zipPackage();
}

main().catch((error) => {
  console.error("[package] failed:", error);
  process.exit(1);
});
