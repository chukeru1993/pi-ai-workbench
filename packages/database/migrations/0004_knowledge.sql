-- Phase 0 knowledge base foundation: evidence, classification, version chain,
-- taxonomy dictionary, and a trigram FTS index for Chinese/error-code search.
-- Mirrors src/schema.ts and the bootstrapSchema() forward-compatible columns.

ALTER TABLE playbooks ADD COLUMN product TEXT;
ALTER TABLE playbooks ADD COLUMN category TEXT;
ALTER TABLE playbooks ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE playbooks ADD COLUMN error_codes_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE playbooks ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE playbooks ADD COLUMN supersedes_id TEXT;
ALTER TABLE playbooks ADD COLUMN superseded_by TEXT;
ALTER TABLE playbooks ADD COLUMN evidence_json TEXT;
ALTER TABLE playbooks ADD COLUMN published_at TEXT;
ALTER TABLE playbooks ADD COLUMN last_verified_at TEXT;
ALTER TABLE playbooks ADD COLUMN usage_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE playbooks ADD COLUMN helpful_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE playbooks ADD COLUMN not_helpful_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS playbooks_workspace_status_idx ON playbooks(workspace_id, status);

CREATE TABLE IF NOT EXISTS knowledge_taxonomy (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  aliases_json TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(workspace_id, type, name)
);
CREATE UNIQUE INDEX IF NOT EXISTS knowledge_taxonomy_workspace_type_name
  ON knowledge_taxonomy(workspace_id, type, name);

CREATE VIRTUAL TABLE IF NOT EXISTS playbooks_fts USING fts5(
  playbook_id UNINDEXED,
  title,
  symptom,
  product,
  category,
  error_codes,
  root_cause,
  steps,
  solution,
  tags,
  tokenize = 'trigram'
);

CREATE TRIGGER IF NOT EXISTS playbooks_fts_ai AFTER INSERT ON playbooks BEGIN
  INSERT INTO playbooks_fts(playbook_id, title, symptom, product, category, error_codes, root_cause, steps, solution, tags)
  VALUES (new.id, new.title, IFNULL(new.symptom, ''), IFNULL(new.product, ''), IFNULL(new.category, ''),
          IFNULL(new.error_codes_json, ''), IFNULL(new.root_cause, ''), IFNULL(new.steps_json, ''),
          IFNULL(new.solution, ''), IFNULL(new.tags_json, ''));
END;

CREATE TRIGGER IF NOT EXISTS playbooks_fts_ad AFTER DELETE ON playbooks BEGIN
  DELETE FROM playbooks_fts WHERE playbook_id = old.id;
END;

CREATE TRIGGER IF NOT EXISTS playbooks_fts_au AFTER UPDATE ON playbooks BEGIN
  DELETE FROM playbooks_fts WHERE playbook_id = old.id;
  INSERT INTO playbooks_fts(playbook_id, title, symptom, product, category, error_codes, root_cause, steps, solution, tags)
  VALUES (new.id, new.title, IFNULL(new.symptom, ''), IFNULL(new.product, ''), IFNULL(new.category, ''),
          IFNULL(new.error_codes_json, ''), IFNULL(new.root_cause, ''), IFNULL(new.steps_json, ''),
          IFNULL(new.solution, ''), IFNULL(new.tags_json, ''));
END;

INSERT INTO playbooks_fts(playbook_id, title, symptom, product, category, error_codes, root_cause, steps, solution, tags)
SELECT p.id, p.title, IFNULL(p.symptom, ''), IFNULL(p.product, ''), IFNULL(p.category, ''),
       IFNULL(p.error_codes_json, ''), IFNULL(p.root_cause, ''), IFNULL(p.steps_json, ''),
       IFNULL(p.solution, ''), IFNULL(p.tags_json, '')
FROM playbooks p
WHERE NOT EXISTS (SELECT 1 FROM playbooks_fts f WHERE f.playbook_id = p.id);

UPDATE playbooks SET published_at = updated_at
WHERE status = 'published' AND published_at IS NULL;
