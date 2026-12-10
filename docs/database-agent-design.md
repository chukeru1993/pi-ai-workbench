# Agent 业务测试数据库只读查询：设计方案

> 状态：P1（连接管理）、P2（Agent 查询）、P3（工具卡片与查询审计）已实现。  
> 日期：2026-12-10  
> 目标：Agent 在回答 HIS/EMR/平台问题、生成 SQL 时，能连接对应业务测试库，执行只读查询验证数据；前台提供数据库连接维护窗口；Agent 不可更新/删除数据。

## 1. 目标与边界

### 1.1 目标

| 能力 | 说明 |
| --- | --- |
| 连接维护 | 管理后台新增/编辑/停用/删除数据库连接，支持连接测试 |
| 多数据库 | SQL Server（HIS）、Oracle（EMR 结构化病历、平台新 HIS） |
| Agent 查询 | Agent 可列出可用连接、查看表结构、执行任意只读 SQL、拿到结果 |
| 只读保证 | 数据库只读账号、SQL 校验、查询限制与能力白名单三层防护 |
| 可追溯 | 每次 Agent 查询记录连接、会话、用户、SQL、耗时、行数、结果状态 |
| 数据隔离 | 连接按 workspace 隔离，按能力（capability）授权 |

### 1.2 非目标（本期不做）

- 不允许 INSERT/UPDATE/DELETE/MERGE/DDL/存储过程调用
- 不接生产库；只允许 `environment = test`
- 不做数据导出、图表、定时查询
- 不做 SSH 隧道、堡垒机集成
- 不做事务回滚/只读事务控制，依赖测试库 + 只读账号
- 不做用户级数据库账号，统一使用服务账号（只读）

## 2. 总体架构

```
┌────────────────────┐      管理连接/测试      ┌──────────────────────────┐
│ 管理后台            │ ────────────────────> │ apps/server              │
│ /admin/databases   │                       │  /api/admin/db-connections│
└────────────────────┘                       │           │              │
                                             │           v              │
┌────────────────────┐      db_* 工具调用     │  packages/db-gateway     │
│ Agent (Pi runtime) │ ────────────────────> │  - 连接池                │
│ 会话/能力/工具      │ <──────────────────── │  - SQL 只读校验          │
└────────────────────┘      结果/错误         │  - 查询审计              │
                                             └───────────┬──────────────┘
                                                         │ TCP
                                             ┌───────────v──────────────┐
                                             │ SQL Server / Oracle 测试库│
                                             │ （只读账号）              │
                                             └──────────────────────────┘
```

关键决策：

1. **不用 bash + sqlcmd/sqlplus**。无法保证只读、凭据会暴露在命令行、结果处理与审计困难。
2. **不用通用 MCP 数据库服务**作为一期方案。当前项目已有自定义工具机制（`search_playbooks` 等），原生工具更容易做能力授权、审计和 UI 展示；MCP 可作为二期对外复用方案。
3. **新增独立 `packages/db-gateway`**，只负责连接、校验、执行、审计，不掺业务路由；server 路由和 Agent 工具都复用它。

## 3. 数据模型

### 3.1 `db_connections`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | TEXT PK | UUID |
| workspace_id | TEXT | 所属 workspace |
| name | TEXT | 显示名，如「HIS 测试库」 |
| kind | TEXT | `sqlserver` / `oracle` |
| host | TEXT | 主机/IP |
| port | INTEGER | 默认 1433 / 1521 |
| database_name | TEXT | SQL Server 库名；Oracle 填 SID |
| username | TEXT | 只读账号 |
| password_enc | TEXT | AES-256-GCM 密文，格式 `v1:iv:tag:data` |
| options | TEXT(JSON) | `encrypt`、`trustServerCertificate`、`schema` 等 |
| environment | TEXT | 固定 `test`（本期只允许 test） |
| enabled | INTEGER | 是否启用 |
| max_rows | INTEGER | 默认 100，上限 200 |
| timeout_ms | INTEGER | 默认 15000，上限 60000 |
| last_tested_at | TEXT | 最近测试时间 |
| last_test_ok | INTEGER | 最近测试结果 |
| last_test_message | TEXT | 脱敏后的测试信息/错误 |
| created_by / created_at / updated_at | TEXT | 审计字段 |

约束：`UNIQUE(workspace_id, name)`；密码永不出现在 API 响应、日志、审计详情中。

### 3.2 `capability_db_connections`

| 字段 | 说明 |
| --- | --- |
| capability_id | 能力 ID |
| connection_id | 连接 ID |

用于能力级授权。也可以复用 capabilities 的 JSON 配置，但独立表便于删除连接时级联清理。建议独立表。

### 3.3 `db_query_audits`

| 字段 | 说明 |
| --- | --- |
| id | UUID |
| workspace_id / session_id / user_id | 归属 |
| connection_id | 连接 |
| sql_text | 原始 SQL（只存 SQL，不存结果数据） |
| status | `ok` / `rejected` / `timeout` / `db_error` |
| error_code | 结构化错误码 |
| duration_ms / row_count / truncated | 执行指标 |
| created_at | 时间 |

保留策略：默认 90 天，后台定时清理；不记录查询结果，避免患者数据落盘。

## 4. 连接管理前台

### 4.1 页面：`/admin/databases`

列表列：名称、类型、地址、库/SID、环境、状态、最近测试、操作。

操作：新增、编辑、测试连接、启用/停用、删除（自定义 Dialog 确认）。

### 4.2 新建/编辑表单

| 字段 | 控件 | 说明 |
| --- | --- | --- |
| 名称 | Input | 必填，workspace 内唯一 |
| 类型 | Combobox | SQL Server / Oracle |
| 主机 | Input | 必填 |
| 端口 | Input(number) | 默认按类型联动 |
| 数据库/SID | Input | SQL Server 库名；Oracle SID |
| 用户名 | Input | 只读账号 |
| 密码 | Input(password) | 新建必填；编辑留空表示不修改 |
| 加密连接 | Checkbox | SQL Server `encrypt` |
| 信任证书 | Checkbox | 测试库自签证书时使用 |
| 查询超时 | Input(number) | 默认 15000ms |
| 最大行数 | Input(number) | 默认 100 |
| 启用 | Switch | 停用后 Agent 不可见 |

表单约束遵循现有规范：所有输入 `min-w-0`、下拉使用共享 Combobox、确认使用 Dialog、无内联样式。

### 4.3 连接测试

- 服务端执行，不走浏览器直连。
- SQL Server：`SELECT @@VERSION AS version, DB_NAME() AS database_name`
- Oracle：`SELECT banner FROM v$version WHERE ROWNUM = 1`，失败则回退 `SELECT 1 FROM DUAL`
- 返回：耗时、版本、库名；错误信息脱敏（不返回密码、连接串）
- 测试结果写入连接记录，列表显示「最近测试成功/失败」

## 5. Agent 工具设计

新增 3 个自定义工具，归入「数据库工具」分组，可在能力配置里勾选：

### 5.1 `db_list_connections`

无参数。返回当前会话/能力可用的连接（不含账号密码）：

```json
[
  { "id": "db_xxx", "name": "HIS 测试库", "kind": "sqlserver", "database": "HISDB", "environment": "test" },
  { "id": "db_yyy", "name": "EMR 测试库", "kind": "oracle", "database": "EMRDB", "environment": "test" }
]
```

### 5.2 `db_describe`

参数：

```json
{ "connectionId": "db_xxx", "schema": "dbo", "table": "brryxx" }
```

返回：

- 不传 table：schema/表清单（最多 500 条）
- 传 table：列名、类型、可空、注释
- SQL Server 查 `INFORMATION_SCHEMA` / `sys.*`
- Oracle 查 `ALL_TABLES` / `ALL_TAB_COLUMNS`，按 `OWNER` 过滤
- 输出限 50KB，超出截断并标记

### 5.3 `db_query`

参数：

```json
{ "connectionId": "db_xxx", "sql": "SELECT TOP 10 ...", "maxRows": 50 }
```

返回：

```json
{
  "columns": ["BRID", "BRXM"],
  "rows": [{ "BRID": "0001", "BRXM": "张三" }],
  "rowCount": 10,
  "truncated": false,
  "durationMs": 42,
  "connection": { "id": "db_xxx", "name": "HIS 测试库", "kind": "sqlserver" }
}
```

约束：

- `maxRows` 服务端强制上限 200，默认 100
- 单单元格超长文本截断到 2000 字符；总输出上限 64KB
- 二进制返回 `<binary N bytes>`，日期统一 ISO 字符串
- 错误返回结构化错误码：`CONNECTION_NOT_FOUND` / `NOT_ALLOWED` / `SQL_REJECTED` / `TIMEOUT` / `DB_ERROR`
- 不向 Agent 暴露 host/port/username/password

### 5.4 工具可用性

- 能力配置新增「数据库连接」多选区，只列出当前 workspace 下已启用的 test 连接
- 只有勾选了连接，且勾选了 `db_*` 工具的能力，Agent 才能调用
- 未授权连接在工具层直接返回 `NOT_ALLOWED`，不依赖提示词约束
- 调试台工具列表同步展示所有 `db_*` 工具（不隐藏）

## 6. 只读与安全设计（三层）

### 第一层：数据库账号（由你方配置，最重要）

- 账号与授权由你方负责；本方案假设连接账号仅具备 SELECT 权限
- 为每个测试库创建专用只读账号：
  - SQL Server：仅 `db_datareader`，禁用 `db_datawriter`、`db_ddladmin`、`db_owner`；禁用 `xp_cmdshell`
  - Oracle：仅授予所需 schema 的 `SELECT`（或 `SELECT_CATALOG_ROLE` 用于元数据），不授予 `INSERT/UPDATE/DELETE/EXECUTE`
- 这是唯一能防住所有 SQL 花样的层；应用层校验是补充，不是替代

### 第二层：SQL 校验器

- 只允许单条语句，首 token 必须是 `SELECT` 或 `WITH`
- 先剥离字符串字面量和注释，再做关键字扫描，避免误判/绕过
- 禁止关键字（不区分大小写）：
  - DML/DDL：`INSERT` `UPDATE` `DELETE` `MERGE` `UPSERT` `REPLACE` `DROP` `ALTER` `CREATE` `TRUNCATE` `RENAME`
  - 权限/事务：`GRANT` `REVOKE` `COMMIT` `ROLLBACK` `SAVEPOINT` `SET` `USE` `BEGIN` `DECLARE`
  - 过程/外部：`EXEC` `EXECUTE` `CALL` `OPENROWSET` `OPENQUERY` `OPENXML` `BULK`
  - 危险前缀：`xp_` `sp_` `DBMS_` `UTL_`
  - 锁/写入：`INTO`（防 SELECT INTO）、`FOR UPDATE`、`LOCK`、`WAITFOR`
- 禁止多语句：字符串外的 `;` 只允许出现在末尾；禁止 `GO`
- 方言差异：
  - SQL Server 允许 `TOP`、`WITH (NOLOCK)`，禁止 `SET`/`USE`
  - Oracle 11g 使用 `ROWNUM`，`FETCH FIRST` 仅 12c+；禁止 PL/SQL 块、`ALTER SESSION`

### 第三层：执行限制与业务授权

- 查询超时（默认 15s，管理前台可调，上限 60s）触发取消：SQL Server `request.cancel()`，Oracle `connection.break()`
- 结果集按 `maxRows + 1` 流式读取，读满即取消，避免大结果拖垮服务
- 连接池每库最多 10 个连接，空闲 60s 回收；连接更新/删除时关闭对应池，服务退出时关闭全部池
- 不做事务回滚/只读事务控制：测试库 + 只读账号已能阻断写入，避免额外复杂度
- `environment` 固定 test；本期不接生产库
- 连接按 workspace 隔离
- 能力级连接白名单；能力勾选后所有可使用该能力的成员都能查，不按角色额外限制
- 成员无直接 SQL API，只能通过 Agent 工具
- 限流：每会话每分钟最多 30 次查询

## 7. 凭据加密

- 算法：AES-256-GCM
- 密钥来源优先级：
  1. 环境变量 `DB_CONNECTION_KEY`（32 字节 base64）
  2. 未配置时，首次启动生成 `data/.db-connection-key`（权限 0600），并在启动日志提示备份
- 存储格式：`v1:<iv_b64>:<tag_b64>:<ciphertext_b64>`
- 密钥变更后旧密文无法解密：API 返回明确错误，要求管理员重新录入密码
- `.env` 模板、日志、审计、API 响应均不出现明文密码
- Windows 离线包需在升级说明中强调「备份 data 目录时同时备份密钥」

## 8. 后端接口

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/admin/db-connections` | admin | 列表（脱敏） |
| POST | `/api/admin/db-connections` | admin | 新建 |
| PATCH | `/api/admin/db-connections/:id` | admin | 修改；密码留空不更新 |
| DELETE | `/api/admin/db-connections/:id` | admin | 删除，级联清理能力关联 |
| POST | `/api/admin/db-connections/:id/test` | admin | 测试连接 |
| GET | `/api/admin/db-query-audits` | admin | 查询审计，支持连接/用户/状态筛选 |

Agent 工具不经过这些 HTTP 接口，而是在 server 内部调用 `db-gateway`，上下文包含 workspace/session/user/允许的连接集合。

## 9. 前端页面改动

| 页面 | 改动 |
| --- | --- |
| 管理后台导航 | 新增「数据库连接」入口（建议放在「数据维护」分组） |
| `/admin/databases` | 新建页面：列表、表单、测试连接 |
| 能力管理 | 编辑能力弹窗新增「数据库连接」多选；工具列表新增「数据库工具」分组 |
| 调试台 | 工具列表展示 `db_*`；能力勾选后可在调试会话里直接验证 |
| 审计页 | 现有审计页补数据库连接动作标签；新增 `/admin/db-audits` 查询审计页（连接/用户/状态/日期筛选、分页、SQL 查看） |
| 聊天工具卡片 | 新增 DB 查询卡片：连接名/类型、SQL 代码块、耗时、行数、截断标记、结果表格（最多 50 行） |
| 历史恢复 | 工具调用参数/结果随 SessionMessage 保存；大结果按同一 64KB 上限截断 |

## 10. 代码/包结构建议

```
packages/db-gateway/
  src/
    types.ts            # DbConnection, QueryResult, QueryError
    crypto.ts           # AES-256-GCM 加解密
    validate.ts         # 只读 SQL 校验（方言）
    drivers/
      sqlserver.ts      # mssql/tedious
      oracle.ts         # oracledb thick + Instant Client
    pool.ts             # 连接池管理
    execute.ts          # 校验 + 执行 + 超时 + 行数限制 + 审计
    index.ts

apps/server/src/
  routes/db-connections.ts   # 管理端 CRUD/test
  tools/db-tools.ts          # db_list_connections / db_describe / db_query
```

依赖选择：

- SQL Server：`mssql`（底层 `tedious`，纯 JS，Windows 离线包友好）
- Oracle：`oracledb` + Instant Client（thick mode）
  - Oracle 11g 不支持 thin mode（thin 仅支持 12.1+），也没有可靠的纯 JS 替代方案
  - 当前 `oracledb` 26.x 要求 Oracle Client 19c+；19c 客户端可连接 11.2 及更高版本
  - 使用 Instant Client Basic Light（19.33 压缩包约 80MB，解压即用，无需安装完整 Oracle 客户端、无需 ORACLE_HOME）；离线包默认不内置（避免包体膨胀），部署时手动放置并通过 `ORACLE_CLIENT_LIB_DIR` 指定目录
  - 连接串按 SID 构造：`(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=...)(PORT=1521))(CONNECT_DATA=(SID=...)))`
  - 版本兼容：同一份 Instant Client 可连接 11g 及后续 19c/21c/23ai（以 Oracle 客户端-数据库兼容矩阵为准）；数据库升级不需要改代码，按需替换 Instant Client 目录即可；若未来所有库都升到 12.1+，可切回 thin mode 去掉客户端
  - 备选是 JDBC thin 边车（需 JVM），复杂度更高，不推荐

## 11. 提示词与 Skill

新增内置 Skill：`db-verification`

```markdown
name: db-verification
description: 在回答 HIS/EMR/平台问题或生成 SQL 时，连接业务测试库做只读验证

工作流：
1. 判断问题属于 HIS（SQL Server）、EMR（Oracle）还是平台新 HIS（Oracle）
2. 调用 db_list_connections 找到目标连接
3. 用 db_describe 确认 schema/表/字段，禁止猜表名
4. 编写只读 SQL，调用 db_query 验证
5. 回答中标注：连接名、验证时间、查询结论；未验证的部分明确说明
6. 不尝试任何写入；需要改数据时提示用户走人工流程

方言提示：
- SQL Server：TOP、WITH (NOLOCK)、INFORMATION_SCHEMA
- Oracle：11g 用 ROWNUM（FETCH FIRST 仅 12c+）、ALL_TABLES/ALL_TAB_COLUMNS、大小写敏感
```

能力建议：

- HIS 产品运维问题排查：勾选 HIS 连接 + `db_*` + `db-verification`
- SQL 生成类能力：勾选对应连接 + `db_*` + `db-verification`
- 其他能力默认不勾选，避免误查

## 12. 审计与可观测性

- 每次连接 CRUD/测试写现有审计：`db_connection.create/update/delete/test`
- 每次查询写 `db_query_audits`：SQL、耗时、行数、状态、错误码
- 不记录结果数据；日志不打印密码/完整连接串
- 管理端可按连接、用户、时间、状态筛选
- 指标建议：查询次数、失败率、P95 耗时、超时次数

## 13. 分期计划

| 阶段 | 内容 | 验收 |
| --- | --- | --- |
| P1 连接管理 | 数据表、加密、CRUD、测试连接、管理页面 | 能成功测试 SQL Server + Oracle 测试库；密码不回显 |
| P2 Agent 查询 | db-gateway、SQL 校验、db_query/db_describe/db_list_connections、能力授权 | Agent 能查数据；UPDATE/DELETE 被拒绝；超时/行数限制生效 |
| P3 体验与审计 | DB 工具卡片、审计页、db-verification Skill | 全链路可追溯 |

P1/P2/P3 已落地：`packages/db-gateway`、`apps/server/src/routes/db-connections.ts`、`apps/server/src/db-agent.ts`、`packages/extensions/src/db-tools.ts`、`/admin/databases`、`/admin/db-audits`、聊天数据库工具卡片、能力编辑页数据库多选、`resources/skills/db-verification/SKILL.md`。

## 14. 测试计划

- 单元：SQL 校验器（允许 SELECT/CTE；拒绝 DML/DDL/EXEC/多语句/注释绕过/字符串内关键字）、加密往返、DTO 脱敏
- 集成：管理端 CRUD/test（mock driver）、连接不存在/停用/越权、能力白名单、超时、行数截断
- 真实库手测：SQL Server / Oracle 各一条 SELECT；尝试 UPDATE/DELETE 确认被拒；确认无数据变化
- 部署验证：`mssql` 纯 JS 可直接运行；Oracle 11g 需随服务端部署 Instant Client Basic Light

## 15. 已确认决策

| 问题 | 决策 |
| --- | --- |
| SQL Server 认证 | SQL 账号（由你方配置） |
| 只读账号 | 由你方为测试库配置，仅 SELECT |
| 网络可达性 | 由你方保障，不在本方案范围 |
| 连接归属 | workspace 级 |
| 使用范围 | 跟能力配置走；能力勾选连接后所有成员可用 |
| 数据敏感度 | 不脱敏、不做表/字段黑名单 |
| 查询限制 | 默认 100 行 / 15s，管理前台可调 |
| Oracle 连接标识 | 先按 SID |
| 管理端 SQL 测试台 | 不做 |
| 事务回滚 | 不做 |
| P4 增强（schema 浏览器、结果导出、SSH 隧道、生产开关） | 不做 |

仅剩一项待确认：Oracle 11g 是否接受随服务端部署 Instant Client Basic Light（thick mode）。若不接受，需要改用 JDBC thin 边车（需 JVM），复杂度更高。
