import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WorkbenchDatabase } from "@workbench/database";
import type { MemberStats, MemberStatsDay } from "@workbench/shared";
import type { ServerConfig } from "../config.ts";

function todayIso(): string {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

function shiftIso(date: string, days: number): string {
  const base = new Date(`${date}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

function workspaceIdOf(request: FastifyRequest, config: ServerConfig): string {
  const principal = request.principal;
  if (principal && !principal.dev) return principal.workspaceId ?? config.teamWorkspaceId;
  const header = request.headers["x-workspace-id"];
  return (Array.isArray(header) ? header[0] : header) ?? config.defaultWorkspaceId;
}

/**
 * Member-facing statistics (工作台「统计查询」). Members only ever see their own
 * sessions and knowledge; dev principals see the whole workspace.
 */
export function registerStatsRoutes({ server, config, database }: { server: FastifyInstance; config: ServerConfig; database: WorkbenchDatabase }): void {
  server.get("/api/workspaces/:wid/mystats", async (request) => {
    const { wid } = request.params as { wid: string };
    const principal = request.principal;
    const userId = principal?.dev ? null : principal?.userId ?? null;

    const rawDays = Number((request.query as { days?: string }).days ?? 30);
    const days = Number.isFinite(rawDays) ? Math.min(Math.max(Math.round(rawDays), 1), 365) : 30;
    const to = todayIso();
    const from = shiftIso(to, -(days - 1));

    const sessionFilter = userId ? "AND s.user_id = ?" : "";
    const userArgs = userId ? [userId] : [];

    // Daily session counts in range.
    const sessionRows = database.sqlite
      .prepare(
        `SELECT substr(s.created_at, 1, 10) AS day, s.capability_id, s.status
           FROM agent_sessions s
          WHERE s.workspace_id = ? AND substr(s.created_at, 1, 10) BETWEEN ? AND ? ${sessionFilter}`,
      )
      .all(wid, from, to, ...userArgs) as Array<{ day: string; capability_id: string | null; status: string }>;

    // Capability names for the whole workspace (rows without one show as 未通过能力发起).
    const capabilities = database.sqlite
      .prepare("SELECT id, name FROM capabilities WHERE workspace_id = ?")
      .all(wid) as Array<{ id: string; name: string }>;
    const capabilityNames = new Map(capabilities.map((capability) => [capability.id, capability.name]));

    // Knowledge submissions (created) and publications, per day.
    const knowledgeRows = database.sqlite
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day, status,
                CASE WHEN published_at IS NOT NULL AND substr(published_at, 1, 10) BETWEEN ? AND ? THEN 1 ELSE 0 END AS published_in_range
           FROM playbooks
          WHERE workspace_id = ? AND substr(created_at, 1, 10) BETWEEN ? AND ? ${userId ? "AND created_by = ?" : ""}`,
      )
      .all(from, to, wid, from, to, ...(userId ? [userId] : [])) as Array<{
      day: string;
      status: string;
      published_in_range: number;
    }>;

    // Knowledge status breakdown is all-time (the card reads better than a windowed one).
    const knowledgeStatusRows = database.sqlite
      .prepare(`SELECT status, COUNT(*) AS c FROM playbooks WHERE workspace_id = ? ${userId ? "AND created_by = ?" : ""} GROUP BY status`)
      .all(wid, ...(userId ? [userId] : [])) as Array<{ status: string; c: number }>;

    // Task runs attributable to the user's sessions.
    const taskRunRow = database.sqlite
      .prepare(
        `SELECT COUNT(*) AS c FROM tasks t JOIN agent_sessions s ON s.id = t.session_id
          WHERE s.workspace_id = ? AND substr(t.created_at, 1, 10) BETWEEN ? AND ? ${sessionFilter}`,
      )
      .get(wid, from, to, ...userArgs) as { c: number };

    const dailyTrend: MemberStatsDay[] = [];
    const capabilityCounts = new Map<string, number>();
    const statusCounts = new Map<string, number>();
    const sessionDays = new Set<string>();
    let sessions = 0;

    for (let date = from; date <= to; date = shiftIso(date, 1)) {
      dailyTrend.push({ date, sessions: 0, knowledge: 0 });
    }
    const dayIndex = new Map(dailyTrend.map((entry) => [entry.date, entry]));

    for (const row of sessionRows) {
      sessions += 1;
      sessionDays.add(row.day);
      const trend = dayIndex.get(row.day);
      if (trend) trend.sessions += 1;
      const key = row.capability_id ?? "";
      capabilityCounts.set(key, (capabilityCounts.get(key) ?? 0) + 1);
      statusCounts.set(row.status, (statusCounts.get(row.status) ?? 0) + 1);
    }

    let knowledgeSubmitted = 0;
    let knowledgePublished = 0;
    for (const row of knowledgeRows) {
      knowledgeSubmitted += 1;
      knowledgePublished += row.published_in_range;
      const trend = dayIndex.get(row.day);
      if (trend) trend.knowledge += 1;
    }

    const byCapability = [...capabilityCounts.entries()]
      .map(([capabilityId, count]) => ({
        capabilityId: capabilityId || null,
        name: capabilityId ? capabilityNames.get(capabilityId) ?? "已下架能力" : "未通过能力发起",
        count,
      }))
      .sort((a, b) => b.count - a.count);

    const stats: MemberStats = {
      range: { from, to, days },
      overview: {
        sessions,
        activeDays: sessionDays.size,
        taskRuns: taskRunRow.c,
        knowledgeSubmitted,
        knowledgePublished,
      },
      dailyTrend,
      byCapability,
      statusBreakdown: [...statusCounts.entries()]
        .map(([status, count]) => ({ status, count }))
        .sort((a, b) => b.count - a.count),
      knowledgeByStatus: Object.fromEntries(knowledgeStatusRows.map((row) => [row.status, row.c])),
    };

    return stats;
  });
}
