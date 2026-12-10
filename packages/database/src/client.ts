import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema.ts";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export interface DatabaseOptions {
  /** Absolute path to the SQLite file. Defaults to data/workbench.db. */
  file?: string;
  /** Run schema bootstrap statements. Defaults to true. */
  autoMigrate?: boolean;
}

export interface WorkbenchDatabase {
  sqlite: Database.Database;
  db: ReturnType<typeof drizzle<typeof schema>>;
  file: string;
  close: () => void;
}

/** Idempotent schema bootstrap. Used in single-instance Stage 1; see docs. */
export function bootstrapSchema(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, username TEXT UNIQUE, display_name TEXT NOT NULL,
      password_hash TEXT, role TEXT NOT NULL DEFAULT 'member',
      status TEXT NOT NULL DEFAULT 'active', must_change_password INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL, expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions(user_id);
    CREATE TABLE IF NOT EXISTS workspace_members (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      user_id TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL DEFAULT 'member',
      created_at TEXT NOT NULL, UNIQUE(workspace_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS agent_sessions (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      user_id TEXT,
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
      config_json TEXT NOT NULL DEFAULT '{}',
      UNIQUE(workspace_id, name)
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      user_id TEXT,
      action TEXT NOT NULL, resource_type TEXT NOT NULL, resource_id TEXT,
      detail TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS audit_logs_workspace_idx ON audit_logs(workspace_id);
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
    CREATE TABLE IF NOT EXISTS db_connections (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      name TEXT NOT NULL, kind TEXT NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL,
      database_name TEXT NOT NULL, username TEXT NOT NULL, password_enc TEXT NOT NULL,
      options_json TEXT NOT NULL DEFAULT '{}', environment TEXT NOT NULL DEFAULT 'test',
      enabled INTEGER NOT NULL DEFAULT 1, max_rows INTEGER NOT NULL DEFAULT 100,
      timeout_ms INTEGER NOT NULL DEFAULT 15000, last_tested_at TEXT,
      last_test_ok INTEGER, last_test_message TEXT, created_by TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS db_connections_workspace_idx ON db_connections(workspace_id);
    CREATE UNIQUE INDEX IF NOT EXISTS db_connections_workspace_name_idx
      ON db_connections(workspace_id, name);
    CREATE TABLE IF NOT EXISTS capability_db_connections (
      capability_id TEXT NOT NULL REFERENCES capabilities(id) ON DELETE CASCADE,
      connection_id TEXT NOT NULL REFERENCES db_connections(id) ON DELETE CASCADE
    );
    CREATE UNIQUE INDEX IF NOT EXISTS capability_db_connections_unique
      ON capability_db_connections(capability_id, connection_id);
    CREATE TABLE IF NOT EXISTS db_query_audits (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, session_id TEXT, user_id TEXT,
      connection_id TEXT NOT NULL, sql_text TEXT NOT NULL, status TEXT NOT NULL,
      error_code TEXT, duration_ms INTEGER NOT NULL DEFAULT 0,
      row_count INTEGER NOT NULL DEFAULT 0, truncated INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS db_query_audits_workspace_idx
      ON db_query_audits(workspace_id, created_at);
    CREATE INDEX IF NOT EXISTS db_query_audits_connection_idx
      ON db_query_audits(connection_id);
    CREATE INDEX IF NOT EXISTS db_query_audits_created_idx
      ON db_query_audits(created_at);
    -- Unique index created independently so it applies to databases that were
    -- bootstrapped before the UNIQUE clause was added to the CREATE TABLE.
    CREATE UNIQUE INDEX IF NOT EXISTS extension_configs_workspace_name_idx
      ON extension_configs(workspace_id, name);
  `);
  // Incremental columns for databases bootstrapped before M1 (0002_team_auth).
  // ALTER TABLE ADD COLUMN has no IF NOT EXISTS in SQLite; duplicate-column
  // errors mean the column is already present and are safe to ignore.
  const addColumn = (table: string, column: string, definition: string) => {
    try {
      sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    } catch (error) {
      if (!String(error).includes("duplicate column")) throw error;
    }
  };
  addColumn("users", "username", "TEXT");
  addColumn("users", "password_hash", "TEXT");
  addColumn("users", "role", "TEXT NOT NULL DEFAULT 'member'");
  addColumn("users", "status", "TEXT NOT NULL DEFAULT 'active'");
  addColumn("users", "must_change_password", "INTEGER NOT NULL DEFAULT 0");
  addColumn("agent_sessions", "user_id", "TEXT");
  addColumn("agent_sessions", "capability_id", "TEXT");
  addColumn("agent_profiles", "system_prompt", "TEXT");
  addColumn("audit_logs", "user_id", "TEXT");
  // Knowledge base fields (Phase 0). Kept in bootstrapSchema as well as the
  // versioned migration because the live server bootstraps its schema on start.
  addColumn("playbooks", "product", "TEXT");
  addColumn("playbooks", "category", "TEXT");
  addColumn("playbooks", "tags_json", "TEXT NOT NULL DEFAULT '[]'");
  addColumn("playbooks", "error_codes_json", "TEXT NOT NULL DEFAULT '[]'");
  addColumn("playbooks", "version", "INTEGER NOT NULL DEFAULT 1");
  addColumn("playbooks", "supersedes_id", "TEXT");
  addColumn("playbooks", "superseded_by", "TEXT");
  addColumn("playbooks", "evidence_json", "TEXT");
  addColumn("playbooks", "published_at", "TEXT");
  addColumn("playbooks", "last_verified_at", "TEXT");
  addColumn("playbooks", "usage_count", "INTEGER NOT NULL DEFAULT 0");
  addColumn("playbooks", "helpful_count", "INTEGER NOT NULL DEFAULT 0");
  addColumn("playbooks", "not_helpful_count", "INTEGER NOT NULL DEFAULT 0");
  sqlite.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS users_username_idx ON users(username) WHERE username IS NOT NULL;
    CREATE INDEX IF NOT EXISTS playbooks_workspace_status_idx ON playbooks(workspace_id, status);
    CREATE TABLE IF NOT EXISTS knowledge_taxonomy (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      type TEXT NOT NULL, name TEXT NOT NULL, aliases_json TEXT NOT NULL DEFAULT '[]',
      sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(workspace_id, type, name)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS knowledge_taxonomy_workspace_type_name
      ON knowledge_taxonomy(workspace_id, type, name);

    CREATE TABLE IF NOT EXISTS knowledge_feedback (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      playbook_id TEXT NOT NULL, user_id TEXT, session_id TEXT,
      helpful INTEGER NOT NULL, query TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS knowledge_feedback_workspace_idx ON knowledge_feedback(workspace_id);
    CREATE INDEX IF NOT EXISTS knowledge_feedback_playbook_idx ON knowledge_feedback(playbook_id);

    CREATE TABLE IF NOT EXISTS knowledge_synonyms (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      terms_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS knowledge_synonyms_workspace_idx ON knowledge_synonyms(workspace_id);

    CREATE TABLE IF NOT EXISTS knowledge_search_events (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
      user_id TEXT, query TEXT NOT NULL, hit_count INTEGER NOT NULL,
      top_playbook_id TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS knowledge_search_events_workspace_idx
      ON knowledge_search_events(workspace_id, created_at);

    UPDATE playbooks SET published_at = updated_at
    WHERE status = 'published' AND published_at IS NULL;
    UPDATE playbooks SET last_verified_at = published_at
    WHERE status = 'published' AND last_verified_at IS NULL AND published_at IS NOT NULL;

    -- Custom tools used to be injected regardless of a Profile's allowlist. They are
    -- now gated by it (see pi-adapter resolveTools), so seed the knowledge tools into
    -- profiles that predate the change; otherwise existing capabilities lose them
    -- silently and the card checklist would no longer match what the Agent can call.
    UPDATE agent_profiles
    SET tools_json = (
      SELECT json_group_array(name) FROM (
        SELECT DISTINCT name FROM (
          SELECT value AS name FROM json_each(agent_profiles.tools_json)
          UNION ALL SELECT 'search_playbooks'
          UNION ALL SELECT 'get_playbook'
          UNION ALL SELECT 'get_knowledge_image'
        ) ORDER BY name
      )
    )
    WHERE tools_json IS NOT NULL
      AND json_valid(tools_json)
      AND tools_json NOT LIKE '%search_playbooks%';
  `);
  // Knowledge-import fields (docs/钉钉知识库导入改造方案.md §10). Added after the
  // base table so databases bootstrapped earlier pick them up incrementally.
  addColumn("playbooks", "type", "TEXT NOT NULL DEFAULT 'troubleshooting'");
  addColumn("playbooks", "origin", "TEXT NOT NULL DEFAULT 'session'");
  addColumn("playbooks", "body_md", "TEXT");
  addColumn("playbooks", "images_json", "TEXT");
  addColumn("playbooks", "source_url", "TEXT");
  addColumn("playbooks", "source_title", "TEXT");
  addColumn("playbooks", "confidence", "TEXT");
  addColumn("playbooks", "metadata_verified", "INTEGER NOT NULL DEFAULT 0");
  addColumn("playbooks", "parent_id", "TEXT");
  addColumn("playbooks", "section_path", "TEXT");
  addColumn("playbooks", "prerequisite", "TEXT");
  ensurePlaybookFts(sqlite);
}

/**
 * FTS5 cannot add a column in place, so the index is dropped and rebuilt when the
 * column set changes. `body` carries full text at a low BM25 weight so metadata
 * hits still outrank it while nothing becomes unreachable (see §6.2 of the plan).
 */
function ensurePlaybookFts(sqlite: Database.Database): void {
  const columns = (sqlite.prepare("PRAGMA table_info(playbooks_fts)").all() as Array<{ name: string }>).map(
    (column) => column.name,
  );
  if (columns.length > 0 && !columns.includes("body")) {
    sqlite.exec(`
      DROP TRIGGER IF EXISTS playbooks_fts_ai;
      DROP TRIGGER IF EXISTS playbooks_fts_ad;
      DROP TRIGGER IF EXISTS playbooks_fts_au;
      DROP TABLE IF EXISTS playbooks_fts;
    `);
  }
  sqlite.exec(`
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
  `);
  sqlite.exec(`
    INSERT INTO playbooks_fts(playbook_id, title, symptom, product, category, error_codes, root_cause, steps, solution, tags, body)
    SELECT p.id, p.title, IFNULL(p.symptom, ''), IFNULL(p.product, ''), IFNULL(p.category, ''),
           IFNULL(p.error_codes_json, ''), IFNULL(p.root_cause, ''), IFNULL(p.steps_json, ''),
           IFNULL(p.solution, ''), IFNULL(p.tags_json, ''), IFNULL(p.body_md, '')
    FROM playbooks p
    WHERE NOT EXISTS (SELECT 1 FROM playbooks_fts f WHERE f.playbook_id = p.id);
  `);
}

export function createDatabase(options: DatabaseOptions = {}): WorkbenchDatabase {
  const file = resolve(options.file ?? process.env.WORKBENCH_DB_FILE ?? "data/workbench.db");
  mkdirSync(dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  if (options.autoMigrate !== false) bootstrapSchema(sqlite);
  const db = drizzle(sqlite, { schema });
  return { sqlite, db, file, close: () => sqlite.close() };
}
