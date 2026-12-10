import type { SqlDialect } from "./types.ts";

const MAX_SQL_LENGTH = 20000;

export interface SqlValidationResult {
  ok: boolean;
  /** Original SQL with one trailing statement terminator removed. */
  sql: string;
  reason: string | null;
}

/** Keywords that can write, change schema, call procedures or alter session state. */
const FORBIDDEN: Array<[string, RegExp]> = [
  ["INSERT", /\bINSERT\b/i],
  ["UPDATE", /\bUPDATE\b/i],
  ["DELETE", /\bDELETE\b/i],
  ["MERGE", /\bMERGE\b/i],
  ["UPSERT", /\bUPSERT\b/i],
  ["DROP", /\bDROP\b/i],
  ["ALTER", /\bALTER\b/i],
  ["CREATE", /\bCREATE\b/i],
  ["TRUNCATE", /\bTRUNCATE\b/i],
  ["RENAME", /\bRENAME\b/i],
  ["GRANT", /\bGRANT\b/i],
  ["REVOKE", /\bREVOKE\b/i],
  ["COMMIT", /\bCOMMIT\b/i],
  ["ROLLBACK", /\bROLLBACK\b/i],
  ["SAVEPOINT", /\bSAVEPOINT\b/i],
  ["SET", /\bSET\b/i],
  ["USE", /\bUSE\b/i],
  ["BEGIN", /\bBEGIN\b/i],
  ["DECLARE", /\bDECLARE\b/i],
  ["EXEC", /\bEXEC\b/i],
  ["EXECUTE", /\bEXECUTE\b/i],
  ["CALL", /\bCALL\b/i],
  ["OPENROWSET", /\bOPENROWSET\b/i],
  ["OPENQUERY", /\bOPENQUERY\b/i],
  ["OPENXML", /\bOPENXML\b/i],
  ["BULK", /\bBULK\b/i],
  ["INTO", /\bINTO\b/i],
  ["LOCK", /\bLOCK\b/i],
  ["WAITFOR", /\bWAITFOR\b/i],
  ["REPLACE INTO", /\bREPLACE\s+INTO\b/i],
  ["FOR UPDATE", /\bFOR\s+UPDATE\b/i],
  ["XP_", /\bXP_[A-Z0-9_$#]*/i],
  ["SP_", /\bSP_[A-Z0-9_$#]*/i],
  ["DBMS_", /\bDBMS_[A-Z0-9_$#]*/i],
  ["UTL_", /\bUTL_[A-Z0-9_$#]*/i],
];

/**
 * Validate a single read-only statement. The scan strips literals, quoted
 * identifiers and comments first so keywords inside them never block a query.
 */
export function validateReadOnlySql(raw: string, dialect: SqlDialect): SqlValidationResult {
  const sql = raw.trim();
  if (!sql) return invalid("SQL 不能为空");
  if (sql.length > MAX_SQL_LENGTH) return invalid(`SQL 超过 ${MAX_SQL_LENGTH} 字符上限`);

  const original = sql.split("");
  const scan = scanSql(sql, dialect);

  // Remove exactly one trailing terminator; a second one is a multi-statement.
  let end = scan.length - 1;
  while (end >= 0 && /\s/.test(scan[end])) end -= 1;
  if (end >= 0 && scan[end] === ";") {
    original[end] = "";
    scan[end] = " ";
  }

  const body = scan.join("").trim();
  if (!body) return invalid("SQL 不能为空");
  if (body.includes(";")) return invalid("只允许单条 SQL 语句");
  if (/\bGO\b/i.test(body)) return invalid("不支持 GO 批处理分隔符");

  const first = body.match(/^([A-Za-z]+)/)?.[1]?.toUpperCase();
  if (first !== "SELECT" && first !== "WITH") {
    return invalid("只允许 SELECT 或 WITH 查询");
  }

  for (const [label, pattern] of FORBIDDEN) {
    if (pattern.test(body)) return invalid(`禁止关键字 ${label}`);
  }

  return { ok: true, sql: original.join("").trim(), reason: null };
}

function invalid(reason: string): SqlValidationResult {
  return { ok: false, sql: "", reason };
}

/**
 * Replace literals, quoted identifiers and comments with spaces while keeping
 * indices aligned with the original SQL. Newlines are preserved for line comments.
 */
function scanSql(sql: string, dialect: SqlDialect): string[] {
  const chars = sql.split("");
  const blank = (start: number, end: number) => {
    for (let i = start; i < end; i += 1) {
      if (chars[i] !== "\n") chars[i] = " ";
    }
  };

  let i = 0;
  while (i < sql.length) {
    const char = sql[i];
    const next = sql[i + 1];

    if (char === "-" && next === "-") {
      const start = i;
      i += 2;
      while (i < sql.length && sql[i] !== "\n") i += 1;
      blank(start, i);
      continue;
    }

    if (char === "/" && next === "*") {
      const start = i;
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) i += 1;
      i = Math.min(sql.length, i + 2);
      blank(start, i);
      continue;
    }

    if (char === "'") {
      const start = i;
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i += 1;
          break;
        }
        i += 1;
      }
      blank(start, i);
      continue;
    }

    if (char === '"' || char === "`") {
      const quote = char;
      const start = i;
      i += 1;
      while (i < sql.length) {
        if (sql[i] === quote && sql[i + 1] === quote) {
          i += 2;
          continue;
        }
        if (sql[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      blank(start, i);
      continue;
    }

    if (dialect === "sqlserver" && char === "[") {
      const start = i;
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "]" && sql[i + 1] === "]") {
          i += 2;
          continue;
        }
        if (sql[i] === "]") {
          i += 1;
          break;
        }
        i += 1;
      }
      blank(start, i);
      continue;
    }

    i += 1;
  }

  return chars;
}
