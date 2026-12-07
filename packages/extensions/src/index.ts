import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

/**
 * Stage 1 verification tool: echoes a short note.
 * Demonstrates customTools registration, tool_call events, and result display.
 * No filesystem or network side effects.
 */
export const echoNoteTool = defineTool({
  name: "echo_note",
  label: "Echo Note",
  description: "Echo a short note back to the user. Use when asked to test a tool or repeat a message.",
  promptSnippet: "echo_note(text): repeat a short note",
  parameters: Type.Object({
    text: Type.String({ description: "The note to echo", maxLength: 500 }),
  }),
  async execute(_toolCallId, params) {
    return {
      content: [{ type: "text" as const, text: `Echo: ${params.text}` }],
      details: { echoed: true, length: params.text.length },
    };
  },
});

export const stage1Tools = [echoNoteTool];

/**
 * M4 knowledge-base tools. Database access is injected via callbacks so this
 * package stays independent of the persistence layer; the server wires these
 * to its Repository when constructing the PiAdapter.
 */
export interface PlaybookToolDeps {
  search: (query: string, limit: number) => Array<{
    id: string;
    title: string;
    product: string | null;
    category: string | null;
    symptom: string | null;
    snippet: string;
    score: number;
    matchedFields: string[];
    updatedAt: string;
    version: number;
  }>;
  get: (id: string) => {
    id: string; title: string; symptom: string | null; scope: string | null; rootCause: string | null;
    steps: string[]; solution: string | null; commands: string | null; notes: string | null; status: string;
  } | null;
}

export function createPlaybookTools(deps: PlaybookToolDeps) {
  const searchPlaybooksTool = defineTool({
    name: "search_playbooks",
    label: "Search Knowledge",
    description: "Search published troubleshooting knowledge (知识库) with ranked BM25 matches. Returns id/title/product/category/symptom/snippet/score/matchedFields.",
    promptSnippet: "search_playbooks(query, limit?): ranked search over published troubleshooting knowledge",
    parameters: Type.Object({
      query: Type.String({ description: "Symptom or error keywords, e.g. '对象名无效 208'", minLength: 1, maxLength: 200 }),
      limit: Type.Optional(Type.Number({ description: "Max results, default 5", minimum: 1, maximum: 20 })),
    }),
    async execute(_toolCallId, params) {
      const results = deps.search(params.query, params.limit ?? 5);
      const payload = results.map((r) => ({
        id: r.id,
        title: r.title,
        product: r.product,
        category: r.category,
        symptom: r.symptom,
        snippet: r.snippet,
        score: r.score,
        matchedFields: r.matchedFields,
        updatedAt: r.updatedAt,
        version: r.version,
      }));
      return {
        content: [{ type: "text" as const, text: JSON.stringify(payload, null, 0) }],
        details: { hits: results.length },
      };
    },
  });

  const getPlaybookTool = defineTool({
    name: "get_playbook",
    label: "Get Playbook",
    description: "Fetch the full content of a published playbook by id (steps, root cause, solution, commands).",
    promptSnippet: "get_playbook(id): full playbook detail",
    parameters: Type.Object({
      id: Type.String({ description: "Playbook id from search_playbooks", maxLength: 100 }),
    }),
    async execute(_toolCallId, params) {
      const playbook = deps.get(params.id);
      if (!playbook || playbook.status !== "published") {
        return { content: [{ type: "text" as const, text: `Playbook ${params.id} not found or not published.` }], details: { hit: false } };
      }
      return { content: [{ type: "text" as const, text: JSON.stringify(playbook, null, 2) }], details: { hit: true } };
    },
  });

  return [searchPlaybooksTool, getPlaybookTool];
}
