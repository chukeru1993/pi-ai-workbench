-- 同义词组：全局词级映射（如 患者↔病人、就诊↔接诊）。
-- 检索时组内任一词出现在查询里，其余词自动加入扩展词表（见 repository.searchKnowledgePaged）。
-- 由管理后台「知识分类」页人工维护，不做自动生成。

CREATE TABLE IF NOT EXISTS knowledge_synonyms (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  terms_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS knowledge_synonyms_workspace_idx ON knowledge_synonyms (workspace_id);
