---
name: his-code-investigation
description: HIS 产品软件代码问题排查指引（PowerBuilder 9 导出代码）。用于知识库无匹配或不足以定位、且问题涉及客户端窗口/按钮/报错时的代码级排查。先按窗口名在核心菜单中定位窗口，再读事件脚本、DataWindow SQL 与公共函数，输出带文件路径的根因链。
---

# HIS 产品软件代码问题排查指引

## 0. 何时使用

- **先查知识库**：任何排查请求先由 `knowledge-search` skill 检索已发布方案；命中且能解决问题时，优先复用，不要一上来翻代码。
- 只有以下情况才进入本 Skill：
  1. 知识库无匹配，或命中方案不足以解释当前现象；
  2. 需要确认某个窗口/按钮/事件的具体实现、SQL 或校验逻辑；
  3. 报错文本、表名、字段名需要回到代码里核对。
- 本 Skill 只做**只读代码分析**：不执行代码、不修改任何文件。

## 1. 代码库清单（绝对路径）

| 软件 | 代码根目录 | 核心菜单文件 |
| --- | --- | --- |
| HIS 基础信息维护子系统（0005） | `/Users/chukeru/WorkBuddy/pi-ai-workbench/0005基础信息维护子系统_export` | `/Users/chukeru/WorkBuddy/pi-ai-workbench/0005基础信息维护子系统_export/app.pbl/m_main_mdi.srm` |
| HIS 门诊医生工作站子系统（0205） | `/Users/chukeru/WorkBuddy/pi-ai-workbench/0205门诊医生工作站子系统_export` | `/Users/chukeru/WorkBuddy/pi-ai-workbench/0205门诊医生工作站子系统_export/ysgzz_share.pbl/m_main_mdi.srm` |

维护说明：

- 代码路径或核心菜单名**可能变化**，新增软件时只更新上表；不要在其他章节硬编码路径。
- 菜单文件名不固定：当前两个库都是 `m_main_mdi.srm`，后续软件可能不同。使用前先用 `ls`/`find` 确认表中文件存在；不存在则在同一代码库下搜索 `*.srm` 并确认主菜单。
- 不同软件目录之间不要互相替代；`gg_nb_*` 等公共库可跨软件参考，但结论要注明来自哪个目录。

## 2. 文件类型速查

| 后缀 | 含义 | 排查用途 |
| --- | --- | --- |
| `.srw` | Window 窗口 | 窗口标题、控件、事件脚本（按钮点击、打开、保存） |
| `.srm` | Menu 菜单 | 菜单项文本 → `open(w_xxx)` 的入口映射 |
| `.srd` | DataWindow | 数据源、`SELECT`/`WHERE`、列与参数 |
| `.srf` | 函数 | `f_*` / `gf_*` 公共逻辑 |
| `.sru` | 用户对象 / 不可视对象 | `uo_*` / `nvo_*` 公共交互与业务逻辑 |
| `.srs` | 结构 | `str_*` 数据结构定义 |
| `.srj` / `.sra` | 工程 / 应用对象 | 应用入口、PBL 组织 |

- 每个 `*.pbl/` 目录是一个库；**同名对象可能在多个库出现**。定位后用文件首行 `$PBExportHeader$<对象名>` 核对。
- 导出文件为 UTF-8，中文可直接搜索；若个别库编码异常，改用英文对象名、表名或错误码搜索。

## 3. 排查流程（按顺序）

### Step 1. 抽取线索

从问题描述、截图、日志中提取：

- **窗口标题**（标题栏文字，最重要）
- 按钮/页签/菜单文字
- 报错原文、错误码、对象名、表名、字段名
- 操作路径（例如「基础字典 → 人员信息 → 职工基本信息维护」）

窗口名不明确时，**先反问运维确认窗口标题或操作路径**，不要凭猜测全局乱搜；实在拿不到窗口名，再走 Step 3（按标题）或 Step 3b（全局关键字）。

### Step 2. 用核心菜单定位窗口（首选）

1. 打开上表中的核心菜单文件，用 grep 在该文件内搜索：
   - `this.text = "<窗口/菜单名>"`（0005 常见写法）
   - 中文菜单对象名，如 `m_病历翻拍查询`（0205 常见写法）
   - `open(w_`（列出所有窗口入口）
2. 找到匹配菜单项后，读它附近的 `event <菜单项>::clicked`，记录其中的 `open(w_xxx)` / `OpenSheet(w_xxx, ...)`。
3. 得到窗口对象名 `w_xxx` 后，在代码库中找 `w_xxx.srw`（可能在任意 `.pbl` 下）：

```text
grep 工具：pattern = "w_xxx.srw" / "PBExportHeader.*w_xxx"
          glob  = "*.srw"
          path  = <该软件的代码根目录>
```

4. 若菜单只包含数字对象名（如 `m_002010`）且没有中文，不要死磕菜单，转到 Step 3。

### Step 3. 按窗口标题直接定位（菜单映射失败时）

PB9 导出文件的 `$PBExportComments$` 通常就是中文窗口标题：

```text
grep 工具：pattern = "PBExportComments.*<窗口名关键词>"（`$` 是正则元字符，不要直接写在 pattern 里）
          glob  = "*.srw"
          path  = <该软件的代码根目录>
```

- 找到文件后，用首行 `$PBExportHeader$<对象名>` 确认对象名，并核对 `global type <对象名> from <祖先窗口>`。
- 同一标题可能有多个版本/多个库：优先选择与当前软件、当前菜单路径一致的那一个，并在结论中注明文件路径。
- 还可以搜索 `title = "..."`，但很多窗口标题是运行时由菜单文本赋值，**`PBExportComments` 行更可靠**。

### Step 3b. 完全没有窗口名：全局关键字搜索

- 用报错原文、错误码、表名、字段名、函数名在代码根目录搜索，范围从小到大：
  1. `.srf` / `.sru`（公共函数/用户对象，最容易命中业务校验或 SQL 拼接）；
  2. `.srw`（窗口事件）；
  3. `.srd`（DataWindow SQL/表名）。
- 命中公共函数后，再回到 `.srw` 搜索该函数名，找到调用它的窗口与事件，形成“窗口 → 事件 → 函数 → SQL”的链条。
- 命中过多时，用软件目录、错误码、表名前缀缩小范围；仍无法收敛时，反问运维补充窗口名或操作路径。

### Step 4. 读窗口事件脚本

- 先读文件头部：确认 `from` 的祖先窗口（公共逻辑可能继承自 `w_*_ancestor`、`w_sheet_ancestor_frame` 等）。
- 用 grep 在该 `.srw` 内定位关键事件，再分段 `read`，禁止整文件打印：
  - `on <控件>.<事件>`、`event <控件>::<事件>`
  - `clicked`、`open`、`close`、`retrieve`、`update`、`ue_*` 自定义事件
- 按钮/页签的处理代码通常在 `event <控件名>::clicked`；窗口初始化在 `on w_xxx.create` / `open` 事件。
- 关键逻辑不在当前窗口时，沿 `from` 继承链继续查父窗口或用户对象。

### Step 5. 追 DataWindow 与 SQL

- 窗口脚本里找 `dataobject`、`dw_*` 名称，以及 `SetTransObject` / `Retrieve` / `SetSQLSelect`。
- 在 `.srd` 中搜索 `$PBExportHeader$<d_对象名>`，再读：
  - `retrieve=` 后的 SELECT
  - `WHERE`、表名、列名、参数（`:arg`）
- 检查点：表名/字段是否存在、连接库是否正确、参数是否为空、错误码是否来自数据库驱动。

### Step 6. 追公共函数/用户对象

- 函数：`.srf` 中 `function <返回类型> <函数名>`，按函数名 grep。
- 用户对象：`.sru` 中 `global type <uo_xxx> from ...`，按对象名 grep。
- 结构：`.srs` 中 `global type str_xxx`。
- 结论要写清楚调用链：`窗口事件 → 函数/用户对象 → DataWindow → 表/字段`。

### Step 7. 输出结论

必须包含：

1. **定位链**：现象 → 窗口（文件路径）→ 事件/行号 → SQL/函数 → 根因。
2. **证据**：具体文件绝对路径 + `grep -n` 行号 + 关键代码/SQL 原文（截取最小片段）。
3. **不确定性**：如果只找到候选或代码不完整，明确列出还需要运维确认的窗口名、操作路径、报错原文，不要编造结论。
4. **建议**：只读排查建议；涉及数据修复/SQL 变更时提示走 DBA/变更流程。

## 4. 检索规则（避免被海量文件淹没）

- **先 grep 后 read**：每次只读命中位置前后 30-80 行；不要一次性读取整个 `.srw`/`.srd`。
- grep pattern 是正则：搜索 `$PBExportHeader$`/`$PBExportComments$` 时用 `PBExportHeader.*` / `PBExportComments.*`，或转义 `$`。
- 中文可直接搜；搜不到时改用英文对象名、表名、错误码。
- 目录很大（44/67 个 PBL）：优先在问题所属软件的根目录内搜索；公共库（`gg_nb_*`）例外。
- 不要修改、生成或执行任何 PB 代码；本 Skill 是定位与解释，不是修复环境。
- 代码路径不存在、菜单文件缺失时：先用 `ls` 确认，明确告知并停止猜测。

## 5. 命名约定（便于快速判断）

| 前缀 | 含义 |
| --- | --- |
| `w_*` | 窗口 |
| `m_*` | 菜单 / 菜单项 |
| `d_*`、`dddw_*`、`ddd_*` | DataWindow / 下拉数据窗口 |
| `uo_*`、`nvo_*` | 用户对象 / 不可视对象 |
| `f_*`、`gf_*` | 函数 |
| `str_*` | 结构 |
| `ue_*` | 用户自定义事件 |
| `sle_*`、`dw_*`、`cb_*`、`uo_*` | 单行编辑、数据窗口、按钮等控件 |

## 6. 本代码库的已验证示例

- 门诊工作站：菜单项 `m_病历翻拍查询` → `event clicked;open(w_blfp_scjlcx)` → `0205门诊医生工作站子系统_export/mzys.pbl/w_blfp_scjlcx.srw`，首行 `$PBExportComments$病历翻拍记录查询`。
- 基础信息：`$PBExportComments$部门类别维护` → `0005基础信息维护子系统_export/jcjc_bmks_wh.pbl/w_jcjc_ta_bmlb_wh.srw`；主菜单同文件内 `open(w_jcjc_ta_bmlb_wh)`。

## 7. 与其他 Skill 的配合

1. 先 `knowledge-search`：检索已发布方案，能解决就直接复用。
2. 方案不足/未命中，且需要确认代码实现时，使用本 Skill。
3. 排查完成后如需沉淀，再按 `playbook-distill` 输出方案草稿；方案中的文件路径、SQL 必须逐字来自本次代码阅读，不得杜撰。
