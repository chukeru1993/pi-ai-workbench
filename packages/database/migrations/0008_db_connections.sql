-- P1 数据库连接管理：Agent 只读查询的外部测试库。
-- 密码由服务端加密后存入 password_enc；options_json 保存 SQL Server TLS 开关。

CREATE TABLE IF NOT EXISTS db_connections (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  database_name TEXT NOT NULL,
  username TEXT NOT NULL,
  password_enc TEXT NOT NULL,
  options_json TEXT NOT NULL DEFAULT '{}',
  environment TEXT NOT NULL DEFAULT 'test',
  enabled INTEGER NOT NULL DEFAULT 1,
  max_rows INTEGER NOT NULL DEFAULT 100,
  timeout_ms INTEGER NOT NULL DEFAULT 15000,
  last_tested_at TEXT,
  last_test_ok INTEGER,
  last_test_message TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS db_connections_workspace_idx ON db_connections (workspace_id);
CREATE UNIQUE INDEX IF NOT EXISTS db_connections_workspace_name_idx ON db_connections (workspace_id, name);
