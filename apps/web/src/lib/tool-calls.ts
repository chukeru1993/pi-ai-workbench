import type { SessionMessage } from "@workbench/shared";

/** Human labels for the built-in read-only tools and knowledge tools. */
export const TOOL_LABELS: Record<string, string> = {
  read: "读取文件",
  grep: "搜索内容",
  find: "查找文件",
  ls: "列出目录",
  echo_note: "记录笔记",
  search_playbooks: "检索知识库",
  get_playbook: "读取方案",
  get_knowledge_image: "查看知识库图片",
  db_list_connections: "列出数据库连接",
  db_describe: "查看数据库结构",
  db_query: "查询测试数据库",
};

export function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? name;
}

/** A tool call as rendered by the UI, merged from live SSE events and history. */
export interface ToolCallView {
  id: string;
  name: string;
  args?: unknown;
  status: "running" | "completed" | "failed" | "incomplete";
  result?: unknown;
  error?: string;
  durationMs?: number;
}

/**
 * Builds the tool timeline from persisted messages, then overlays live events.
 * History pairing relies on `toolCallId` added to SessionMessage (see
 * docs/前端重构方案.md §6).
 */
export function collectToolCalls(messages: SessionMessage[], live: ToolCallView[] = []): ToolCallView[] {
  const byId = new Map<string, ToolCallView>();

  for (const message of messages) {
    if (message.role === "assistant" && message.toolCalls) {
      for (const call of message.toolCalls) {
        byId.set(call.id, { id: call.id, name: call.name, args: call.args, status: "incomplete" });
      }
    }
    if (message.role === "tool" && message.toolCallId) {
      const existing = byId.get(message.toolCallId);
      byId.set(message.toolCallId, {
        id: message.toolCallId,
        name: existing?.name ?? message.toolName ?? "tool",
        args: existing?.args,
        status: message.isError ? "failed" : "completed",
        result: message.content,
        error: message.isError ? message.content : undefined,
        durationMs: message.durationMs,
      });
    }
  }

  for (const call of live) {
    byId.set(call.id, { ...byId.get(call.id), ...call });
  }

  return [...byId.values()];
}
