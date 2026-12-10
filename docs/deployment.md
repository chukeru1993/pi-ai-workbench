# 部署说明

> 单进程、本地/内网工具，不是水平扩展架构。团队认证（M1）与团队工作台（M1–M4）已可用；生产前仍需完成 M5 加固与 OS 级沙盒等（见文末检查项）。

## 本地开发（推荐）

见 [README.md](../README.md#快速开始)。Backend 3001 + Frontend 3000，前端已配 `/api` 代理。

## 单节点部署

1. 环境：Node `>=22.19.0`、pnpm 9.x。
2. 拉取代码 → `pnpm install --frozen-lockfile`。
3. 按序构建 workspace 包（见 README）。
4. 配置服务端环境变量（**不要进前端**）：
   ```bash
   WORKBENCH_MODEL_PROVIDER=deepseek
   WORKBENCH_MODEL_ID=deepseek-flash
   DEEPSEEK_API_KEY=...
   WORKBENCH_DATA_ROOT=/var/lib/workbench/data
   WORKBENCH_DEV_AUTH=false        # 团队模式；本地调试可设 true
   HOST=127.0.0.1 PORT=3001
   ```
5. 运行数据库迁移：`pnpm --filter @workbench/database migrate`。
6. 启动：`pnpm --filter @workbench/server start`（建议用 systemd / pm2 托管）。
7. 前端：`pnpm --filter @workbench/web build` 后用 `pnpm --filter @workbench/web start` 启动 Next.js（项目使用 Next 服务端，**不是静态导出 `apps/web/out`**）；把 `/api` 反代到 Backend（默认 `http://127.0.0.1:3001`，可用 `WORKBENCH_API_ORIGIN` 覆盖）。

## 容器（可选）

`docker-compose.yml` 提供 Node 22 容器运行 Backend，数据挂载到 `./data`。环境变量从宿主 `.env` 传入。**注意**：容器内通常需要调整 `WORKBENCH_DATA_ROOT=/app/data`。

## GitHub Actions：Windows x64 离线包

仓库内置 `.github/workflows/package-windows.yml`，只构建 **Windows x64** 离线包：

1. 在 GitHub Actions 中手动运行 `Package Windows x64`（或推送 `v*` tag）。
2. workflow 在 `windows-latest` 上安装依赖、构建、组装包，并真实启动后端/前端做冒烟（健康检查、管理员登录、创建会话、Web 代理）。
3. 运行成功后下载 artifact `pi-ai-workbench-win-x64`，产物为 `pi-ai-workbench-win-x64-<version>.zip`。

包内包含：

- `node/`：Node 22.19.0 Windows 运行时
- `bin/`：Pi 工具依赖的外部二进制（`rg.exe`、`fd.exe`）
- `app/`：Fastify 后端、Next standalone、生产依赖、`resources/`、空 `data/`、`.env.example`
- `start-all.bat` / `start-server.bat` / `start-web.bat` / `stop-all.bat`
- `README-Windows.md`、`UPGRADE.txt`（本次升级的替换范围与依赖指纹）

目标机不需要安装 Node、npm 或 Docker。`resources/skills/sql-generator/` 默认不进 Git，也不会进包，需要在服务器上单独拷贝。Oracle Instant Client **不包含**在包内（Basic Light 约 80MB，避免包体膨胀）；需要 Agent 连接 Oracle 11g 时，按包内 `README-Windows.md` 第 10 节手动放置并配置 `ORACLE_CLIENT_LIB_DIR`。详细步骤见包内 `README-Windows.md`。

### 内置外部工具（rg / fd）

Pi 的 `grep` / `find` 工具底层分别调用 `rg`（ripgrep）和 `fd`，这两个二进制**不随 SDK 打包**。Pi 的查找顺序是 `~/.pi/agent/bin` → 系统 `PATH` → 从 GitHub Releases 下载；内网离线环境下载必然失败，表现为 `ripgrep (rg) is not available and could not be downloaded`，而 `read` / `ls` 是纯 Node 实现，不受影响。

当前做法：

- 打包脚本在构建时按 `EXTERNAL_TOOLS` 清单下载固定版本的 win-x64 二进制到包内 `bin/`（版本常量在 [scripts/package-windows.mjs](../scripts/package-windows.mjs) 顶部）。
- `start-server.bat` 启动时把 `bin/` 加到 `PATH` 最前面，并设置 `PI_OFFLINE=1` 禁止运行时联网下载（缺失时立即报错，不白等 10 秒超时）。
- **升级 Pi SDK 后**：检查 `node_modules/@earendil-works/pi-coding-agent/dist/utils/tools-manager.js` 里的 `TOOLS` 表是否新增了外部工具；有新增就在 `EXTERNAL_TOOLS` 加一条（文件名 + 固定版本下载地址），重新打包即可，启动脚本与运行时代码都不用改。
- 目标机临时补工具：把对应 `.exe` 放进包根目录 `bin\`，重启服务即生效。
- **其他内置工具**：`read` / `ls` / `edit` / `write` 是纯 Node `fs` 实现，离线可用；`bash` 需要真实 shell——Windows 上 Pi 会依次找 settings 里的 `shellPath`、`%ProgramFiles%\Git\bin\bash.exe`、Git for Windows 和 PATH 里的 `bash.exe`，本包未内置 Git Bash，所以不要给成员能力开启 `bash`。确有需要时在服务器安装 Git for Windows（离线安装包），或另行评估内置 PortableGit（包体约增大 60–80MB）。Pi 还有 `powershell` 工具（用系统自带 PowerShell，无需安装），但当前前端工具目录未开放、`permission-gate` 也只拦截 `bash`，启用前需要单独评估。

**从旧环境迁移数据**：停止旧服务后，把整个 `data/` 目录（`workbench.db` + `sessions/` + `uploads/` + `workspaces/`）复制到新服务器的数据根目录，再启动新服务即可。数据库中的路径是相对 `WORKBENCH_DATA_ROOT` 存储的；旧版本留下的绝对路径会在启动时自动规范化，无需手工改写。

## 版本管理

- 当前版本从 `0.0.1` 开始，版本号以根目录与各 `apps/*`、`packages/*` 的 `package.json` 为准。
- 升级版本：`pnpm version:bump 0.0.2`，然后在 `CHANGELOG.md` 记录变更，提交并打 tag（`git tag v0.0.2 && git push origin v0.0.2`）；`v*` tag 会触发 Windows 打包。
- 界面左上角显示版本；后端 `GET /api/health` 返回 `version` 字段；Windows 包文件名和包内 `VERSION` 文件也带版本号。

## 文件日志

后端同时输出到控制台和文件：

```text
<WORKBENCH_DATA_ROOT>/logs/workbench-YYYY-MM-DD.log
```

单行文本，服务器本地时间并带时区偏移，例如：

```text
2026-12-08 11:08:33.246 +08:00 INFO  request method=GET url=/api/health status=200 ms=3 ip=127.0.0.1
```

包含请求、启动与错误；不记录请求体。Fastify/Pino 的默认输出也走同一套格式化，不会再出现整行 JSON。时间取服务器系统时区；如果偏移是 `+00:00`，说明 Windows 的系统时区设成了 UTC，需要改为本地时区。日志级别用 `WORKBENCH_LOG_LEVEL`（默认 `info`）。长期运行需自行清理旧日志。

## 局域网访问

Web 监听 `0.0.0.0:<端口>`，成员通过 `http://服务器IP:端口` 访问。若本机可访问、其他机器不行，优先检查 Windows 防火墙：

```powershell
netsh advfirewall firewall add rule name="Pi Workbench Web 3000" dir=in action=allow protocol=TCP localport=3000
```

Windows 包内提供 `open-firewall.bat`，以管理员身份运行并传入端口即可。后端 3001 只监听本机，不要对外放行。

## 生产前检查

- **认证**：已实现用户名密码 + HttpOnly Cookie + 服务端 session，管理员/成员两级角色；必须 `WORKBENCH_DEV_AUTH=false`，且不要暴露公网。
- **高风险工具**：`permission-gate` 与 `protected-paths` 扩展默认启用，能拦截危险 bash 与敏感路径写操作；但 Pi 的 `bash` 继承 OS 权限，**尚未做 OS 级沙盒（C3）**。若给任何能力开放 `bash/edit/write`，需容器/独立用户隔离。
- **HTTPS**：SSE 与登录 Cookie 需要 TLS 终结（反向代理即可）。
- **备份**：SQLite 单文件 + `data/sessions/` JSONL；定期备份整个 `data/`。
- **审计**：`audit_logs` 已在记录登录/任务/上传/方案/能力操作；管理端查询页（M5）仍是占位。
- **凭证运维**：修改 `.env` 后需在 `/debug → 设置 → 模型凭证` 点「从 .env 刷新」或重启后端；只新建会话不会重新读取文件。

## 已知限制

- 单 Backend 实例；SQLite 单写者。
- SSE 不重放历史；断线由 EventSource 自动重连，重连后会重新拉取 history 补齐，但断线瞬间的增量事件可能丢失。
- 凭证注入进程内存（`EnvCredentialStore`），重启后需环境变量仍在。
