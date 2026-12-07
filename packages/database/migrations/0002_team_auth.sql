-- M1 team auth & product skeleton. Mirrors src/schema.ts additions.
-- Applied once by src/migrate.ts on top of 0001_init.

ALTER TABLE users ADD COLUMN username TEXT;
ALTER TABLE users ADD COLUMN password_hash TEXT;
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'member';
ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS users_username_idx ON users(username) WHERE username IS NOT NULL;

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions(user_id);

ALTER TABLE agent_sessions ADD COLUMN user_id TEXT;
ALTER TABLE audit_logs ADD COLUMN user_id TEXT;

CREATE TABLE IF NOT EXISTS capabilities (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  name TEXT NOT NULL, description TEXT, icon TEXT, category TEXT,
  profile_id TEXT NOT NULL, intro TEXT, examples_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft', sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS capabilities_workspace_idx ON capabilities(workspace_id);

CREATE TABLE IF NOT EXISTS playbooks (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  title TEXT NOT NULL, symptom TEXT, scope TEXT, root_cause TEXT,
  steps_json TEXT NOT NULL DEFAULT '[]', solution TEXT, commands TEXT, notes TEXT,
  status TEXT NOT NULL DEFAULT 'draft', created_by TEXT, source_session_id TEXT,
  review_note TEXT, reviewed_by TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS playbooks_workspace_idx ON playbooks(workspace_id);

CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  user_id TEXT NOT NULL, session_id TEXT, filename TEXT NOT NULL,
  stored_path TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS uploads_user_idx ON uploads(user_id);