import { DB_TOOL_SUMMARY, KNOWLEDGE_TOOL_SUMMARY, STAGE1_TOOL_SUMMARY } from "@workbench/extensions";
import type { ToolCatalogEntry } from "@workbench/shared";

/**
 * Tools the Pi runtime ships with. Mirrors what `createAgentSession({ tools })`
 * accepts; kept here so the capability editor, the debug console and the publish
 * gate all validate against one list instead of a hardcoded frontend copy.
 */
export const BUILTIN_TOOLS: ToolCatalogEntry[] = [
  { name: "read", group: "read", description: "读取文件内容（支持图片，模型可直视截图）" },
  { name: "grep", group: "read", description: "按内容搜索文件" },
  { name: "find", group: "read", description: "按名称/模式查找文件" },
  { name: "ls", group: "read", description: "列出目录内容" },
  { name: "bash", group: "write", description: "执行 shell 命令（仅维护者能力建议开启）" },
  { name: "edit", group: "write", description: "修改已有文件（写操作）" },
  { name: "write", group: "write", description: "创建/覆盖文件（写操作）" },
];

/**
 * Tools injected by `createPlaybookTools()` and the stage-1 sample tool. These are
 * ordinary allowlist entries: a Profile that omits one does not get it registered,
 * so the card checklist and the Agent's real toolset stay identical.
 */
export const CUSTOM_TOOLS: ToolCatalogEntry[] = [
  ...STAGE1_TOOL_SUMMARY.map((tool) => ({
    name: tool.name,
    group: "custom" as const,
    description: tool.description,
  })),
  ...KNOWLEDGE_TOOL_SUMMARY.map((tool) => ({
    name: tool.name,
    group: "custom" as const,
    description: tool.description,
  })),
  ...DB_TOOL_SUMMARY.map((tool) => ({
    name: tool.name,
    group: "custom" as const,
    description: tool.description,
  })),
];

export function toolCatalog(): ToolCatalogEntry[] {
  return [...BUILTIN_TOOLS, ...CUSTOM_TOOLS];
}

/** Names shown when a Profile has no explicit allowlist (empty `tools_json`). */
export const DEFAULT_TOOL_NAMES: string[] = [
  "read",
  "grep",
  "find",
  "ls",
  ...KNOWLEDGE_TOOL_SUMMARY.map((tool) => tool.name),
];

export function isKnownTool(name: string): boolean {
  return toolCatalog().some((tool) => tool.name === name);
}
