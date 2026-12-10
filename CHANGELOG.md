# Changelog

## [0.8.6] - 2026-12-10

### Added

- **EMR 代码排查 Skill**：新增 `emr-code-investigation`，面向 .NET 电子病历系统；流程为「先查知识库，未命中再按窗体/页面或异常堆栈定位 → 事件处理 → 服务层 → SQL」，代码根目录、入口文件、模块映射、日志位置留占位待补全。
- **平台新 HIS 代码排查 Skill**：新增 `platform-his-code-investigation`，面向 Java / Spring 系统；按接口路径、页面名或异常堆栈定位 Controller/Service/Mapper 与 SQL，覆盖 MyBatis、Oracle 方言、事务、连接池等常见问题，代码位置留占位待补全。

### Removed

- **初始测试 Skill 下线**：移除 `development`、`productivity`、`research`、`writing` 四个初始示例 Skill；历史能力引用在读取 Profile 时自动过滤，避免发布校验报「Skill 不存在」。

## [0.8.5] - 2026-12-10

### Removed

- **`db_describe` 工具下线**：数据库工具只保留 `db_list_connections` 与 `db_query`；确认表结构改为用 `db_query` 查询 `INFORMATION_SCHEMA` / `ALL_TAB_COLUMNS`。同步删除网关 `describe` 接口、SQL Server/Oracle describe 实现、前端结构卡片与工具标签；历史能力白名单中的 `db_describe` 在读取 Profile 时自动过滤，避免发布校验报「工具不存在」；历史会话中的旧调用走通用工具卡片展示原始结果。

### Fixed

- **管理后台底部内容不可见**：后台外壳改为固定视口高度，页头与侧栏固定、内容区 `main` 独立滚动；用户管理、能力管理、Skill 管理、数据库连接、查询审计、审计与状态、知识看板改为固定高度工作区，页头/筛选固定、列表内部滚动，翻页始终可见。

### Docs

- `db-verification` Skill 更新为用 `db_query` 查元数据；数据库工具设计文档同步改为 2 个工具。

## [0.8.4] - 2026-12-10

### Fixed

- **SQL Server 查询报 `Connection is closed.`**：`db_query` 原先从连接池底层取 tedious 原始连接再构造 `mssql.Request`，在 `mssql` 12.x 下会被判定为连接未建立，导致测试连接、查表结构正常但查询必失败。改为标准 `pool.request()`，并把 `SET ROWCOUNT n`、用户 SQL、`SET ROWCOUNT 0` 放在同一批处理；测试连接与查表结构前补 `SET ROWCOUNT 0`，防止失败批处理在池连接上遗留行数限制。

### Docs

- Windows 部署文档新增「Oracle 数据库连接（可选）」：Instant Client 不随包分发，需要时手动放置并配置 `ORACLE_CLIENT_LIB_DIR`；同步更新部署文档与数据库设计文档。

## [0.8.3] - 2026-12-10

### Fixed

- **局域网 HTTP 下复制代码失败**：`navigator.clipboard` 仅在 secure context（HTTPS/localhost）可用，非安全环境降级为 `textarea + document.execCommand("copy")`，其他客户端通过 `http://IP` 访问时复制不再报「复制失败」。
- **审计时间时区错误**：`/admin/audit` 不再直接截断 UTC 字符串展示，统一按本地时区格式化；审计与数据库查询审计的日期筛选改为 `date(created_at, 'localtime')`，与界面展示的本地日期一致。
- **方案沉淀解析不稳定**：草稿解析兼容模型输出 json 围栏或无语言围栏（SQL 等非 JSON 块自动跳过），并从最后往前取最新有效草稿；点击「沉淀方案」先清除上一次遗留错误，回复匹配改为锚定本次触发消息，修复上次失败后再次点击静默不弹框的问题。

### Changed

- **能力编辑弹窗布局**：加宽至 1100px，宽屏改为「基础信息 / 绑定 Agent Profile」两栏；一句话描述改为多行输入；系统提示词移入左栏；工具与 Skills 显示已选数量，Skills 与数据库连接在区块内滚动，左侧输入框自适应撑满高度。

### Docs

- 补齐 CHANGELOG 遗漏的 0.8.0、0.8.1、0.8.2 记录。

## [0.8.2] - 2026-12-10

### Changed

- **审核页编辑按钮顺序与样式**：「编辑正文」移到「下架 / 重新发布」之后，与「编辑内容」同一位置，切换条目不再跳位；两个编辑按钮统一 outline 样式 + Pencil 图标，仅文案区分。

## [0.8.1] - 2026-12-10

### Changed

- **审核页编辑入口位置**：「编辑正文」按钮移至详情头部动作区，与「确认仍有效」「下架」并列，底部只保留一行说明文字。

### Fixed

- **编辑器预览图片解析**：`MarkdownEditor` 新增 `resolveImageSrc`，经 `previewOptions.urlTransform` 把 `img/xx.png` 改写为 `/api/knowledge/<id>/images/xx.png`，其余 URL 仍走协议白名单。

## [0.8.0] - 2026-12-10

### Added

- **导入条目整篇 MD 编辑**：新增 `GET|PUT /api/admin/playbooks/:id/source`（整篇 Markdown 编辑，校验失败逐条返回且不落库，保存后 FTS 触发器重建索引）与 `POST .../images`（补图）；审核页新增 `KnowledgeEditorDialog`（整篇编辑 + 添加图片 + 错误清单），替换「不支持编辑正文…重导」提示。
- **共享知识 Markdown 解析器**：`packages/shared/knowledge-md.ts` 下沉解析/序列化/校验（`parseKnowledgeEntry` / `renderKnowledgeMd` / `validateKnowledge`），导入器与服务端共用同一套语法，真实 34 条导入条目 round-trip 34/34 零漂移。

### Changed

- **导入器只插不覆**：`insertImportedPlaybook` 同 id 已存在时返回 skipped，显示「已存在(跳过)」，重跑同一目录是安全空操作；导入后的修订统一走后台编辑器，归档目录只作留档。
- **repository**：`updatePlaybook` 支持回写 `bodyMd` / `type` / `images` / `source` / `confidence`。

### Docs

- architecture.md 新增「导入条目编辑（v0.8.0）」；知识库导入格式规范同步更新导入与修订流程。

## [0.7.1] - 2026-12-10

### Fixed

- **Windows 离线包缺少 db-gateway**：`scripts/package-windows.mjs` 现在会把 `@workbench/db-gateway` 复制到包内 `node_modules`，并在打包形状检查中验证其 `dist/index.js`，修复 GitHub Actions smoke test 的 `ERR_MODULE_NOT_FOUND`。

## [0.7.0] - 2026-12-10

### Added

- **数据库连接管理（P1）**：新增 `db_connections` 表/迁移 0008 与 `packages/db-gateway`；管理后台 `/admin/databases` 支持新增、编辑、启停、删除和测试连接。连接密码使用 AES-256-GCM 加密存储、不回显；SQL Server 走 `mssql`，Oracle 走 `oracledb` thick mode（11g 需 Instant Client，按 SID 连接）；连接操作写入 `db_connection.*` 审计。
- **Agent 只读查询（P2）**：新增 `db_list_connections`、`db_describe`、`db_query` 三个 Agent 工具；能力可按连接白名单授权，且必须显式勾选 `db_*` 工具。执行层只允许单条 SELECT/WITH，限制行数、超时、单元格长度和 64KB 总输出，每会话 30 次/分钟限流；SQL Server/Oracle 连接池每连接最多 10 个连接、空闲 60s 回收；每次查询写入 `db_query_audits`。
- **工具卡片与查询审计（P3）**：聊天页新增数据库工具专用卡片，展示连接、SQL、结果表格（最多 50 行）、耗时、行数和截断标记；管理后台新增 `/admin/db-audits`，支持按连接、用户、状态、日期筛选，分页展示并弹窗查看完整 SQL。审计默认保留 90 天，服务启动及每日清理，并新增 `created_at` 索引。
- **db-verification Skill**：新增 `resources/skills/db-verification/SKILL.md`，规范连接发现、表结构确认、只读查询、失败处理和 Oracle 11g 方言。
- **备份增强**：内置数据备份纳入 `.db-connection-key`（0600），manifest 记录密钥是否包含及大小，恢复说明同步更新。

### Changed

- **Agent 自定义工具上下文**：会话创建/恢复时把能力 ID 带入运行时，数据库工具按能力连接白名单注入；能力编辑页新增数据库连接多选。
- **Oracle 11g 方言提示**：工具描述与文档统一改为 11g 使用 `ROWNUM`，`FETCH FIRST` 仅 12c+。

### Fixed

- **相关知识推荐**：改为按当前条目标题、产品、分类、标签和错误码走统一检索，排除自身并只对已发布条目开放，不再退化为最近更新列表。
- **数据库工具安全与展示**：修正空工具白名单绕过 `db_*` 勾选、仅勾 `db_query` 却缺少 `db_list_connections` 仍可发布、SQL Server 空结果集丢失列名等问题。

### Docs

- 新增 `docs/database-agent-design.md`，记录连接管理、Agent 工具、只读安全、审计与分期落地情况。

## [0.6.0] - 2026-12-09

### Added

- **会话自动命名**：首条用户消息发送后，服务端按消息首行自动生成不超过 20 字的会话名（去掉「请/帮我」等客套前缀）；手动改过名的会话不覆盖，「沉淀方案」触发消息不参与命名。
- **Skill 在线维护**：管理后台「Skill 管理」支持新建、导入单个 Markdown、编辑并保存 `resources/skills/<name>/SKILL.md`；新增 `GET/PUT /api/admin/skills/:folder/file` 与 `POST /api/admin/skills`，校验 YAML frontmatter（name/description、name 与目录一致、512KB 上限），写入 `skill.create` / `skill.update` 审计；列表新增编辑入口与目录字段。
- **可复用 Markdown 编辑器**：新增 `components/ui/markdown-editor.tsx`，基于 `@uiw/react-md-editor`（编辑 + 实时预览、工具栏、预览隐藏 frontmatter）；Skill 弹窗通过 `next/dynamic` 懒加载，`/admin/skills` 首屏 JS 从 509KB 降至 139KB。

### Changed

- **Skill 编辑弹窗与图片灯箱放大**：Skill 编辑弹窗最大宽度提升到 1500px、编辑区高度 600px；知识库/知识审核/聊天图片灯箱最大宽度 1700px、图片最高 88vh。
- 审计筛选新增 Skill 分组，资源列显示 Skill。

## [0.5.3] - 2026-12-09

### Added

- **知识审核页校对筛选**：新增加「待校对」「已校对」页签，按 `metadataVerified` 过滤，可与状态页签、搜索、分页叠加。
- **管理端知识搜索接口**：`GET /api/admin/playbooks/search-page` 复用成员端检索管线（FTS/BM25 + 产品/分类别名 + 同义词扩展 + LIKE 兜底），覆盖全部状态且不写入成员搜索统计；补充「管理端包含未发布条目、成员端不含未发布条目」的路由测试。

### Changed

- **知识审核页工作区**：≥1280px 改为固定高度双栏，标题与统计常驻，左右等高，左侧列表与右侧详情各自滚动；左栏加宽到 400px 并按每页 8 条分页；操作栏与详情页签固定在顶部，切换条目时详情回到顶部；提交人由 UUID 改为操作员显示名（查不到显示「未知用户」）。
- **知识库页工作区**：≥1280px 改为固定高度双栏、左右独立滚动；检索结果改为服务端分页（每页 8 条，复用 `offset` 接口），「我的提交」客户端分页；移除知识类型/产品/分类三个筛选框，仅保留顶部搜索框。
- **搜索体验统一**：审核页搜索改为与知识库同一套服务端检索（300ms 防抖，覆盖标题/标签/错误码/配置项/表名/正文），提示语与知识库一致；知识库仍只检索已发布条目。

## [0.5.2] - 2026-12-09

### Added

- **知识分类/同义词搜索与分页**：分类列表支持按名称或别名搜索，同义词组支持按组内任意词搜索；两者均按每页 8 条分页，显示总数与页码。修改搜索词、切换分类类型或新增成功后回到第 1 页，无匹配时显示空状态。

### Changed

- **知识分类页布局**：≥1280px 改为左右两栏（左侧类型切换/新增/分类列表，右侧同义词组），消除列表中间大片空白，同义词不再被少量产品顶出首屏；窄屏保持上下堆叠。
- **思考强度控件重做**：对话页发送区由带边框的内嵌下拉改为无边框的行内控件「思考强度 高 ⌄」，高度与发送按钮对齐，去掉嵌套边框与双箭头图标；弹层右对齐并勾选当前档位。

## [0.5.1] - 2026-12-09

### Changed

- **下拉框全站统一样式**：对话页思考强度、会话侧栏「全部能力/全部时间」、管理后台「用户角色」「审计动作/资源类型」「能力分类」，以及调试台的任务/会话筛选与 Profile 切换，全部由原生 `<select>` 换成共享 `Combobox`（`components/ui/combobox.tsx`，新增 `id` 以支持 Label 关联）；删除不再使用的 `ui/select`。展开面板统一为站点 Dropdown 样式，消除浏览器原生弹层在尺寸、圆角与深色模式上的差异。

### Fixed

- 思考强度的 React Query key 收敛到 `queryKeys.thinkingLevel(sessionId)`，消除 `useQuery` 与 `setQueryData` 两处手写字面量的漂移风险。

## [0.5.0] - 2026-12-09

### Added

- **对话页思考强度选择器**：发送按钮右侧新增「思考强度」下拉（关闭/低/高/最大，按模型支持档位显示），默认 high；改动即调 `POST /api/workspaces/:wid/sessions/:sid/thinking-level`，SDK 按模型能力钳制并把选择持久化到会话 JSONL（重进会话还原）。`GET` 同端点返回当前档位与可用档位；`AgentRuntime` 接口新增 `getThinkingLevel`/`setThinkingLevel`（PiAdapter 实现 + 全部测试桩）。审计 `session.thinking_level`。

## [0.4.0] - 2026-12-09

### Added

- **知识同义词组**：`knowledge_synonyms` 表（迁移 0007）+ 管理后台「知识分类」页新增「同义词组」维护区（逗号分隔添加、行内编辑、删除确认，如 患者,病人 / 就诊,接诊）。检索查询流水线新增**同义词扩展**：组内任一词出现在提问中，其余词自动参与 FTS/LIKE 匹配（双向生效；基础词占位优先，词表上限 12）。目的：让不同措辞的问题描述命中同一批知识。审计动作 `taxonomy.synonym_*`；仓储校验每组 ≥2 个不同的词。

## [0.3.0] - 2026-12-08

### Changed

- **管理后台导航**：改为贴左、通栏高的**左侧页签式侧栏**（激活项带左侧强调条），内容区随侧栏自适应撑满；所有管理页共用此壳，移动端保留横向页签回退。
- **知识审核列表列**：状态页签改为可换行的 chip（不再横向滚动），过滤框加大（h-9 / text-sm），列表列 340→360px。
- **审核详情「归档与元数据」重排**：检索元数据表单改 3 列网格、保存按钮右对齐；归档信息拆成独立卡片，改为「标签 + 等宽值」两列清单（长 ID 截断、悬停显示全文）；钉钉导入说明收进归档卡内。
- **员工端知识库页**：搜索与筛选独立为全宽顶栏（搜索框可一键清空，支持标题/关键字/错误码）；容器放宽到 1680px，左列表 32% / 右详情 68%；列表选中态改为浅蓝高亮；详情底部新增「相关知识」（复用分页检索接口取同产品/分类前 4 条，点击切换阅读）。
- **管理端知识审核页**：详情区改 Tab 结构——知识正文 / 相似历史 / 归档与元数据，相似历史与归档信息不再挤占正文首屏；操作栏 sticky 固定（含版本号与提交人）；正文 Tab 与员工端走同一渲染（证据包、问题原文、附件下载全部并入），文本附件保留「预览」；下架改为弹窗并支持填写原因（写入 reviewNote）。
- **版本对比**：`supersedesId` 存在时详情区出现「版本对比」入口，Dialog 内做行级 LCS diff（红 − 旧版独有 / 绿 ＋ 当前新增），数据来自版本链上的真实条目，只读不改数据。

### Added

- 公共组件 `knowledge/KnowledgeContent`：统一知识正文渲染（导入 Markdown 含目录/标题锚点/图片灯箱，结构化条目按固定段落），员工端与管理端共用；`ui/ImageLightbox` 抽为共享灯箱（聊天消息列表同步改用）；`Markdown` 组件支持标题锚点与图片点击回调（向后兼容）。

## [0.2.0] - 2026-12-08

### Added

- **数据备份（数据维护页右栏）**：`POST|GET /api/admin/maintenance/backups`。一键把 workbench.db（SQLite backup API 一致性快照，WAL 安全）+ sessions + knowledge + uploads + workspaces 打包到 `data/backups/<时间戳>/`，含 manifest.json；列表展示各部分文件数与体积。恢复 = 停服后整目录覆盖 data/（保留 .env）再重启。备份动作写审计日志（maintenance.backup）。G7 备份欠账的手动部分落地。
- **审计查询页（M5 收尾）**：`repo.queryAuditLogs`（操作者/动作前缀/资源类型/日期范围过滤 + 分页 total）+ `GET /api/workspaces/:wid/audit` 扩展查询参数；`/admin/audit` 占位页替换为过滤器 + 表格 + 分页的正式页面，动作本地化、删除/下架类红色标记。
- 孤儿扫描与备份在「数据维护」页**分栏展示**（左清理 / 右备份）。

### Docs

- 文档审计：architecture.md（v0.1.0 横幅 + 修正 6 处过时行 + 补 5 行决策）、pi-upgrade.md（工具白名单语义变更）、前端重构方案.md（状态改已完成）、知识库沉淀与检索落地方案.md（排序权重过时标记）、migration.md（Git 已建立）；待办清单新增 A14（审计页，本期完成）与 G 节数据治理欠账（G1–G7）。

## [0.1.0] - 2026-12-08

### Added

- **钉钉历史知识导入**：迁移 `0006` 为 `playbooks` 增加 11 列（`type`、`origin`、`body_md`、`images_json`、`source_url`、`source_title`、`confidence`、`metadata_verified`、`parent_id`、`section_path`、`prerequisite`）。
- `scripts/import-knowledge.mjs`：确定性 id、frontmatter 与固定段落解析、校验、清洗、图片落盘、幂等落库，零模型调用，可重复执行。
- 知识图片目录 `data/knowledge/<playbookId>/` 与读取路由 `GET /api/knowledge/:id/images/:file`（只服务条目登记过的文件名）。
- **沉淀时附件转存**：提交知识条目时把证据附件复制到 `data/knowledge/<playbookId>/` 并重命名为 `01-N.ext`，同时写入 `images_json`——知识条目自此拥有自己的图片副本。
- `scripts/migrate-playbook-attachments.mjs`：把历史条目的证据附件补迁到知识目录（幂等，原上传件保留至会话删除）。
- **会话硬删除同步清理磁盘**：删除 `data/uploads/<userId>/<sessionId>/`、`data/workspaces/<wid>/<sid>/` 与对应 `uploads` / `knowledge_feedback` 行，路径必须落在 dataRoot 内且目录名等于会话 id。
- **管理端「数据维护」页**：`/admin/maintenance` 展示孤儿文件报告并一键清理。判定只依据 `agent_sessions.session_file` / `cwd` 与现存会话 id（会话 JSONL 文件名里的 id 与行主键是两套 id，绝不交叉比对）；共享 cwd 目录与知识库自有图片受保护；清理前重新扫描并写审计日志。
- **成员端「统计查询」页**：`GET /api/workspaces/:wid/mystats?days=N` 按登录用户统计会话概况（总数/活跃天数/执行次数/知识提交与发布数）、日趋势（会话+知识提交双序列）、按能力分布、知识状态分布；`/stats` 页面含 7/30/90 天范围切换与纯 SVG 趋势图。
- 分页检索接口 `GET /api/playbooks/search-page`，返回 `{ hits, total }`，支持 `limit` / `offset` / `type`。
- `get_knowledge_image` 工具：把截图作为 image 内容块交给模型，Agent 可直接读图回答配置值、报错原文、按钮位置等问题。
- `GET /api/tools/catalog`：工具清单唯一来源，能力编辑页与调试台共同渲染。
- 管理端元数据编辑 `PATCH /api/admin/playbooks/:id/metadata`，含「元数据已人工校对」标记。
- 已下架条目的「重新发布」入口。

### Changed

- 检索 BM25 由 9 权重扩到 10（新增 `body`）；`origin=dingtalk` 降权、`metadata_verified` 提权，系数集中在 `repository.ts` 顶部常量。
- `agent_profiles.tools_json` 改为**权威白名单**：未列出的自定义工具不再注册，模型看不到也调不到；空数组回退为全部默认。升级时自动补齐历史 Profile 的知识库工具。
- `get_playbook` 改为显式白名单返回，补充 `bodyMd` / `images` / `type` / `origin` / `sourceTitle` 等字段，`bodyMd` 超 20k 字符截断。
- 知识审核页三栏改两栏，操作按钮移至详情顶部，归档信息与元数据可折叠。
- 知识库页「检索 / 我的提交」改为 tab，新增类型筛选与分页，列表行压缩为三层信息。

### Fixed

- 知识审核页重写时丢失的功能：相似历史与合并、来源会话与使用统计、问题原文、关键对话摘要、证据包为空提示。
- 知识审核页证据截图不可点击放大，且被 `object-cover` 裁切。
- 历史导入条目「编辑内容」半生效（结构化字段被改而 `body_md` 不变，详情页看不到却影响检索）；改为前端隐藏并由服务端返回 409 兜底。
- FTS5 不支持 `ALTER TABLE ADD COLUMN` 导致 `body` 列不生效，改为检测缺列后重建并回灌。
- LIKE 兜底列数由 9 增到 10 时参数填充未同步会导致参数错位。
- 发布门未校验工具名，卡片可能承诺一个永远调不到的工具。
- 证据图渲染优先读知识库自有副本，会话删除后不再依赖 uploads 记录。

### Docs

- 新增 `钉钉知识库导入改造方案.md`、`知识库导入格式规范.md`；同步 `数据存储清单.md`。
- 待办清单新增 D10（两条已发布条目的合并去重，暂不实施）。

## [0.0.3] - 2026-12-08

### Fixed

- 局域网通过 `http://服务器IP` 访问时 `crypto.randomUUID` 不可用导致的页面报错；前端统一改用带降级实现的 `newId()`。
- 后端日志改为可读单行文本（服务器本地时间 + 时区偏移），Fastify/Pino 输出走同一格式化，移除重复的请求日志。

### Changed

- Windows 包的 Node 运行时不再包含 `npm` / `npx` / `corepack` 及其 `node_modules`，减少上万个文件。
- 每次打包自动生成 `UPGRADE.txt`：明确每次必须替换、按依赖指纹决定、绝对不能动的目录，并附可复制的 `robocopy` 命令。

## [0.0.2] - 2026-12-07

### Fixed

- Windows 离线包内置 `rg.exe` / `fd.exe`（包根目录 `bin/`），`start-server.bat` 将其加入 `PATH` 并设置 `PI_OFFLINE=1`，修复内网环境 `grep` / `find` 因缺少二进制且无法访问 GitHub 而不可用的问题。
- 打包脚本增加外部工具清单（`EXTERNAL_TOOLS`）与产物断言，后续 Pi 新增同类工具时只需补一条下载配置。

### Docs

- 部署文档补充外部工具机制、Pi SDK 升级检查项，以及 `bash` 依赖 Git Bash 的说明。
- 待办清单记录启动时全量路径迁移为测试期临时逻辑（E1），稳定后需改为一次性迁移。

## [0.0.1] - 2026-12-07

### Added

- 团队工作台首版：能力中心、会话工作台、知识库、管理后台、调试台。
- 能力卡片绑定 Agent Profile、工具白名单、Skills 与系统提示词。
- 知识库方案沉淀、审核发布、检索、反馈与统计。
- 上传图片/文本附件、应用内图片预览、SSE 流式执行过程。
- Windows x64 离线包（内置 Node 运行时、无 npm/Docker 依赖）。
- 会话与附件路径改为相对 `WORKBENCH_DATA_ROOT`，支持整体拷贝 `data/`。
- 启动时自动迁移旧绝对路径，并重写会话 JSONL 中的旧 Skill/项目路径。
- 版本号、健康检查版本字段、Windows 包版本文件名。
- 后端文件日志：`data/logs/workbench-YYYY-MM-DD.log`。
