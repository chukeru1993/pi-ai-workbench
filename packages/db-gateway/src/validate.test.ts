import { describe, expect, it } from "vitest";
import { validateReadOnlySql } from "./validate.ts";

const allowed = (sql: string, dialect: "sqlserver" | "oracle" = "sqlserver") => {
  const result = validateReadOnlySql(sql, dialect);
  expect(result.reason).toBeNull();
  expect(result.ok).toBe(true);
  return result;
};

const rejected = (sql: string, dialect: "sqlserver" | "oracle" = "sqlserver") => {
  const result = validateReadOnlySql(sql, dialect);
  expect(result.ok).toBe(false);
  expect(result.reason).toBeTruthy();
  return result;
};

describe("read-only SQL validator", () => {
  it("allows SELECT with one trailing semicolon and removes it", () => {
    expect(allowed("SELECT * FROM t;").sql).toBe("SELECT * FROM t");
    expect(allowed("SELECT * FROM t; -- note").sql).toBe("SELECT * FROM t -- note");
    expect(allowed("SELECT 1").sql).toBe("SELECT 1");
  });

  it("allows CTEs and common read-only constructs", () => {
    allowed("WITH x AS (SELECT 1 AS n) SELECT * FROM x");
    allowed("SELECT TOP 10 * FROM t WITH (NOLOCK)");
    allowed("SELECT * FROM t ORDER BY id OFFSET 10 ROWS FETCH NEXT 5 ROWS ONLY");
    allowed("SELECT * FROM t WHERE updated_at > '2020-01-01' AND created_by = 'x'");
    allowed("SELECT REPLACE(name, 'a', 'b') FROM t", "oracle");
    allowed("SELECT * FROM t WHERE ROWNUM <= 10", "oracle");
  });

  it("ignores keywords inside strings, comments and quoted identifiers", () => {
    allowed("SELECT * FROM t WHERE note = 'delete from t' -- update table");
    allowed("SELECT * FROM t /* ; drop table x */");
    allowed('SELECT "delete" FROM t');
    allowed("SELECT [update] FROM t");
    allowed("SELECT q'[delete from t]' FROM dual", "oracle");
  });

  it("rejects writes, DDL, procedures and session changes", () => {
    rejected("UPDATE t SET x = 1");
    rejected("DELETE FROM t");
    rejected("INSERT INTO t VALUES (1)");
    rejected("MERGE INTO t USING x ON (1=1) WHEN MATCHED THEN UPDATE SET a = 1");
    rejected("DROP TABLE t");
    rejected("ALTER TABLE t ADD c INT");
    rejected("CREATE TABLE t (id INT)");
    rejected("TRUNCATE TABLE t");
    rejected("EXEC sp_who");
    rejected("EXECUTE dbms_lock.sleep(1)", "oracle");
    rejected("CALL p()", "oracle");
    rejected("SELECT DBMS_LOB.SUBSTR(x) FROM t", "oracle");
    rejected("SELECT * FROM OPENROWSET('SQLNCLI', 'x', 'SELECT 1')");
    rejected("SELECT * FROM t LOCK IN SHARE MODE");
    rejected("SELECT * FROM t WAITFOR DELAY '00:00:01'");
    rejected("SELECT * FROM t FOR UPDATE");
    rejected("SET NOCOUNT ON");
    rejected("USE master");
  });

  it("rejects multi-statement SQL and PL/SQL blocks", () => {
    rejected("SELECT 1; SELECT 2");
    rejected("SELECT 1;;");
    rejected("SELECT 1\nGO\nSELECT 2");
    rejected("BEGIN UPDATE t SET x = 1; END;", "oracle");
    rejected("DECLARE x NUMBER; BEGIN NULL; END;", "oracle");
    rejected("SELECT * INTO backup FROM t");
    rejected("");
  });
});
