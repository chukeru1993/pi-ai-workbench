# Pi AI Workbench（团队工作台）

基于 Pi Coding Agent SDK 的个人 / 团队 AI Workbench。当前已实现 **M1–M4 团队工作台**（账号、能力卡片、上传多模态、知识沉淀闭环）与 **前端 P0–P3 重构**（成员端 / 管理后台 / 维护者调试台）。纵向链路：前端发起任务 → Backend → Pi SDK → Custom Tool → SSE 事件 → SQLite + Session 文件分别持久化 → 重启后恢复。

> Pi 负责 Agent Runtime；本项目负责用户体验、数据、业务规则和工作流，通过 Adapter 连接。

## 快速开始

### 环境要求

- Node.js `>=22.19.0`（开发验证于 v22.22.2）
- pnpm 9.x

### 安装与运行

```bash
# 在仓库根目录
pnpm install

# 构建 workspace 包（首次必须先做，server 依赖其 dist 类型）
pnpm --filter @workbench/shared build
pnpm --filter @workbench/database build
pnpm --filter @workbench/extensions build
pnpm --filter @workbench/agent-runtime build

# 终端 1：Backend（http://127.0.0.1:3001）
pnpm dev

# 终端 2：Frontend（http://localhost:3000，已配置 /api 代理到 3001）
pnpm dev:web
```

打开 <http://localhost:3000>，点 **+ New** 创建 Session，输入消息发送。

> dev 与生产构建产物自动隔离（`.next-dev` / `.next`），可以同时跑 `pnpm dev:web` 和 `pnpm build`，不会冲突。

> **当前环境注意**：本机 pnpm 在导入阶段会偶发 `ERR_PNPM_EIO`（与 Next 大包导入相关）。若遇到，可在 `apps/web/` 目录临时把 `@workbench/shared` 依赖改为 `file:../../packages/shared` 后用 `npm install --no-package-lock --legacy-peer-deps --ignore-scripts` 安装前端依赖，再把 package.json 恢复为 `workspace:*`。其他包用 pnpm 正常安装。

### 配置模型与 API Key（使用真实模型时必做）

**只配一处：项目根目录 `.env`（不进 git / 不进迁移包）**

当前已配置为 DeepSeek（`deepseek-flash`），`.env` 已在本地创建：

```bash
WORKBENCH_MODEL_PROVIDER=deepseek
WORKBENCH_MODEL_ID=deepseek-flash
DEEPSEEK_API_KEY=sk-...    # 换 key 只改这一行
```

配置模板见 `.env.example`。Backend 启动脚本（`pnpm dev` / `pnpm start`）已用 Node 的 `--env-file-if-exists` 自动加载，不需要手动 export。

**凭证如何进入 Pi**：`EnvCredentialStore`（`packages/agent-runtime/src/env-credential-store.ts`）从环境变量读 key，注入 `ModelRuntime.create({ credentials })`。密钥只在进程内存，**不落盘、不经过 auth.json 文件锁**。

> **为什么不用 auth.json**：Pi 默认的文件凭证存储用 proper-lockfile 锁 `auth.json`，WorkBuddy 沙箱拒绝该写锁，会导致每次模型调用返回 500（`Credential store read failed ... auth.json.lock`）——这正是之前"一点就报错"的根因。改用内存凭证后已修复；运行时不再需要 `auth.json`（原 `config/auth.json.example` 模板已删除）。

**换 key 不用重启**：`EnvCredentialStore` 每次请求实时读环境变量。改完 `.env` 后调用 `POST /api/credentials/refresh` 重载即可；也可用 `PUT /api/credentials/:provider` 设置运行时临时 key（只存内存，不落盘，重启后失效）。`GET /api/credentials` 只返回已配置的 provider 名，不返回明文。

未配置模型时，Session 仍可创建，但 `prompt()` 会因缺少凭证失败并在 UI 上显示 `agent_error`。

### 常用环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `HOST` / `PORT` | `127.0.0.1` / `3001` | Backend 监听 |
| `WORKBENCH_DATA_ROOT` | `data` | 数据根目录（DB / sessions / workspaces / secure） |
| `WORKBENCH_DB_FILE` | `<dataRoot>/workbench.db` | SQLite 文件 |
| `WORKBENCH_AUTH_PATH` | `<dataRoot>/secure/auth.json` | 服务端凭证文件 |
| `WORKBENCH_MODEL_PROVIDER` / `WORKBENCH_MODEL_ID` | 未设置 | 模型选择 |
| `WORKBENCH_DEFAULT_WORKSPACE` | `default` | 开发模式默认 workspace |
| `WORKBENCH_DEV_AUTH` | `true` | **不可在公网开启**；`false` 启用团队模式真实认证 |
| `WORKBENCH_ADMIN_USERNAME` / `WORKBENCH_ADMIN_PASSWORD` | `admin` / 自动生成 | 首次启动种子管理员（首登强制改密） |
| `WORKBENCH_SESSION_TTL_HOURS` | `168` | 登录会话有效期 |
| `WORKBENCH_TEAM_WORKSPACE` | `team` | 团队模式共享 workspace |

### 团队模式（M1–M4）

`.env` 设 `WORKBENCH_DEV_AUTH=false` 后重启：首次启动自动种子管理员（未设密码则打印到启动日志），登录页 `/login` 建号登录。

- `/`：成员能力中心（分类筛选 + 已发布能力卡片，点击即进入对话；含最近会话）+ 知识库入口
- `/chat/:sessionId`：成员对话页（开场引导、示例问题、流式 Markdown、**工具调用可视化**、中断/插话、**会话管理**：搜索/筛选/重命名/归档/删除、**附件上传**：图片多模态识别 + 文本日志 read 分析、**沉淀为排查方案**）
- `/knowledge`：知识库检索页（成员：搜索已发布方案 + 我的提交状态）
- `/admin`：管理后台（用户管理（搜索/角色/重置密码）、能力卡片 CRUD/发布、Skill 只读清单、**方案审核**（含替代发布/复审）、知识分类与看板；审计为占位）
- `/debug`：**维护者调试控制台**（仅管理员），已按新组件重构；用于测试会话/任务/设置与 Extension 启停

开发模式（默认）行为不变：本机单用户，调试台功能同 `/debug`。需求与分期见 [docs/团队工作台需求书.md](docs/团队工作台需求书.md)。

## 验证

```bash
pnpm typecheck        # 全包 TypeScript 检查
pnpm test             # 全量测试（事件映射 / 真实 SDK 链路 / 数据隔离 / API 闭环 / 团队认证 / 能力卡片 / 上传多模态 / 知识沉淀与检索 / 反馈与复审；含 history 工具调用映射 2 例）
pnpm build            # 构建
```

## 版本管理

当前版本：`0.0.1`（见根目录 `package.json` 与 `CHANGELOG.md`）。升级流程：

```bash
pnpm version:bump 0.0.2   # 同步更新 apps/* 与 packages/* 的 package.json
# 编辑 CHANGELOG.md
git add -A && git commit -m "chore: release 0.0.2"
git tag v0.0.2 && git push origin v0.0.2
```

界面左上角、后端 `GET /api/health` 的 `version` 字段、Windows 包文件名和包内 `VERSION` 文件都会使用该版本号。

## 文档

| 文档 | 内容 |
| --- | --- |
| [docs/技术调研报告.md](docs/技术调研报告.md) | SDK 真实 API 核实与可行性判定 |
| [docs/项目任务书.md](docs/项目任务书.md) | 完整需求（十部分，已含调研校正标记） |
| [docs/architecture.md](docs/architecture.md) | **当前代码**的架构、边界、实现决策与限制 |
| [docs/pi-upgrade.md](docs/pi-upgrade.md) | 版本锁定、升级流程与兼容性检查项 |
| [docs/验收清单.md](docs/验收清单.md) | 7 个验收场景（Stage 1 状态已标注） |
| [docs/migration.md](docs/migration.md) | 换电脑继续开发：带什么、怎么带、账号与本地记忆的关系 |
| [docs/deployment.md](docs/deployment.md) | 单节点部署、容器、生产前必须补齐的项 |
| [docs/审计报告-任务书对照.md](docs/审计报告-任务书对照.md) | 任务书逐条审计结果、已修/未修状态 |
| [docs/待办清单.md](docs/待办清单.md) | 未实现功能与可优化点，带优先级和建议执行顺序 |
| [docs/团队工作台需求书.md](docs/团队工作台需求书.md) | Stage 4 产品化需求：管理后台 + 成员工作台 + 能力卡片 + 方案沉淀（已确认） |
| [docs/前端重构方案.md](docs/前端重构方案.md) | 前端 P0/P1/P2 重构：设计系统、组件清单、history 扩展、验收标准 |

## 设计原则

1. **Pi 只是引擎**：所有 Pi SDK 调用集中在 Pi Adapter；前端和业务服务不直接依赖 Pi 内部对象。
2. **两类数据分离**：业务数据进 SQLite，Agent 执行数据由 Pi 官方 SessionManager 负责，互不混放。
3. **自己的事件契约**：前端只消费自定义 `AppAgentEvent`，不接触未经处理的 Pi 内部事件。

## 安全提示

开发模式为**受限本地单用户**（`x-workspace-id` header），**不得暴露公网**。团队模式（M1）已有账号认证与角色守卫；细粒度权限、危险工具确认机制仍属后续阶段。
