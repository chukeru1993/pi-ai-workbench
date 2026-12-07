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
