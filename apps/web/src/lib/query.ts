/** Central React Query keys. Keep session-scoped keys parameterised so SSE
 * terminal events can invalidate exactly one history/fetch. */
export const queryKeys = {
  sessions: ["sessions"] as const,
  capabilities: ["capabilities"] as const,
  taxonomy: ["taxonomy"] as const,
  session: (sessionId: string) => ["session", sessionId] as const,
  history: (sessionId: string) => ["history", sessionId] as const,
  uploads: (sessionId: string) => ["uploads", sessionId] as const,
  thinkingLevel: (sessionId: string) => ["thinkingLevel", sessionId] as const,
  myPlaybooks: ["playbooks", "mine"] as const,
  playbookSearch: (query: string, product: string, category: string) =>
    ["playbooks", "search", query, product, category] as const,
  playbook: (playbookId: string) => ["playbooks", "detail", playbookId] as const,
  admin: {
    users: ["admin", "users"] as const,
    capabilities: ["admin", "capabilities"] as const,
    dbConnections: ["admin", "db-connections"] as const,
    dbQueryAudits: (filters: Record<string, string>, page: number) =>
      ["admin", "db-query-audits", filters, page] as const,
    skills: ["admin", "skills"] as const,
    playbooks: ["admin", "playbooks"] as const,
    stalePlaybooks: ["admin", "playbooks", "stale"] as const,
    similarPlaybooks: (playbookId: string) => ["admin", "playbooks", playbookId, "similar"] as const,
    taxonomy: (type: "all" | "product" | "category") => ["admin", "taxonomy", type] as const,
    knowledgeStats: ["admin", "knowledge", "stats"] as const,
  },
};
