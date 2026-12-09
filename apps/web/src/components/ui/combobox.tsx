"use client";

import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { cn } from "../../lib/utils.ts";
import { Button } from "./button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu.tsx";

export interface ComboboxOption {
  value: string;
  label: string;
}

interface Props {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: ComboboxOption[];
  placeholder?: string;
  className?: string;
  /** Adds an empty option so the value can be cleared. */
  allowClear?: boolean;
  clearLabel?: string;
  disabled?: boolean;
}

/**
 * Styled single-select used instead of native <datalist>. The popup width
 * follows the trigger via Radix's --radix-dropdown-menu-trigger-width.
 */
export function Combobox({
  id,
  value,
  onChange,
  options,
  placeholder = "请选择",
  className,
  allowClear = false,
  clearLabel = "未分类",
  disabled,
}: Props) {
  const [open, setOpen] = useState(false);
  const all = allowClear ? [{ value: "", label: clearLabel }, ...options] : options;
  const current = all.find((option) => option.value === value);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          className={cn("w-full min-w-0 justify-between px-3 font-normal", className)}
        >
          <span className={cn("truncate", !value && "text-muted-foreground")}>
            {current?.label ?? (value || placeholder)}
          </span>
          <ChevronsUpDown className="ml-2 size-4 shrink-0 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-64 w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto"
      >
        {all.map((option) => (
          <DropdownMenuItem
            key={option.value || "__empty__"}
            onSelect={() => {
              onChange(option.value);
              setOpen(false);
            }}
          >
            <span className="truncate">{option.label}</span>
            {value === option.value && <Check className="ml-auto size-4" />}
          </DropdownMenuItem>
        ))}
        {all.length === 0 && (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">暂无可选项</div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
