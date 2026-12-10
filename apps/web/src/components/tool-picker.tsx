"use client";

import type { ToolCatalogEntry, ToolGroup } from "@workbench/shared";

/** Group labels and ordering; the entries themselves come from the backend. */
const GROUP_META: Array<{ key: ToolGroup; label: string; hint?: string }> = [
  { key: "read", label: "内置只读工具" },
  {
    key: "write",
    label: "内置写工具",
    hint: "写工具会显著扩大权限，为成员能力开启前请确认风险。",
  },
  { key: "custom", label: "知识库、数据库与自定义工具" },
];

interface Props {
  /** Catalog served by GET /api/tools/catalog — the runtime's actual toolset. */
  tools: ToolCatalogEntry[];
  value: string[];
  onChange: (next: string[]) => void;
  emptyText?: string;
}

/**
 * Tool whitelist editor. The allowlist is authoritative at runtime: an unchecked
 * tool is not registered for the session at all, so what this shows is exactly what
 * the Agent can call.
 */
export function ToolPicker({ tools, value, onChange, emptyText = "工具目录加载中…" }: Props) {
  const toggle = (name: string) => {
    onChange(value.includes(name) ? value.filter((item) => item !== name) : [...value, name]);
  };

  if (!tools.length) {
    return <p className="text-[11px] text-muted-foreground">{emptyText}</p>;
  }

  return (
    <div className="grid gap-3">
      {GROUP_META.map((group) => {
        const items = tools.filter((tool) => tool.group === group.key);
        if (!items.length) return null;
        return (
          <div key={group.key} className="grid gap-1.5">
            <div className="text-[11px] font-medium text-muted-foreground">{group.label}</div>
            <div className="flex flex-wrap gap-1.5">
              {items.map((tool) => (
                <label
                  key={tool.name}
                  title={tool.description}
                  className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted/60"
                >
                  <input
                    type="checkbox"
                    className="size-3.5 accent-primary"
                    checked={value.includes(tool.name)}
                    onChange={() => toggle(tool.name)}
                  />
                  <span className="font-mono">{tool.name}</span>
                </label>
              ))}
            </div>
            {group.hint && <p className="text-[11px] text-warning">{group.hint}</p>}
          </div>
        );
      })}
      <p className="text-[11px] text-muted-foreground">
        未勾选的工具不会注册给 Agent，模型看不到也调不到。
      </p>
    </div>
  );
}
