"use client";

import { Fragment, useState } from "react";
import type { SessionMessage, TaskInfo } from "@workbench/shared";
import { apiClient } from "../lib/api.ts";
import { Badge } from "./ui/badge.tsx";
import { Card } from "./ui/card.tsx";
import { EmptyState } from "./ui/empty-state.tsx";
import { Combobox } from "./ui/combobox.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table.tsx";

interface Props {
  tasks: TaskInfo[];
}

const STATUS_VARIANT: Record<
  TaskInfo["status"],
  "info" | "success" | "destructive" | "warning" | "secondary"
> = {
  pending: "secondary",
  running: "info",
  completed: "success",
  failed: "destructive",
  interrupted: "warning",
};

export function TasksTable({ tasks }: Props) {
  const [filter, setFilter] = useState<"all" | TaskInfo["status"]>("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [execution, setExecution] = useState<SessionMessage[]>([]);
  const visible = filter === "all" ? tasks : tasks.filter((task) => task.status === filter);

  const toggle = async (taskId: string) => {
    if (expanded === taskId) {
      setExpanded(null);
      return;
    }
    setExpanded(taskId);
    setExecution([]);
    try {
      const detail = await apiClient.taskDetail(taskId);
      setExecution(detail.execution);
    } catch {
      setExecution([]);
    }
  };

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-medium">任务</h2>
        <Badge variant="secondary">{visible.length}</Badge>
        <Combobox
          className="ml-auto h-8 w-36 text-xs"
          value={filter}
          onChange={(value) => setFilter(value as typeof filter)}
          options={[
            { value: "all", label: "全部状态" },
            { value: "pending", label: "pending" },
            { value: "running", label: "running" },
            { value: "completed", label: "completed" },
            { value: "failed", label: "failed" },
            { value: "interrupted", label: "interrupted" },
          ]}
        />
      </div>

      <div className="mt-3">
        {visible.length === 0 ? (
          <EmptyState title="暂无任务" description="发送一条消息后，任务记录会出现在这里。" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>状态</TableHead>
                <TableHead>会话</TableHead>
                <TableHead>输入</TableHead>
                <TableHead>错误</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((task) => (
                <Fragment key={task.id}>
                  <TableRow className="cursor-pointer" onClick={() => void toggle(task.id)}>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[task.status]}>{task.status}</Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{task.sessionId?.slice(0, 8) ?? "—"}</TableCell>
                    <TableCell className="max-w-md truncate text-xs" title={task.input}>
                      {task.input.slice(0, 80)}
                    </TableCell>
                    <TableCell className="max-w-xs truncate text-xs text-destructive">{task.error ?? ""}</TableCell>
                  </TableRow>
                  {expanded === task.id && (
                    <TableRow>
                      <TableCell colSpan={4} className="bg-muted/40">
                        <div className="text-xs font-medium">执行记录</div>
                        {execution.length === 0 && (
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            没有可读取的执行记录（会话可能已不在内存中）。
                          </p>
                        )}
                        <div className="mt-1 grid gap-0.5">
                          {execution.map((message) => (
                            <div key={message.id} className="text-[11px]">
                              <span className="text-muted-foreground">{message.role}：</span>
                              {message.content.slice(0, 200)}
                            </div>
                          ))}
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </Card>
  );
}
