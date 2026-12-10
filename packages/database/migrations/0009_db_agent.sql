-- P2 Agent 查询：能力级数据库白名单 + 只读查询审计。
-- 审计只保留 SQL 与指标，不保存结果行，避免患者数据落盘。

CREATE TABLE IF NOT EXISTS capability_db_connections (
  capability_id TEXT NOT NULL REFERENCES capabilities(id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES db_connections(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS capability_db_connections_unique
  ON capability_db_connections (capability_id, connection_id);

CREATE TABLE IF NOT EXISTS db_query_audits (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  session_id TEXT,
  user_id TEXT,
  connection_id TEXT NOT NULL,
  sql_text TEXT NOT NULL,
  status TEXT NOT NULL,
  error_code TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  row_count INTEGER NOT NULL DEFAULT 0,
  truncated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS db_query_audits_workspace_idx
  ON db_query_audits (workspace_id, created_at);

CREATE INDEX IF NOT EXISTS db_query_audits_connection_idx
  ON db_query_audits (connection_id);
