-- Initial schema for Pi AI Workbench (SQLite).
-- Mirrors src/schema.ts. Applied by src/migrate.ts and tracked in __migrations.

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, display_name TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workspace_members (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  user_id TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL DEFAULT 'member',
  created_at TEXT NOT NULL, UNIQUE(workspace_id, user_id)
);
CREATE TABLE IF NOT EXISTS agent_sessions (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  name TEXT, status TEXT NOT NULL DEFAULT 'idle', current_model TEXT,
  agent_profile_id TEXT, session_file TEXT, cwd TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_sessions_workspace_idx ON agent_sessions(workspace_id);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  session_id TEXT REFERENCES agent_sessions(id), kind TEXT NOT NULL DEFAULT 'agent_message',
  status TEXT NOT NULL DEFAULT 'pending', input TEXT NOT NULL, error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tasks_workspace_idx ON tasks(workspace_id);
CREATE TABLE IF NOT EXISTS agent_profiles (
  id TEXT NOT NULL, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  name TEXT NOT NULL, description TEXT, model_provider TEXT, model_id TEXT,
  tools_json TEXT NOT NULL DEFAULT '[]', skills_json TEXT NOT NULL DEFAULT '[]',
  UNIQUE(workspace_id, id)
);
CREATE TABLE IF NOT EXISTS extension_configs (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
  config_json TEXT NOT NULL DEFAULT '{}', UNIQUE(workspace_id, name)
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  action TEXT NOT NULL, resource_type TEXT NOT NULL, resource_id TEXT,
  detail TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_logs_workspace_idx ON audit_logs(workspace_id);
CREATE UNIQUE INDEX IF NOT EXISTS extension_configs_workspace_name_idx
  ON extension_configs(workspace_id, name);
