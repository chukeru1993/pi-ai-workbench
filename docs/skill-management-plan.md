# Skill 维护管理方案（v0.6）

## 目标

在「管理后台 → Skill 管理」页支持：新建、导入单个 Markdown、编辑并保存 SKILL.md。Skill 仍以文件形式存放在 `resources/skills/<folder>/SKILL.md`，不迁移到数据库。

## 编辑器选型

- 采用 `@uiw/react-md-editor`（轻量、split 实时预览、内置工具栏，React ≥16.8，兼容 React 19）。
- 封装为 `apps/web/src/components/ui/markdown-editor.tsx`，后续页面/功能可直接复用。
- 预览接入 `remark-gfm` + `remark-frontmatter`：表格正常渲染，YAML frontmatter 不在预览区显示。
- 固定浅色模式（`data-color-mode="light"`），与现有后台主题一致。

## 导入范围

- 只支持单个 `.md` 文件（SKILL.md 或含 frontmatter 的 Markdown）。
- 按 frontmatter 的 `name` 创建目录；不处理 references/knowledge 等附件，附件仍可手动放入目录。
- 文件必须含 YAML frontmatter 的 `name` 与 `description`；`name` 规则 `^[a-z0-9][a-z0-9-]{1,63}$`，且与目录名一致。

## 后端接口（均走现有 `/api/admin/*` 管理员鉴权）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/admin/skills/:folder/file` | 读取 SKILL.md（返回 folder/name/content） |
| POST | `/api/admin/skills` | 新建/导入：校验 frontmatter 与重名，写入 `<name>/SKILL.md`，审计 `skill.create` |
| PUT | `/api/admin/skills/:folder/file` | 保存：要求 frontmatter name 与目录一致，审计 `skill.update` |

校验：`folder`/`name` 仅小写字母、数字、连字符；内容上限 512KB；路径仅由校验后的 slug 拼接，杜绝穿越；写入失败返回明确错误。

## 前端交互

- 列表新增「操作」列（编辑），页头新增「导入 MD」「新建 Skill」。
- 新建：打开编辑器并载入模板，用户修改 frontmatter name 后保存；保存成功刷新列表。
- 编辑：读取现有 SKILL.md，进入同一编辑器；保存后刷新。
- 导入：选择 `.md` 文件 → 读取文本 → 调创建接口；成功后刷新并打开该 Skill 继续校对。
- 保存/导入后失效 `admin.skills` 与成员端 capabilities 缓存。

## 验证

- shared 包 build（新增 `folder` 字段）
- server / web typecheck，web build
- 新增 capabilities 路由测试：新建、读取、保存、重名 409、缺 frontmatter 400、成员 403；测试使用临时 skillsRoot，不写仓库文件
- 重启后端确认接口注册

## 实现状态（2026-12-09）

- 已完成 `GET/POST/PUT` 三个接口与 frontmatter/大小/目录名校验，审计动作 `skill.create` / `skill.update`。
- 编辑器封装在 `components/ui/markdown-editor.tsx`，Skill 弹窗通过 `next/dynamic` 懒加载，/admin/skills 首屏 JS 从 509KB 降到 139KB。
- 导入仅接收单个 `.md`；成功后自动打开编辑器继续校对。
- 全量 server 测试 73/73 通过；web typecheck/build 通过；本地后端已重启，新路由返回 401（未登录），注册正常。
- **修复编辑报错**：`remark-frontmatter@4` 依赖 unified 10 / micromark v1，与 react-markdown 10（unified 11）不兼容，打开含 frontmatter 的文件时报 `Cannot set properties of undefined (setting 'value')`；升级到 `remark-frontmatter@5.0.0`，并用 frontmatter/表格/代码块样例 SSR 验证通过。

## 限制

- 导入仅主 Markdown，不含附件；附件维护暂走文件系统。
- 编辑时不允许通过 frontmatter 重命名 Skill（name 必须等于目录名）。
- 若部署目录只读，保存会返回文件写入错误。
