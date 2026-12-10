"use client";

import { Database } from "lucide-react";
import type { ToolCallView } from "../../lib/tool-calls.ts";
import { Badge } from "../ui/badge.tsx";
import { Alert, AlertDescription } from "../ui/alert.tsx";

interface ConnectionView {
  id?: string;
  name?: string;
  kind?: string;
  databaseName?: string;
}

interface DbErrorView {
  code?: string;
  message?: string;
}

interface QueryPayload {
  ok?: boolean;
  connection?: ConnectionView | null;
  connectionId?: string;
  columns?: string[];
  rows?: Array<Record<string, unknown>>;
  rowCount?: number;
  truncated?: boolean;
  durationMs?: number;
  error?: DbErrorView;
}

interface DescribePayload {
  ok?: boolean;
  connection?: ConnectionView | null;
  connectionId?: string;
  tables?: Array<{ schema?: string | null; name?: string }>;
  columns?: Array<{ name?: string; type?: string; nullable?: boolean }>;
  truncated?: boolean;
  error?: DbErrorView;
}

interface ListPayload extends Array<ConnectionView> {}

interface DbQueryArgs {
  connectionId?: string;
  sql?: string;
  schema?: string;
  table?: string;
  maxRows?: number;
}

/** Pi returns `{content:[{type:'text',text}]}` live, but history stores plain text. */
export function parseDbToolResult(result: unknown): unknown {
  let text: string | null = null;
  if (typeof result === "string") {
    text = result;
  } else if (result && typeof result === "object") {
    const content = (result as { content?: unknown }).content;
    if (Array.isArray(content)) {
      for (const part of content) {
        if (
          part &&
          typeof part === "object" &&
          (part as { type?: unknown }).type === "text" &&
          typeof (part as { text?: unknown }).text === "string"
        ) {
          text = (part as { text: string }).text;
          break;
        }
      }
    }
  }
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function ConnectionLine({ connection, connectionId }: { connection?: ConnectionView | null; connectionId?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Database className="size-3.5 text-muted-foreground" />
      <span className="font-medium">{connection?.name ?? connectionId ?? "测试数据库"}</span>
      {connection?.kind && <Badge variant="outline">{connection.kind === "oracle" ? "Oracle" : "SQL Server"}</Badge>}
      {connection?.databaseName && (
        <span className="font-mono text-[11px] text-muted-foreground">{connection.databaseName}</span>
      )}
    </div>
  );
}

function ErrorLine({ error }: { error?: DbErrorView }) {
  if (!error) return null;
  return (
    <Alert variant="destructive">
      <AlertDescription className="font-mono text-[11px]">
        {error.code ? `${error.code}: ` : ""}
        {error.message ?? "查询失败"}
      </AlertDescription>
    </Alert>
  );
}

function SqlBlock({ sql }: { sql?: string }) {
  if (!sql) return null;
  return (
    <div>
      <div className="mb-1 text-[11px] font-medium text-muted-foreground">SQL</div>
      <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-[11px]">
        {sql}
      </pre>
    </div>
  );
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "string") return value;
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function ResultTable({ columns, rows }: { columns: string[]; rows: Array<Record<string, unknown>> }) {
  const keys = columns.length ? columns : Object.keys(rows[0] ?? {});
  const visible = rows.slice(0, 50);
  if (!keys.length) return <p className="text-[11px] text-muted-foreground">查询完成，没有返回列。</p>;
  return (
    <div className="max-h-72 overflow-auto rounded border border-border">
      <table className="w-full border-collapse text-[11px]">
        <thead className="sticky top-0 z-10 bg-muted text-left text-muted-foreground">
          <tr>
            {keys.map((key) => (
              <th key={key} className="border-b border-border px-2 py-1.5 font-medium whitespace-nowrap">
                {key}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visible.map((row, index) => (
            <tr key={index} className="border-b border-border/60 last:border-0">
              {keys.map((key) => {
                const value = row[key];
                const text = cellText(value);
                return (
                  <td
                    key={key}
                    title={text}
                    className="max-w-[260px] truncate px-2 py-1.5 font-mono"
                  >
                    {value === null || value === undefined ? (
                      <span className="italic text-muted-foreground">NULL</span>
                    ) : (
                      text
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MetaLine({ payload, call, shownRows }: { payload: QueryPayload; call: ToolCallView; shownRows: number }) {
  const rowCount = payload.rowCount ?? payload.rows?.length ?? 0;
  const duration = payload.durationMs ?? call.durationMs;
  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
      <span>返回 {rowCount} 行</span>
      {shownRows < rowCount && <span>（卡片展示前 {shownRows} 行）</span>}
      {typeof duration === "number" && <span>耗时 {duration}ms</span>}
      {payload.truncated && <Badge variant="warning">结果已截断</Badge>}
    </div>
  );
}

function QueryDetail({ payload, call, args }: { payload: QueryPayload | null; call: ToolCallView; args: DbQueryArgs }) {
  const rows = payload?.rows ?? [];
  const columns = payload?.columns ?? [];
  return (
    <div className="grid gap-3">
      <ConnectionLine connection={payload?.connection} connectionId={payload?.connectionId ?? args.connectionId} />
      <SqlBlock sql={args.sql} />
      <ErrorLine error={payload?.error} />
      {!payload && call.error && <p className="font-mono text-[11px] text-destructive">{call.error}</p>}
      {payload?.ok !== false && rows.length > 0 && <ResultTable columns={columns} rows={rows} />}
      {payload?.ok !== false && rows.length === 0 && payload && (
        <p className="text-[11px] text-muted-foreground">查询成功，无返回行。</p>
      )}
      {payload && payload.ok !== false && (
        <MetaLine payload={payload} call={call} shownRows={Math.min(rows.length, 50)} />
      )}
    </div>
  );
}

function DescribeDetail({
  payload,
  call,
  args,
}: {
  payload: DescribePayload | null;
  call: ToolCallView;
  args: DbQueryArgs;
}) {
  const tables = payload?.tables ?? [];
  const columns = payload?.columns ?? [];
  return (
    <div className="grid gap-3">
      <ConnectionLine connection={payload?.connection} connectionId={payload?.connectionId ?? args.connectionId} />
      {(args.schema || args.table) && (
        <div className="font-mono text-[11px] text-muted-foreground">
          {args.schema ? `${args.schema}.` : ""}
          {args.table ?? "全部表"}
        </div>
      )}
      <ErrorLine error={payload?.error} />
      {!payload && call.error && <p className="font-mono text-[11px] text-destructive">{call.error}</p>}
      {tables.length > 0 && (
        <div className="max-h-64 overflow-auto rounded border border-border">
          {tables.slice(0, 200).map((table, index) => (
            <div
              key={`${table.schema ?? ""}.${table.name ?? index}`}
              className="border-b border-border/60 px-2 py-1.5 font-mono text-[11px] last:border-0"
            >
              {table.schema ? `${table.schema}.` : ""}
              {table.name}
            </div>
          ))}
        </div>
      )}
      {columns.length > 0 && (
        <div className="max-h-64 overflow-auto rounded border border-border">
          <table className="w-full border-collapse text-[11px]">
            <thead className="sticky top-0 bg-muted text-left text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 font-medium">列名</th>
                <th className="px-2 py-1.5 font-medium">类型</th>
                <th className="px-2 py-1.5 font-medium">可空</th>
              </tr>
            </thead>
            <tbody>
              {columns.map((column, index) => (
                <tr key={`${column.name ?? index}`} className="border-t border-border/60">
                  <td className="px-2 py-1.5 font-mono">{column.name}</td>
                  <td className="px-2 py-1.5 font-mono text-muted-foreground">{column.type}</td>
                  <td className="px-2 py-1.5 text-muted-foreground">{column.nullable ? "是" : "否"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {payload && tables.length === 0 && columns.length === 0 && payload.ok !== false && (
        <p className="text-[11px] text-muted-foreground">没有找到匹配的表或列。</p>
      )}
      {payload?.truncated && <Badge variant="warning">结果已截断</Badge>}
    </div>
  );
}

function ListDetail({ payload, call }: { payload: ListPayload | null; call: ToolCallView }) {
  if (!payload) {
    return call.error ? <p className="font-mono text-[11px] text-destructive">{call.error}</p> : null;
  }
  if (!payload.length) {
    return <p className="text-[11px] text-muted-foreground">当前能力未配置可用的数据库连接。</p>;
  }
  return (
    <div className="grid gap-1">
      {payload.map((connection) => (
        <div key={connection.id ?? connection.name} className="rounded border border-border px-2 py-1.5">
          <ConnectionLine connection={connection} connectionId={connection.id} />
        </div>
      ))}
    </div>
  );
}

/** Specialized body for db_list_connections / db_describe / db_query. */
export function DbToolDetail({ call }: { call: ToolCallView }) {
  const payload = parseDbToolResult(call.result);
  const args = (call.args ?? {}) as DbQueryArgs;
  if (call.name === "db_list_connections") {
    return <ListDetail payload={Array.isArray(payload) ? (payload as ListPayload) : null} call={call} />;
  }
  if (call.name === "db_describe") {
    return <DescribeDetail payload={payload as DescribePayload | null} call={call} args={args} />;
  }
  return <QueryDetail payload={payload as QueryPayload | null} call={call} args={args} />;
}
