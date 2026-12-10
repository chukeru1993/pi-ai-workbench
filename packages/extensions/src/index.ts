import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export * from "./db-tools.ts";

/**
 * Stage 1 verification tool: echoes a short note.
 * Demonstrates customTools registration, tool_call events, and result display.
 * No filesystem or network side effects.
 */
const ECHO_DESCRIPTION =
  "Echo a short note back to the user. Use when asked to test a tool or repeat a message.";

export const echoNoteTool = defineTool({
  name: "echo_note",
  label: "Echo Note",
  description: ECHO_DESCRIPTION,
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

/** Advertised copy for the sample tool, so settings endpoints stay in sync. */
export const STAGE1_TOOL_SUMMARY: ReadonlyArray<{ name: string; description: string }> = [
  { name: "echo_note", description: ECHO_DESCRIPTION },
];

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
    type: string;
    origin: string;
    metadataVerified: boolean;
    sourceTitle: string | null;
  }>;
  get: (id: string) => {
    id: string;
    title: string;
    type: string;
    origin: string;
    symptom: string | null;
    scope: string | null;
    rootCause: string | null;
    steps: string[];
    solution: string | null;
    commands: string | null;
    notes: string | null;
    status: string;
    /** Full original Markdown. Image captions are inline as alt text. */
    bodyMd: string | null;
    images: Array<{ file: string; caption: string | null }>;
    sourceTitle: string | null;
    sourceUrl: string | null;
    confidence: string | null;
  } | null;
  /**
   * Load one recorded screenshot as base64 for direct inspection. Returns null for
   * anything not listed in the entry's image inventory.
   */
  loadImage: (
    playbookId: string,
    file: string,
  ) => { data: string; mimeType: string; caption: string | null } | null;
}

/** Guard against one huge document crowding out everything else in context. */
const MAX_BODY_CHARS = 20000;

/**
 * Tool copy lives in constants so the settings/health endpoints can advertise the
 * knowledge tools without constructing them (and without drifting from the real
 * definitions the model receives).
 */
const SEARCH_DESCRIPTION =
  "Search published knowledge (知识库) with ranked BM25 matches over title, error codes, steps and full text. " +
  "Returns id/title/type/origin/product/category/symptom/snippet/score/matchedFields. " +
  "origin=session means reviewed in-house knowledge; origin=dingtalk means an imported historical document that must be cited with its source title.";

const GET_DESCRIPTION =
  "Fetch one published knowledge entry by id. Returns structured fields plus `bodyMd`, the full original " +
  "document in Markdown whose image captions appear inline as `![caption](img/N-M.png)`. Each entry in " +
  "`images` carries a `url` you can embed in your reply as `![说明](url)` so the user sees the screenshot; " +
  "call `get_knowledge_image` when you need to read the screenshot yourself.";

const IMAGE_DESCRIPTION =
  "Open one screenshot attached to a knowledge entry so you can read it directly. Use when the answer depends " +
  "on what the picture shows — a config value, an error dialog, which button is highlighted. Takes the " +
  "`playbookId` and one `file` from `get_playbook`'s images list.";

/**
 * Advertised knowledge tools for `/api/health` and the workspace settings payload.
 * Kept next to the definitions so a rename or reword updates both.
 */
export const KNOWLEDGE_TOOL_SUMMARY: ReadonlyArray<{ name: string; description: string }> = [
  { name: "search_playbooks", description: SEARCH_DESCRIPTION },
  { name: "get_playbook", description: GET_DESCRIPTION },
  { name: "get_knowledge_image", description: IMAGE_DESCRIPTION },
];

export function createPlaybookTools(deps: PlaybookToolDeps) {
  const searchPlaybooksTool = defineTool({
    name: "search_playbooks",
    label: "Search Knowledge",
    description: SEARCH_DESCRIPTION,
    promptSnippet: "search_playbooks(query, limit?): ranked search over published knowledge",
    parameters: Type.Object({
      query: Type.String({ description: "Symptom or error keywords, e.g. '对象名无效 208'", minLength: 1, maxLength: 200 }),
      limit: Type.Optional(Type.Number({ description: "Max results, default 5", minimum: 1, maximum: 20 })),
    }),
    async execute(_toolCallId, params) {
      const results = deps.search(params.query, params.limit ?? 5);
      const payload = results.map((r) => ({
        id: r.id,
        title: r.title,
        type: r.type,
        origin: r.origin,
        product: r.product,
        category: r.category,
        symptom: r.symptom,
        snippet: r.snippet,
        score: r.score,
        matchedFields: r.matchedFields,
        updatedAt: r.updatedAt,
        version: r.version,
        sourceTitle: r.sourceTitle,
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
    description: GET_DESCRIPTION,
    promptSnippet: "get_playbook(id): full knowledge entry incl. image captions and embeddable image urls",
    parameters: Type.Object({
      id: Type.String({ description: "Playbook id from search_playbooks", maxLength: 100 }),
    }),
    async execute(_toolCallId, params) {
      const playbook = deps.get(params.id);
      if (!playbook || playbook.status !== "published") {
        return {
          content: [{ type: "text" as const, text: `Playbook ${params.id} not found or not published.` }],
          details: { hit: false, truncated: false },
        };
      }
      const body = playbook.bodyMd;
      const truncated = Boolean(body && body.length > MAX_BODY_CHARS);
      // Explicit allowlist: the shape the model sees must not drift silently when
      // PlaybookInfo gains fields (the previous version relied on JSON.stringify).
      const payload = {
        id: playbook.id,
        title: playbook.title,
        type: playbook.type,
        origin: playbook.origin,
        symptom: playbook.symptom,
        scope: playbook.scope,
        rootCause: playbook.rootCause,
        steps: playbook.steps,
        solution: playbook.solution,
        commands: playbook.commands,
        notes: playbook.notes,
        images: playbook.images.map((image) => ({
          file: image.file,
          caption: image.caption,
          // Same-origin path: rendering it in the reply works without extra auth.
          url: `/api/knowledge/${playbook.id}/images/${encodeURIComponent(image.file)}`,
        })),
        sourceTitle: playbook.sourceTitle,
        sourceUrl: playbook.sourceUrl,
        confidence: playbook.confidence,
        bodyMd: truncated ? `${body!.slice(0, MAX_BODY_CHARS)}\n\n…（原文过长已截断，以上为前 ${MAX_BODY_CHARS} 字）` : body,
      };
      return { content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }], details: { hit: true, truncated } };
    },
  });

  /**
   * Hands the screenshot itself to the model as an image block so it can answer
   * questions about what the picture shows instead of rephrasing the caption.
   */
  const getKnowledgeImageTool = defineTool({
    name: "get_knowledge_image",
    label: "View Knowledge Image",
    description: IMAGE_DESCRIPTION,
    promptSnippet: "get_knowledge_image(playbookId, file): look at a screenshot from the entry",
    parameters: Type.Object({
      playbookId: Type.String({ description: "Entry id from search_playbooks / get_playbook", maxLength: 100 }),
      file: Type.String({ description: "File name from get_playbook images, e.g. 01-3.png", maxLength: 120 }),
    }),
    async execute(_toolCallId, params) {
      const image = deps.loadImage(params.playbookId, params.file);
      if (!image) {
        return {
          content: [{ type: "text" as const, text: `图片 ${params.file} 不存在，或不属于该知识条目。` }],
          details: { hit: false },
        };
      }
      return {
        content: [
          {
            type: "text" as const,
            text: image.caption ? `图片 ${params.file}：${image.caption}` : `图片 ${params.file}`,
          },
          { type: "image" as const, data: image.data, mimeType: image.mimeType },
        ],
        details: { hit: true },
      };
    },
  });

  return [searchPlaybooksTool, getPlaybookTool, getKnowledgeImageTool];
}
