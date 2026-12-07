"use client";

import { useMemo } from "react";

export interface SkillOption {
  name: string;
  description?: string | null;
}

interface Props {
  skills: SkillOption[];
  value: string[];
  onChange: (next: string[]) => void;
  emptyText?: string;
}

/**
 * Shared skill whitelist editor. Both the capability editor and the debug
 * console render the full catalog (sorted by name) so they stay in sync.
 */
export function SkillPicker({ skills, value, onChange, emptyText = "resources/skills 下暂无 skill" }: Props) {
  const sorted = useMemo(() => [...skills].sort((a, b) => a.name.localeCompare(b.name)), [skills]);

  const toggle = (name: string) => {
    onChange(value.includes(name) ? value.filter((item) => item !== name) : [...value, name]);
  };

  return (
    <div className="grid gap-1.5">
      {sorted.map((skill) => (
        <label
          key={skill.name}
          className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-2 text-xs hover:bg-muted/40"
        >
          <input
            type="checkbox"
            className="mt-0.5 size-3.5 accent-primary"
            checked={value.includes(skill.name)}
            onChange={() => toggle(skill.name)}
          />
          <span className="min-w-0">
            <span className="font-mono font-medium">{skill.name}</span>
            {skill.description && (
              <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                {skill.description}
              </span>
            )}
          </span>
        </label>
      ))}
      {sorted.length === 0 && <span className="text-xs text-muted-foreground">{emptyText}</span>}
    </div>
  );
}
