-- M2 capability cards: profile system prompt + session capability link.
-- Applied once by src/migrate.ts on top of 0002_team_auth.

ALTER TABLE agent_profiles ADD COLUMN system_prompt TEXT;
ALTER TABLE agent_sessions ADD COLUMN capability_id TEXT;