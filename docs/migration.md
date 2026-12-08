# 换电脑继续开发（迁移指南）

> 适用：同一 WorkBuddy 账号，换一台 Mac 继续开发。
> 核心原则：**只搬源码和文档，依赖与数据不搬**；账号级记忆跟随账号，项目级记忆需手动带。
> 更新：2026-12-04（凭证说明、测试数量、阶段措辞已校正）。

## 一、要带走什么 / 不要带走什么

| 类别 | 处理 | 说明 |
| --- | --- | --- |
| 项目源码 + 文档 + `pnpm-lock.yaml` | ✅ 带走 | 真正的全部资产，约 83 KB（tar.gz） |
| `node_modules/`（根 + 各包） | ❌ 不带 | 新电脑 `pnpm install` 重建，约 874 MB |
| `apps/web/.next/`、`dist/` | ❌ 不带 | 构建产物，`pnpm build` 重建 |
| `data/`（SQLite、session JSONL） | ⚠️ 视情况 | 开发测试数据，建议不带；`data/secure/auth.json` 是历史遗留（运行时已不读取），无需迁移 |
| `.workbuddy/memory/`（工作区记忆） | ✅ 建议手动带 | 在**上一级** `/Users/chukeru/WorkBuddy/.workbuddy/memory/`，跟随项目走，不跟随账号 |
| API Key | ❌ 不写进任何文件 | 新电脑重新用环境变量设置 |

## 二、迁移步骤

### 旧电脑（已完成）

已在 `/Users/chukeru/WorkBuddy/` 生成迁移包：

```bash
pi-ai-workbench-transfer.tar.gz   # 83 KB，含全部源码/文档/锁文件
```

### 新电脑

1. 登录**同一个 WorkBuddy 账号**。
2. 把 tar.gz 放到目标位置（建议仍放 `~/WorkBuddy/` 下，保持路径习惯）：
   ```bash
   cd ~/WorkBuddy
   tar -xzf pi-ai-workbench-transfer.tar.gz
   cd pi-ai-workbench
   ```
3. 若旧电脑的 `WorkBuddy/.workbuddy/memory/` 里有本项目记忆（`2026-12-01.md` 等），把它合并到新电脑对应目录（**追加，不要覆盖**）。
4. 确认环境：
   ```bash
   node -v    # >= 22.19.0
   pnpm -v    # 9.x
   ```
5. 安装依赖并构建（按顺序）：
   ```bash
   pnpm install
   pnpm --filter @workbench/shared build
   pnpm --filter @workbench/database build
   pnpm --filter @workbench/extensions build
   pnpm --filter @workbench/agent-runtime build
   ```
6. 验证：
   ```bash
   pnpm typecheck && pnpm test && pnpm build
   ```
   预期：全部通过（测试数量以 `pnpm test` 实际输出为准）。
7. 配置模型凭证（**两处，都在服务端**）：
   ```bash
   cp .env.example .env
   # 编辑 .env：WORKBENCH_MODEL_PROVIDER / WORKBENCH_MODEL_ID / 对应 API_KEY
   ```
   `data/secure/auth.json` 不需要：凭证由 `.env` 的 `WORKBENCH_MODEL_PROVIDER / WORKBENCH_MODEL_ID / 对应 API_KEY` 直接注入进程内存（`EnvCredentialStore`），不再有 auth.json 模板。详见 README「配置模型与 API Key」。

### 关于 pnpm EIO

旧电脑 `pnpm install` 导入 Next.js 大包时偶发 `ERR_PNPM_EIO`。新电脑不一定复现；若复现，按 README「当前环境注意」的 npm 临时方案处理，并记得用 `pnpm install --lockfile-only` 补锁文件。

## 三、WorkBuddy 账号层面

| 内容 | 是否跟随账号 |
| --- | --- |
| 云端用户 profile / 长期偏好 | ✅ 跟随（登录后自动注入） |
| 历史对话检索 | ✅ 跟随（云端） |
| 本项目文件（源码/文档） | ❌ 本地，需按上面搬运 |
| 工作区记忆 `.workbuddy/memory/` | ❌ 本地，需手动合并 |
| 当前对话上下文 | ❌ 不跟随；换电脑开新会话后，用 `conversation_search` 或直接读 `docs/` 恢复 |

**换电脑后如何快速恢复上下文**：新会话里直接说「继续 pi-ai-workbench 的开发，先读 `docs/architecture.md`、`docs/前端重构方案.md` 和 `docs/待办清单.md`」。项目自身文档已经是事实来源，不依赖聊天记忆。

## 四、更好的长期方案（已落地）

> ⚠️ 本节已过时（2026-12-08）：项目**已初始化 Git 并推送到 GitHub**（`github.com/chukeru1993/pi-ai-workbench`，tag `v0.1.0`）。换电脑直接 `git clone` + `pnpm install`。**注意：仓库是 PUBLIC 的**，提交前按项目记忆里的安全清单扫描；`.env`、`data/`、`knowledge-import/` 等已被 ignore，不会随仓库走。

如果希望以后换电脑零手工：在项目根目录 `git init`，推到**私有** GitHub 仓库（当前账号 GitHub connector 已连接），之后新电脑只需 `git clone` + `pnpm install`。`.gitignore` 已配好，会排除 `node_modules/`、`dist/`、`.next/`、`data/`、`.env`。

> ~~注意：本项目当前**尚未**初始化 Git。~~（已完成，见上）
