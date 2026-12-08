# Changelog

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
