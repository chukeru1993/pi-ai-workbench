# Changelog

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
