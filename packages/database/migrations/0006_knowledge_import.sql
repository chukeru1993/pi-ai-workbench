-- Knowledge imports from DingTalk (docs/钉钉知识库导入改造方案.md §10).
-- Adds typed/sourced entries with full body text, and keeps the FTS index in
-- sync by rebuilding it (FTS5 cannot add a column in place).
--
-- Mirrors bootstrapSchema() in src/client.ts. If this database was started by the
-- server, the columns already exist and the server bootstrap has already rebuilt
-- the index; running this file is then a no-op apart from the FTS rebuild.

ALTER TABLE playbooks ADD COLUMN type TEXT NOT NULL DEFAULT 'troubleshooting';
ALTER TABLE playbooks ADD COLUMN origin TEXT NOT NULL DEFAULT 'session';
ALTER TABLE playbooks ADD COLUMN body_md TEXT;
ALTER TABLE playbooks ADD COLUMN images_json TEXT;
ALTER TABLE playbooks ADD COLUMN source_url TEXT;
ALTER TABLE playbooks ADD COLUMN source_title TEXT;
ALTER TABLE playbooks ADD COLUMN confidence TEXT;
ALTER TABLE playbooks ADD COLUMN metadata_verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE playbooks ADD COLUMN parent_id TEXT;
ALTER TABLE playbooks ADD COLUMN section_path TEXT;
ALTER TABLE playbooks ADD COLUMN prerequisite TEXT;

CREATE INDEX IF NOT EXISTS playbooks_workspace_origin_idx ON playbooks(workspace_id, origin);

-- Rebuild the trigram index so `body` participates at a low weight.
DROP TRIGGER IF EXISTS playbooks_fts_ai;
DROP TRIGGER IF EXISTS playbooks_fts_ad;
DROP TRIGGER IF EXISTS playbooks_fts_au;
DROP TABLE IF EXISTS playbooks_fts;

CREATE VIRTUAL TABLE playbooks_fts USING fts5(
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
  body,
  tokenize = 'trigram'
);

CREATE TRIGGER IF NOT EXISTS playbooks_fts_ai AFTER INSERT ON playbooks BEGIN
  INSERT INTO playbooks_fts(playbook_id, title, symptom, product, category, error_codes, root_cause, steps, solution, tags, body)
  VALUES (new.id, new.title, IFNULL(new.symptom, ''), IFNULL(new.product, ''), IFNULL(new.category, ''),
          IFNULL(new.error_codes_json, ''), IFNULL(new.root_cause, ''), IFNULL(new.steps_json, ''),
          IFNULL(new.solution, ''), IFNULL(new.tags_json, ''), IFNULL(new.body_md, ''));
END;

CREATE TRIGGER IF NOT EXISTS playbooks_fts_ad AFTER DELETE ON playbooks BEGIN
  DELETE FROM playbooks_fts WHERE playbook_id = old.id;
END;

CREATE TRIGGER IF NOT EXISTS playbooks_fts_au AFTER UPDATE ON playbooks BEGIN
  DELETE FROM playbooks_fts WHERE playbook_id = old.id;
  INSERT INTO playbooks_fts(playbook_id, title, symptom, product, category, error_codes, root_cause, steps, solution, tags, body)
  VALUES (new.id, new.title, IFNULL(new.symptom, ''), IFNULL(new.product, ''), IFNULL(new.category, ''),
          IFNULL(new.error_codes_json, ''), IFNULL(new.root_cause, ''), IFNULL(new.steps_json, ''),
          IFNULL(new.solution, ''), IFNULL(new.tags_json, ''), IFNULL(new.body_md, ''));
END;

INSERT INTO playbooks_fts(playbook_id, title, symptom, product, category, error_codes, root_cause, steps, solution, tags, body)
SELECT p.id, p.title, IFNULL(p.symptom, ''), IFNULL(p.product, ''), IFNULL(p.category, ''),
       IFNULL(p.error_codes_json, ''), IFNULL(p.root_cause, ''), IFNULL(p.steps_json, ''),
       IFNULL(p.solution, ''), IFNULL(p.tags_json, ''), IFNULL(p.body_md, '')
FROM playbooks p;
