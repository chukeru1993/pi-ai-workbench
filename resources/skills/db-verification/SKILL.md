---
name: db-verification
description: 在回答 HIS/EMR/平台新 HIS 问题、编写或核对 SQL 时，连接业务测试库做只读验证。先发现可用连接、确认表结构，再执行单条 SELECT，并在回答中标注连接、验证时间和结论。触发词：查库验证、连测试库、确认数据、核对表结构、HIS 数据库、EMR 数据库、平台新 HIS、SQL 验证。
---

# 业务测试库只读验证

用于在回答业务问题前，用真实测试库验证表名、字段和数据结论，避免凭记忆猜表名或字段。

## 适用场景

- 回答 HIS（SQL Server）、EMR 结构化病历（Oracle）、平台新 HIS（Oracle）的数据问题。
- 编写 SQL 前确认 schema、表名、字段名、字段类型。
- 核对某个查询条件是否能查到数据、数据量级是否合理。
- 回答中需要说明“已查库验证”而不是“按经验推断”。

## 不适用场景

- 需要 INSERT / UPDATE / DELETE / DDL / 存储过程的场景。提示用户走人工 DBA 流程。
- 生产库。该技能只面向测试库，且只做只读查询。
- 用户没有为当前能力配置数据库连接时，不要猜测连接、表名或直接给出“已验证”的结论。

## 工作流

1. **判断库类型**
   - HIS：SQL Server。
   - EMR 结构化病历：Oracle。
   - 平台新 HIS：Oracle。
   - 不确定时先问用户或根据能力说明判断，不要混用方言。

2. **发现连接**
   - 调用 `db_list_connections`。
   - 返回空列表：说明当前能力未配置数据库连接，请管理员在「数据库管理」中配置并在能力中勾选；不要猜连接 ID。
   - 返回多个连接：按业务系统、连接名和库名选择，不确定时向用户确认。

3. **确认表结构（用 db_query 查元数据）**
   - SQL Server：查 `INFORMATION_SCHEMA.TABLES` / `INFORMATION_SCHEMA.COLUMNS`，带 `TABLE_SCHEMA`、`TABLE_NAME` 条件。
   - Oracle：查 `ALL_TABLES` / `ALL_TAB_COLUMNS`，按 `OWNER`、`TABLE_NAME` 过滤（表名默认大写）。
   - 一次只查目标表，禁止全库拉取；禁止猜表名；禁止把“对象名无效”当成连接问题直接下结论。

4. **执行只读 SQL**
   - 只使用一条 `SELECT` 或 `WITH` 查询。
   - 默认返回 100 行，最大 200 行；需要限制时显式传 `maxRows`。
   - 需要聚合/计数时优先用 `COUNT(*)` 等聚合查询，避免拉取大量患者明细。
   - 需要看样本时加 `TOP`（SQL Server）或 `ROWNUM <= n`（Oracle 11g）。

5. **回答中标注验证边界**
   - 写明使用的连接名、验证时间、查询结论。
   - 区分“已执行查询验证”和“根据表结构推断”。
   - 查询失败时说明错误码/错误信息，不要声称已经验证。
   - 不展示与问题无关的患者敏感字段；能用聚合结果就不列明细。

6. **失败处理**
   - `NOT_ALLOWED`：当前能力未授权该连接或连接已停用；提示管理员检查能力连接配置。
   - `SQL_REJECTED`：SQL 不是单条 SELECT/WITH，或包含被禁止的关键字；改写成只读查询，不要尝试绕过校验。
   - `TIMEOUT`：缩小时间范围、增加过滤条件或降低返回行数后重试一次。
   - `DB_ERROR`：报告脱敏后的错误信息，提示检查连接配置或联系 DBA；不要反复重试同一错误。

## 方言提示

### SQL Server

- 限制行数：`SELECT TOP 10 ...`
- 允许表提示：`WITH (NOLOCK)`（只读查询）
- 元数据：`INFORMATION_SCHEMA.TABLES`、`INFORMATION_SCHEMA.COLUMNS`
- 默认 schema 常见为 `dbo`；跨库使用三段式命名前先确认。

### Oracle

- **Oracle 11g 限制行数用 `ROWNUM`**：
  ```sql
  SELECT * FROM (
    SELECT ... FROM ... ORDER BY ...
  ) WHERE ROWNUM <= 10
  ```
- `FETCH FIRST` 仅 Oracle 12c+ 支持，11g 不要使用。
- 元数据：`ALL_TABLES`、`ALL_TAB_COLUMNS`；按 `OWNER` 过滤 schema。
- Oracle 标识符默认大写，按表名/字段名查询时注意大小写。
- 连接标识当前按 SID 配置；不要假设 service name。

## 示例

### SQL Server 查询样本

```sql
SELECT TOP 10 BRID, BRXM
FROM dbo.brryxx WITH (NOLOCK)
WHERE BRXM LIKE N'张%';
```

### Oracle 11g 查询样本

```sql
SELECT * FROM (
  SELECT BRID, BRXM
  FROM EMR.BRRYXX
  WHERE BRXM LIKE '张%'
) WHERE ROWNUM <= 10;
```

### 先确认结构（db_query 查元数据）

SQL Server：

```sql
SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'brryxx'
ORDER BY ORDINAL_POSITION;
```

Oracle：

```sql
SELECT COLUMN_NAME, DATA_TYPE, NULLABLE
FROM ALL_TAB_COLUMNS
WHERE OWNER = 'EMR' AND TABLE_NAME = 'BRRYXX'
ORDER BY COLUMN_ID;
```

## 输出约束

- 不尝试任何写入、DDL 或过程调用。
- 不把查询结果中的患者敏感信息原样大段贴出。
- 不把“未配置连接”“查询被拒绝”“查询超时”描述成业务结论。
- 需要改数据时明确提示用户走人工流程，不提供可执行的写入脚本。
