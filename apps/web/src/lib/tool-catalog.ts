/**
 * Single tool catalog shared by the capability editor and the debug console.
 *
 * Built-in tools are the ones a Profile's `tools` allowlist controls. Custom
 * tools are always appended by the runtime (see pi-adapter `toolAllowlist`),
 * so they are displayed as locked/always-on instead of being editable.
 */
export type ToolGroup = "read" | "write" | "custom";

export interface ToolOption {
  name: string;
  group: ToolGroup;
  description: string;
  /** Always enabled by the runtime; the checkbox is display-only. */
  locked?: boolean;
}

export const TOOL_CATALOG: ToolOption[] = [
  { name: "read", group: "read", description: "读取文件内容" },
  { name: "grep", group: "read", description: "按内容搜索文件" },
  { name: "find", group: "read", description: "按名称/模式查找文件" },
  { name: "ls", group: "read", description: "列出目录内容" },
  { name: "bash", group: "write", description: "执行 shell 命令（仅维护者能力建议开启）" },
  { name: "edit", group: "write", description: "修改已有文件（写操作）" },
  { name: "write", group: "write", description: "创建/覆盖文件（写操作）" },
  { name: "echo_note", group: "custom", description: "Stage 1 样例工具：回显一段文本", locked: true },
  { name: "search_playbooks", group: "custom", description: "检索已发布排查知识", locked: true },
  { name: "get_playbook", group: "custom", description: "读取方案完整内容", locked: true },
];

export const TOOL_GROUPS: Array<{ key: ToolGroup; label: string; hint?: string }> = [
  { key: "read", label: "内置只读工具" },
  {
    key: "write",
    label: "内置写工具",
    hint: "写工具会显著扩大权限，为成员能力开启前请确认风险。",
  },
  { key: "custom", label: "自定义工具（始终启用，不可关闭）" },
];
