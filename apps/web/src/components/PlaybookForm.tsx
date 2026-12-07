"use client";

import { useId, useState, type FormEvent } from "react";
import type { PlaybookInput } from "../lib/api.ts";
import { Button } from "./ui/button.tsx";
import { Input } from "./ui/input.tsx";
import { Label } from "./ui/label.tsx";
import { Textarea } from "./ui/textarea.tsx";

interface Props {
  initial: PlaybookInput;
  submitLabel?: string;
  busy?: boolean;
  onSubmit: (values: PlaybookInput) => void;
  onCancel?: () => void;
}

const toText = (value: string[] | string | null | undefined): string =>
  Array.isArray(value) ? value.join("\n") : value ?? "";

export function PlaybookForm({ initial, submitLabel = "提交审核", busy, onSubmit, onCancel }: Props) {
  const fieldId = useId();
  const [title, setTitle] = useState(toText(initial.title));
  const [symptom, setSymptom] = useState(toText(initial.symptom));
  const [scope, setScope] = useState(toText(initial.scope));
  const [rootCause, setRootCause] = useState(toText(initial.rootCause));
  const [stepsText, setStepsText] = useState(toText(initial.steps));
  const [solution, setSolution] = useState(toText(initial.solution));
  const [commands, setCommands] = useState(toText(initial.commands));
  const [notes, setNotes] = useState(toText(initial.notes));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit({
      title: title.trim(),
      symptom: symptom.trim() || null,
      scope: scope.trim() || null,
      rootCause: rootCause.trim() || null,
      steps: stepsText.split("\n").map((line) => line.trim()).filter(Boolean),
      solution: solution.trim() || null,
      commands: commands.trim() || null,
      notes: notes.trim() || null,
    });
  };

  const field = (name: string) => `${fieldId}-${name}`;

  return (
    <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
      <div className="grid gap-1.5">
        <Label htmlFor={field("title")}>标题（模块+现象）*</Label>
        <Input id={field("title")} value={title} onChange={(event) => setTitle(event.target.value)} required />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={field("symptom")}>问题现象（1-3 句，逐字保留关键报错）</Label>
        <Textarea
          id={field("symptom")}
          className="field-sizing-content min-h-14"
          value={symptom}
          onChange={(event) => setSymptom(event.target.value)}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={field("scope")}>适用系统/模块</Label>
          <Input id={field("scope")} value={scope} onChange={(event) => setScope(event.target.value)} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={field("rootCause")}>根因分析（1-2 句）</Label>
          <Textarea
            id={field("rootCause")}
            className="field-sizing-content min-h-14"
            value={rootCause}
            onChange={(event) => setRootCause(event.target.value)}
          />
        </div>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={field("steps")}>排查步骤（3-6 条，每条一句话，每行一条）*</Label>
        <Textarea
          id={field("steps")}
          className="field-sizing-content min-h-24"
          value={stepsText}
          onChange={(event) => setStepsText(event.target.value)}
          required
        />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={field("solution")}>解决方案（不超过 3 句：临时处置 + 根治）</Label>
        <Textarea
          id={field("solution")}
          className="field-sizing-content min-h-14"
          value={solution}
          onChange={(event) => setSolution(event.target.value)}
        />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={field("commands")}>相关 SQL/命令（只保留必要项）</Label>
        <Textarea
          id={field("commands")}
          className="field-sizing-content min-h-14 font-mono text-xs"
          value={commands}
          onChange={(event) => setCommands(event.target.value)}
        />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={field("notes")}>注意事项（最多 3 条）</Label>
        <Textarea
          id={field("notes")}
          className="field-sizing-content min-h-12"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </div>

      <div className="flex gap-2">
        <Button type="submit" disabled={busy || !title.trim() || !stepsText.trim()}>
          {busy ? "提交中…" : submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            取消
          </Button>
        )}
      </div>
    </form>
  );
}
