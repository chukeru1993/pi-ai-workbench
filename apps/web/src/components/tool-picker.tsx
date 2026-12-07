"use client";

import { cn } from "../lib/utils.ts";
import { TOOL_CATALOG, TOOL_GROUPS } from "../lib/tool-catalog.ts";

interface Props {
  value: string[];
  onChange: (next: string[]) => void;
}

/**
 * Shared tool whitelist editor. Used by both the capability editor and the
 * debug console so the two surfaces always show the same catalog.
 */
export function ToolPicker({ value, onChange }: Props) {
  const toggle = (name: string) => {
    onChange(value.includes(name) ? value.filter((item) => item !== name) : [...value, name]);
  };

  return (
    <div className="grid gap-3">
      {TOOL_GROUPS.map((group) => (
        <div key={group.key} className="grid gap-1.5">
          <div className="text-[11px] font-medium text-muted-foreground">{group.label}</div>
          <div className="flex flex-wrap gap-1.5">
            {TOOL_CATALOG.filter((tool) => tool.group === group.key).map((tool) => {
              const checked = tool.locked ? true : value.includes(tool.name);
              return (
                <label
                  key={tool.name}
                  title={tool.description}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs",
                    tool.locked
                      ? "cursor-default border-dashed border-border bg-muted/40"
                      : "cursor-pointer border-border hover:bg-muted/60",
                  )}
                >
                  <input
                    type="checkbox"
                    className="size-3.5 accent-primary"
                    checked={checked}
                    disabled={tool.locked}
                    onChange={() => toggle(tool.name)}
                  />
                  <span className="font-mono">{tool.name}</span>
                  {tool.locked && <span className="text-[10px] text-muted-foreground">始终启用</span>}
                </label>
              );
            })}
          </div>
          {group.hint && <p className="text-[11px] text-warning">{group.hint}</p>}
        </div>
      ))}
    </div>
  );
}
