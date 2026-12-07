-- Phase 3: ops feedback and search telemetry for the knowledge dashboard.

CREATE TABLE IF NOT EXISTS knowledge_feedback (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  playbook_id TEXT NOT NULL,
  user_id TEXT,
  session_id TEXT,
  helpful INTEGER NOT NULL,
  query TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS knowledge_feedback_workspace_idx ON knowledge_feedback(workspace_id);
CREATE INDEX IF NOT EXISTS knowledge_feedback_playbook_idx ON knowledge_feedback(playbook_id);

CREATE TABLE IF NOT EXISTS knowledge_search_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  user_id TEXT,
  query TEXT NOT NULL,
  hit_count INTEGER NOT NULL,
  top_playbook_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS knowledge_search_events_workspace_idx
  ON knowledge_search_events(workspace_id, created_at);

-- Existing published entries get their first verification baseline from publish time.
UPDATE playbooks SET last_verified_at = published_at
WHERE status = 'published' AND last_verified_at IS NULL AND published_at IS NOT NULL;
