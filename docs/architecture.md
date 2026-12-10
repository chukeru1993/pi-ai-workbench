# Architecture（当前实现）

> 本文档描述**当前代码**，不是目标愿景。最近更新：2026-12-04（前端 P0–P3、模型凭证卡、工具目录统一、删除旧 class）。目标与原则见 [项目任务书.md](项目任务书.md)，SDK 核实结论见 [技术调研报告.md](技术调研报告.md)。
>
> ⚠️ **状态（2026-12-08，v0.1.0）**：本文自 12-04 后未随代码同步，v0.1.0 新增/变更的部分**以文中 ⚠️ 标记为准**：知识导入链路（迁移 0006、importer、`data/knowledge/` 图片目录）、工具清单改为服务端单一来源（`GET /api/tools/catalog`）、Profile 工具白名单改为权威（未列出的自定义工具不注册）、成员端 `/stats` 统计查询、管理端 `/admin/maintenance` 数据维护、会话硬删除同步清理 uploads/workspaces/knowledge_feedback。前端路由现为 `/`、`/chat`、`/knowledge`、`/stats`、`/admin/*`（9 页）、`/login`、`/debug`。

## 目录与边界

```text
apps/
  server/            Fastify HTTP + SSE；workspace/session/task 路由；审计
    auth/            M1：密码哈希(scrypt)、AuthService(Cookie+DB session)、认证/用户管理路由与守卫
  web/               Next.js 15 + React 19 + Tailwind v4；/login、/(能力中心)、/chat、/knowledge、/stats、/admin/*、/debug(原调试台)；成员端组件见 docs/前端重构方案.md
packages/
  shared/            应用层契约（AppAgentEvent / SessionInfo / TaskInfo / UserInfo / DTO / ToolCatalogEntry / MemberStats）——不含 Pi 类型
  database/          SQLite + Drizzle；Repository（所有查询强制 workspaceId 过滤；团队模式再按 userId）
  agent-runtime/     AgentRuntime 接口 + PiAdapter + 事件映射；唯一 import Pi SDK 的包
  extensions/        Custom Tools：echo_note（示例）+ search_playbooks / get_playbook / get_knowledge_image（知识检索与看图），并导出 STAGE1/KNOWLEDGE 工具摘要供目录使用
```

依赖方向单向：`web → shared`，`server → agent-runtime/database/extensions/shared`，`agent-runtime → shared`。前端和业务服务都不 import Pi SDK。

## 关键实现决策（与调研校正一致）

| 决策 | 实现方式 | 原因 |
| --- | --- | --- |
| Session 所有权 | 每个 `sessionId` 持有一个独立 `AgentSession`（Map in PiAdapter），**不使用** `AgentSessionRuntime` 切换 | 避免切换后旧订阅失效导致事件串扰；直接满足多 Session 隔离 |
| 事件映射 | `event-mapper.ts` 纯函数把 `AgentSessionEvent` 映射为 `AppAgentEvent` | Pi 事件名/payload 不外泄；纯函数可单测 |
| 完成信号 | `agent_completed` ← `agent_settled`；不用 `agent_end` | `agent_end` 后仍可能有重试/排队 |
| 中断 | `session.abort()` → `execution_interrupted` | 官方 API |
| 恢复 | `SessionManager.open(sessionFile, sessionDir, cwd)` + `createAgentSession` | 官方 API；DB 只存元数据，Pi 管 JSONL |
| 凭证 | `ModelRuntime.create({ authPath, modelsPath })`；`authPath` 由服务端 config 指向 `data/secure/` | 不进前端、不进 Session |
| Custom Tool | `createAgentSession({ customTools })`。⚠️ **2026-12-08 起白名单语义反转**：`agent_profiles.tools_json` 是**权威清单**，未列出的自定义工具**不注册**（模型看不到也调不到）；空数组回退为全部默认。旧描述"Adapter 自动把工具名并入 allowlist"已失效 | 避免卡片维护与实际可用不一致（实测：只有列出的才启用） |
| 数据 | SQLite 单文件 WAL；`agent_profiles` 用 `(workspace_id, id)` 唯一键 | 支持每 workspace 一个 default profile（曾因全局主键冲突返回 500） |
| 并发 | 每个 `AgentSession` 用 Promise 队列串行化 `prompt()` | 防止同一 session 并发运行；不同 session 互不阻塞 |
| SSE | Fastify `reply.hijack()` + 每 session 的 listener Set；`request.raw.on("close")` 清理 | 断连释放监听，避免重复订阅 |
| 任务终态 | 由 `agent_completed`/`execution_interrupted`/`agent_error` 事件驱动；`sendMessage` 返回时仅当任务仍为 running 才兜底写 completed | 避免中断后 resolve 把 interrupted 覆盖成 completed（B2） |
| 错误映射 | `agent_error` 覆盖 `agent_end(stopReason=error)` 与 `auto_retry_end(success=false, finalError)` | 避免 key 无效/网络错误时前端只看到 completed（B3） |
| 凭证存储 | `EnvCredentialStore`（进程内存，从环境变量读 key）注入 `ModelRuntime.create({ credentials })`，**不再用 auth.json 文件** | Pi 默认文件存储用 proper-lockfile 锁 auth.json，WorkBuddy 沙箱拒绝该写锁，导致每次模型调用 500（"Credential store read failed ... auth.json.lock"）|
| workspace 所有权 | `preHandler` 校验 `x-workspace-id` 与 URL `:wid` 一致，不一致 403 | 防止改 URL 越权访问其他 workspace（B1） |
| 前端组件 | 成员端（P1）：`AppShell` + `chat/`（session-sidebar / message-list / composer / tool-call-card / tool-timeline / markdown）+ `knowledge/`；管理端（P2）：`AdminShell` + 7 页；维护者调试台（P3）：`/debug` 保留，6 个组件已改用 `components/ui/*` 重写 | 需求书 §5/§6；调试台作为维护者入口保留，旧 class 已删除 |
| Profile 关联 | 创建/恢复 Session 时按 `agentProfileId` 解析 model/tools/skills 覆盖全局配置；空数组回退默认 | M3：Profile 不再存而不用 |
| Skills | `resources/skills/*/SKILL.md`，`DefaultResourceLoader` + `skillsOverride` 按 Profile 白名单加载；空 = 不加载。当前含 sql-generator、knowledge-search、playbook-distill、his-code-investigation 等 | M2：不无差别加载；his-code-investigation 指引 Agent 按核心菜单→窗口→事件→DataWindow 只读排查 PB9 代码 |
| Extensions | `resources/extensions/*\/extension.json` 元数据 + `ExtensionManager` 扫描 + per-workspace 启停 API；启用的路径经 `extensionPathsFor` 注入 `DefaultResourceLoader.additionalExtensionPaths` | M1/A1：启停真正影响 Runtime（实测 audit-logger 日志） |
| Profile 编辑 | `PUT /api/workspaces/:wid/profiles/:pid` + 前端 Settings 编辑模型/工具/skills；新建 Session 带 `agentProfileId` | A2/A3：Profile 不再只读 |
| Migration | `packages/database/migrations/*.sql` + `__migrations` 版本表，`pnpm --filter @workbench/database migrate` 幂等 | D6：真正版本化 |
| Session 删除/重命名 | `DELETE ?hard=true` 真删（JSONL + DB + tasks/audit 事务清理），默认软归档；`PATCH` 重命名；前端列表有搜索/筛选/重命名/归档/删除 + 二次确认 | A6 + 前端 Session 管理重做 |
| 路径基准 | `loadConfig()` 基于项目根解析所有路径，不依赖 `process.cwd()`；`WORKBENCH_*` 相对值均相对项目根 | B2：避免 `pnpm --filter` 的 cwd 导致数据错位 |
| 前端构建 | `scripts/next-env.mjs` 关闭沙箱 shim；dev 用 `distDir=.next-dev`，生产用 `.next`；`pnpm dev:web` / `pnpm build` 开箱即用 | B1：dev 与 build 产物隔离 |
| 凭证轮换 | `EnvCredentialStore` 实时读 env 不缓存；`POST /api/credentials/refresh` 重载 `.env`；`PUT /api/credentials/:provider` 运行时内存覆盖 | B3：改 key 无需重启，明文不返回前端 |
| 安全 Extension | `permission-gate`（危险 bash 命令 fail-closed 阻断）与 `protected-paths`（敏感路径 write/edit 阻断）默认启用，经 `extensionPathsFor` 注入 | C1/C2：移植官方实践，headless 下不询问直接拒绝 |
| 认证（M1） | 用户名+密码（scrypt，node:crypto 无原生依赖）；HttpOnly Cookie 携带随机 token，DB 只存 SHA-256 哈希（`auth_sessions`）；重启后登录态保留 | 内网单实例；DB 泄露不产生可用 cookie；停用/重置密码即吊销会话 |
| 角色守卫（M1） | 全局 preHandler 解析 principal；`/api/admin/*`、凭证、workspace 管理、settings/extensions/profiles/audit 仅 admin；未登录 401 | 开发模式（`WORKBENCH_DEV_AUTH`）注入 dev principal（admin），保留本机调试通道 |
| 团队数据隔离（M1） | 单 workspace（`team`）+ `agent_sessions.user_id`；成员列表/读/发消息/任务均按 owner 过滤；header 在团队模式被忽略 | 需求书 Q1；伪造 `x-workspace-id` 无法越权（403） |
| 初始管理员（M1） | 启动时种子：无任何 admin 则创建（`WORKBENCH_ADMIN_USERNAME/PASSWORD`，缺省密码自动生成打印日志），首登强制改密 | 需求书 Q8；不做自助注册 |
| 前端入口（M1） | `/login`（含强制改密）、`/` 能力中心（M1 空态）、`/admin/*` 管理后台（用户管理可用，其余占位）、`/debug` 保留原调试台（仅 admin） | 需求书 §5/§6；调试台按用户要求保留为测试控制台 |
| 前端 workspace（M1） | `api.ts` 的 workspace 由 `/auth/me` 返回的 `teamWorkspaceId` 动态设置，不再写死 default | 团队模式调试台/会话 API 指向 principal 的 workspace |
| 能力卡片（M2） | `capabilities` 表 = 产品元数据（图标/描述/分类/开场引导/示例/排序/状态），1:1 绑定 `agent_profiles`（profileId=`cap-<id>`）；发布校验 skills 存在 + provider 凭证已配；成员只见 published | 需求书 §5.2/§6.2；下架不影响存量会话 |
| 任务提交异步化（M2） | `POST .../messages` 立即 202 `{taskId, queued:true}`，运行在后台；终态由事件驱动 + 仅当仍 running 才兜底 completed | 长 Agent 运行不再持有 HTTP 请求（Next dev 代理会掐断慢 socket，实测 ECONNRESET）；SSE 本就承担进度推送 |
| 系统提示词（M2） | Profile.systemPrompt 经 `DefaultResourceLoader.appendSystemPrompt` 追加到 Pi 基础提示词（不替换，保留工具指引）；无 skills/extensions 时也构建 loader | 真实 SDK 测试验证 system 消息含追加内容且基础提示词保留 |
| Skill 来源隔离（M2） | `skillsOverride` 改为 `loadSkillsFromDir(skillsRoot)` 后按白名单过滤，**不再用 base.skills** | Pi 全局 `~/.pi/agent/skills` 存在同名旧副本时 name 去重 first-wins 会 shadow 项目 skill（实测读到旧版 SKILL.md）；隔离后只认 resources/skills |
| Skill 注入前提（M2） | Pi 仅在工具白名单含 `read`（或 bash）时注入 `<available_skills>`；白名单无 read 则 skill 不进上下文 | SDK system-prompt 逻辑实测；能力卡片默认白名单含 read |
| NL2SQL Skill（M2） | `resources/skills/sql-generator`：原件迁移自 Trae 项目；知识库（表结构/术语/示例/值域）随 skill 携带，xlsx 预转换 md；去 bash/python 依赖、AskUserQuestion 改对话反问、输出改会话内 | 成员能力只读工具边界；真实 DeepSeek 多轮验证通过 |
| 上传存储（M3） | JSON base64 提交（路由 bodyLimit 32MB），落 `data/uploads/<userId>/<sessionId>/<uuid>-<净化文件名>`；扩展名+mime 双白名单（png/jpg/webp/log/txt/sql/md/csv/json）、≤20MB、单会话 ≤20 个；内容路由 `/api/uploads/:id/content` 仅 owner/admin | 需求书 §5.3/§7；不引入 multipart 依赖；清理策略暂缓（Q9） |
| 多模态消息（M3） | `POST .../messages` 带 `uploadIds`：图片读 base64 经 `AgentSession.prompt(text,{images})` 进 user content 块（Pi 转 OpenAI `image_url` data URL）；文本附件以绝对路径提示注入文本，Agent 用 read 读取 | Pi 内置 deepseek-flash 声明 input:["text","image"]；**Pi 会丢弃无法解码的图片**（文本留 "[Image omitted…]" 提示），夹具/用户文件需为真实图片 |
| 运维排查卡片（M3） | 一期以 Profile 系统提示词定义排查 persona（识别→原因排序→只读排查步骤→处置）；专属运维 Skill 迁移留 M4 | 真实截图+日志双附件验证通过 |
| 方案沉淀（M4） | 对话页完成后按钮触发蒸馏消息 → playbook-distill skill 输出 ```playbook JSON 块 → 前端解析预填编辑弹窗 → POST 创建即 pending → 管理员审核（通过/编辑后通过/驳回附意见/下架）；写路径全在我们的 API（权限+审计），模型不直接落库 | 需求书 §5.4；闭环实测通过 |
| 方案检索（M4 / Phase 2） | Custom Tool `search_playbooks`/`get_playbook`/`get_knowledge_image`（extensions 定义 schema、server 注入 repo 回调）；FTS5 trigram + BM25 十列加权（title/error_codes 5.0，body 1.0），短词 LIKE 兜底，返回 `score/matchedFields/snippet/origin/version`；knowledge-search skill 先给候选让运维判断。完整匹配机制见 [知识检索匹配机制.md](知识检索匹配机制.md) | DB 访问不进 extensions 包；命中后 Agent 标注方案 id 并沿用其步骤 |
| 方案生命周期（M4） | pending/rejected 仅 owner 可读可改（提交前修正）；published 全员可检索/工具读取；驳回必填意见；下架即出检索 | 路由测试覆盖越权 404/403 |
| 知识反馈与复审（Phase 3） | `knowledge_feedback` 记录有帮助/没帮助并累计计数，帮助率小幅影响排序；`knowledge_search_events` 记录检索与零命中；`lastVerifiedAt` 超过 180 天进入待复审，管理员可「确认仍有效」 | 反馈、统计、复审路由均有测试；看板展示命中率/有帮助率/高频未命中 |
| 知识导入（v0.1.0） | 迁移 0006：playbooks 增 11 列（type/origin/body_md/images_json/source_*/confidence/metadata_verified/parent_*/section_path/prerequisite）；`scripts/import-knowledge.mjs` 确定性 id 幂等导入；`data/knowledge/<playbookId>/` 图片目录 + `GET /api/knowledge/:id/images/:file`（只服务条目登记过的文件名）；FTS5 扩到 10 权重（含 body），`origin=dingtalk` 降权、`metadata_verified` 提权 | docs/钉钉知识库导入改造方案.md；4 条历史文档已导入 |
| 沉淀附件转存（v0.1.0） | 提交知识条目时把证据附件复制到 `data/knowledge/<playbookId>/01-N.ext` 并写入 images_json；`scripts/migrate-playbook-attachments.mjs` 补迁历史条目；证据图渲染优先读知识目录、回退 uploads | 知识条目拥有独立图片副本，与会话生命周期解耦 |
| 会话硬删除清理（v0.1.0） | `DELETE ?hard=true` 同步清理 JSONL、`data/uploads/<userId>/<sessionId>/`、`data/workspaces/<wid>/<sid>/`、uploads 行、knowledge_feedback 行；路径守卫：必须落在 dataRoot 内且目录名等于会话 id（session-cleanup.ts） | 防止 data/ 随删除操作膨胀；软删除（归档）仍不清理 |
| 工具清单单一来源（v0.1.0） | `GET /api/tools/catalog`（server 端 tool-catalog.ts 汇总 BUILTIN/CUSTOM）；能力编辑页与调试台共同渲染，发布门校验工具名；前端硬编码清单已删除 | 卡片维护 == 实际可用 |
| 导入条目编辑（v0.8.0） | `GET/PUT /api/admin/playbooks/:id/source` + `POST .../images`：整篇 Markdown 双向转换（`packages/shared/knowledge-md.ts`，导入器与编辑器共用解析/校验），保存时回写全部字段（FTS 触发器重建索引）；导入器改 `insertImportedPlaybook` **只插不覆** | 单一真相源（数据库）；round-trip 34/34 真实条目零漂移 |
| 思考强度（v0.5.0） | `AgentRuntime.getThinkingLevel/setThinkingLevel` → `GET|POST /api/workspaces/:wid/sessions/:sid/thinking-level`；PiAdapter 直通 `AgentSession.setThinkingLevel`（SDK 钳制 + 持久化到会话 JSONL）；对话页发送按钮右侧下拉（默认 high，deepseek-flash 可用 off/low/high/max）。注意：DeepSeek compat 未声明 `supportsReasoningEffort`，API 层面不发 `reasoning_effort` 字段，仅 `thinking: {type}` | 会话级状态随会话文件恢复 |
| 统计查询（v0.1.0） | `GET /api/workspaces/:wid/mystats?days=N`（1–365）：按登录用户过滤，返回概况/日趋势/按能力分布/知识状态分布；前端 `/stats`，纯 SVG 双序列柱图 | 成员只看自己；dev 看全工作区 |
| 数据维护（v0.1.0） | `GET|POST /api/admin/maintenance/orphans(/clean)` + `/admin/maintenance` 页：孤儿判定只依据 `session_file`/`cwd` 与现存会话 id（JSONL 文件名里的 Pi 侧 id 与行主键是两套 id，绝不交叉比对）；共享 cwd 目录与知识库图片受保护；清理前重扫 + 审计 | 2026-12-08 误删事故的回归用例固化 |

## Session 生命周期

1. `POST /api/workspaces/:wid/sessions`：成员必须携带 `capabilityId`（且能力须已发布），拒绝创建通用会话；管理员/debug 可建通用会话。→ PiAdapter.createSession → Pi 写 JSONL 到 `data/sessions/<wid>/` → DB 存 `sessionFile`/`cwd`/metadata → 绑定事件订阅。
2. `POST .../messages` → 确保 session 在内存（不在则用 `sessionFile` 恢复并重新绑定）→ 建 Task(running) → `session.prompt()` → SSE 推 `text_delta`/`tool_call_*` → 完成/失败更新 Task 与 Session。
3. `POST .../interrupt` → `session.abort()` → Task/Session 标记 interrupted。
4. `GET .../events` → SSE 订阅；`DELETE .../sessions/:sid` → dispose + archive。
5. Backend 重启后：DB 仍有 session 元数据；首次访问 history/messages 时按 `sessionFile` 自动恢复。

## 数据目录（data/）

> 每类文件的字段、敏感性、备份与 Git 收纳建议见 [数据存储清单](./数据存储清单.md)。

| 路径 | 内容 | 说明 |
| --- | --- | --- |
| `workbench.db` | 业务库：用户、会话元数据、任务、上传记录、能力、方案、审计 | 需备份 |
| `sessions/<workspaceId>/<timestamp>_<piSessionId>.jsonl` | Pi 会话转录：消息、工具调用、图片 base64 | history 的事实来源；hard delete 会删文件 |
| `uploads/<userId>/<sessionId>/<uploadId>-<name>` | 原始附件 | 按用户+会话隔离；内容走 `/api/uploads/:id/content`；hard delete 已同步清理，软删除（归档）暂不清理 |
| `knowledge/<playbookId>/` | 知识条目自有图片（导入与沉淀转存，命名 `01-N.ext`） | 删除会话不影响；删除知识条目目前**不会**清理该目录（欠账） |
| `logs/workbench-YYYY-MM-DD.log` | 后端可读文本日志（本地时间 + 时区偏移） | Fastify/Pino 输出走同一套格式化；同时输出控制台；可用 `WORKBENCH_LOG_LEVEL` 调整级别 |
| `workspaces/<workspaceId>/<sessionId>/` | Agent 工作目录（cwd），按会话隔离 | 工具写文件落这里；⚠️ **hard delete 已同步清理**（2026-12-08 起）；老会话 cwd 可能指向共享目录（见 agent_sessions.cwd） |
| `secure/auth.json` | 历史遗留凭证模板 | 运行时已不读取，可删除 |

> ⚠️ 原「硬删除会话暂不自动清理 uploads/workspaces 目录」的说明已过时：v0.1.0 起硬删除会同步清理（软删除仍保留全部文件）。

## 安全边界（当前）

- 所有 Repository 查询按 `workspaceId` 过滤；团队模式再按 `userId` 过滤会话/任务；跨 workspace 访问由 `preHandler` 校验 principal 与 URL 一致，不一致返回 403（有测试）。
- **M1 起有真实认证**：团队模式（`WORKBENCH_DEV_AUTH=false`）未登录 401、成员访问管理面 403、会话按 owner 隔离。开发模式仍为调用方声明（header），仅限本机，**不得暴露公网**。
- 密码 scrypt 哈希落库；登录失败限流（5 次/15 分钟）；停用账号与重置密码立即吊销其会话；审计记录带操作者 userId。
- 默认工具白名单为 `read/grep/find/ls` + 知识库工具（search_playbooks / get_playbook / get_knowledge_image）；**不含 bash/edit/write**。Profile 未配置工具时回退为该默认；显式配置后以配置为准（未列出的自定义工具不注册）。
- API Key 来自服务端环境变量（`DEEPSEEK_API_KEY` 等），通过 `EnvCredentialStore` 进入进程内存；不落盘、不经过 auth.json 文件锁、前端 API 不返回凭证。`.env` 是唯一明文位置（gitignored）。

## 已知限制（更新于 2026-12-08，v0.1.0）

- 单 Backend 实例；SQLite 单写者；不支持多实例水平扩展。
- Skill 的 name/description 由 Pi 在**请求模型时**动态注入 `<available_skills>`（不在 `session.systemPrompt` getter 中）。已用真实对话验证模型能看到并列出 skill（A12 完成）。模型需主动用 `read` 工具加载 SKILL.md 全文，因此工具白名单必须含 `read`。
- 前端所有无 body 的请求（DELETE 等）**不能带 `Content-Type: application/json`**，否则 Fastify 返回 400（`FST_ERR_CTP_EMPTY_JSON_BODY`）；`api.ts` 已按 body 是否存在条件设置 header。
- 前端（P1）已接入运行中「插话」（steer）、会话重命名/归档/真删除、删除与中断的二次确认；SSE 断线由 EventSource 自动重连，重连后重新拉取 history 补齐，不重放漏掉的事件。详见 [前端重构方案.md](前端重构方案.md)。
- MCP 未接入（`createMcpExtension` 需显式配置）。
- 团队工作台 M1–M4 已完成（账号、能力卡片、上传多模态、沉淀闭环）；**M5 加固未完成：审计查询页仍是占位、docker-compose 未实测、备份策略未落地**。前端 P0–P3 已完成；v0.1.0 新增成员端统计查询与管理端数据维护。
- 全局 `~/.pi/agent/skills` 的内容不会进入工作台会话（M2 来源隔离）；维护者本机 Pi 交互不受影响。
- SSE 只推实时事件，不重放历史；历史走 `GET .../history`。
- 软删除（归档）会话不清理任何磁盘文件；会话截图双份存储（JSONL base64 + uploads 原件）；删除知识条目不清理其图片目录——均见 [待办清单](待办清单.md) G 节。
