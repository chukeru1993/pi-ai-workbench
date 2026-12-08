# Pi SDK 升级记录

> 文档状态（2026-12-04）：升级流程仍适用；凭证与 custom tool 的检查项已按当前实现更新。

## 当前锁定版本

| 包 | 版本 |
| --- | --- |
| `@earendil-works/pi-coding-agent` | `1.7.0` |
| `@earendil-works/pi-ai` | `1.7.0` |
| `@earendil-works/pi-agent-core` | `1.7.0`（transitive，随 coding-agent） |
| Node 要求 | `>=22.19.0`（本机 v22.22.2） |

所有版本精确锁定（无 `^`），`pnpm-lock.yaml` 入库。仓库活跃，`main` 分支包含当天提交，因此**必须锁版本**。

## 升级流程

1. 阅读官方 Release / CHANGELOG：<https://github.com/earendil-works/pi/releases>
2. 在独立分支更新 `packages/agent-runtime/package.json` 与 `packages/extensions/package.json` 中 Pi 相关版本（保持同版本）。
3. `pnpm install`，运行 `pnpm typecheck && pnpm test && pnpm build`。
4. 重点检查 `dist/core/sdk.d.ts`、`agent-session.d.ts`、`session-manager.d.ts` 的签名变化；若有变化，只改 `packages/agent-runtime/` 内的 Adapter 与事件映射。
5. 手工跑一遍 `docs/验收清单.md` 的 7 个场景（至少场景 1/2/3/4/5）。
6. 更新本文件顶部版本表与「已知差异」。

## 兼容性检查项（每次升级必查）

- [ ] `createAgentSession()` 参数（`cwd/sessionManager/modelRuntime/model/tools/customTools`）
- [ ] `session.subscribe()` 事件联合类型与 `text_delta` payload
- [ ] `agent_settled` 是否仍为最终完成信号
- [ ] `SessionManager.open/create/continueRecent/list` 签名
- [ ] `ModelRuntime.create({ credentials, modelsPath })`、`CredentialStore` 接口
- [ ] `session.abort()` 行为
- [ ] `tools` allowlist 与 `customTools` 的交互（⚠️ 2026-12-08 起已改：Profile 的 `tools_json` 是权威清单，未列出的自定义工具**不注册**；空数组回退全部默认。见 `pi-adapter.ts::resolveTools()`，旧 `toolAllowlist()` 自动追加逻辑已删除）
- [ ] Session JSONL 文件格式（不修改，只验证能恢复）

## 已知差异 / 注意事项

- 官方示例 `05-tools.ts` 说 custom tools 走 Extension；`dist/core/sdk.d.ts` 确认 `customTools` 是一等参数。本项目采用后者。⚠️ 工具名不再自动追加（见上方检查项），由 Profile 白名单决定。
- SDK session 默认不加载 codemode / tool_search / MCP；当前未接入。
- `pi-durable` 存在但当前不用；升级时重新评估其成熟度再决定是否接入。
- **凭证存储**：不依赖 Pi 默认文件 `auth.json`（其 proper-lockfile 锁在 WorkBuddy 沙箱下被拒，导致 500）。改用自实现 `EnvCredentialStore` 注入 `ModelRuntime.create({ credentials })`。升级时确认 `CreateModelRuntimeOptions.credentials` 与 `CredentialStore` 接口仍兼容。
