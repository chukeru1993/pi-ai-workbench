-- P3 运维：按 created_at 清理过期数据库查询审计，保留策略默认 90 天。
CREATE INDEX IF NOT EXISTS db_query_audits_created_idx
  ON db_query_audits (created_at);
