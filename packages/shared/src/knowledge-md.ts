/**
 * 知识条目 Markdown 的双向转换：标准 MD ⇄ playbook 字段。
 *
 * 导入器（scripts/import-knowledge.mjs）与后台编辑器（PUT /playbooks/:id/source）
 * 共用这一套解析/校验，保证「导入能过的格式，编辑保存也一定能过」。
 *
 * 纯函数：不触碰文件系统。图片文件存在性由调用方以「已有图片文件名集合」注入。
 */

export const KNOWLEDGE_TYPES = ["troubleshooting", "config", "sop", "manual"] as const;
export const KNOWLEDGE_CONFIDENCE = ["high", "medium", "low"] as const;
export const REQUIRED_META = ["title", "type", "product", "category", "source_title", "confidence"] as const;

/** 导入器认识的段落名；其余段落名会并入正文（警告）。 */
export const KNOWLEDGE_SECTIONS = new Set([
  "现象",
  "适用范围",
  "根因",
  "排查步骤",
  "解决方案",
  "操作步骤",
  "相关 SQL / 命令",
  "注意事项",
  "图片说明",
  "原文补充",
]);

/** 按 type 区分的必填段落（缺了只警告，允许人工补）。 */
export const REQUIRED_SECTIONS: Record<string, string[]> = {
  troubleshooting: ["现象", "根因", "排查步骤", "解决方案"],
  config: ["适用范围", "操作步骤"],
  sop: ["适用范围", "操作步骤"],
  manual: [],
};

/** 段落 → 结构化字段的映射。排查步骤与操作步骤共用 steps。 */
export const SECTION_FIELDS = {
  现象: "symptom",
  适用范围: "scope",
  根因: "rootCause",
  解决方案: "solution",
  "相关 SQL / 命令": "commands",
  注意事项: "notes",
} as const;

export interface KnowledgeSection {
  name: string;
  lines: string[];
}

export interface KnowledgeMeta {
  title: string;
  type: string;
  product: string;
  category: string;
  error_codes: string[];
  tags: string[];
  source_url?: string;
  source_title: string;
  confidence: string;
  parent_id?: string;
  section_path?: string;
  prerequisite?: string;
  [key: string]: unknown;
}

/** Split YAML-ish frontmatter. Supports plain scalars and JSON arrays. */
export function parseKnowledgeFrontmatter(text: string): { meta: Record<string, unknown>; body: string } {
  const normalized = text.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) throw new Error("缺少 frontmatter（文件必须以 --- 开头）");
  const end = normalized.indexOf("\n---", 3);
  if (end < 0) throw new Error("frontmatter 未闭合（缺少结束的 ---）");
  const raw = normalized.slice(4, end);
  const body = normalized.slice(end + 4).replace(/^\n/, "");
  const meta: Record<string, unknown> = {};
  for (const line of raw.split("\n")) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (value.startsWith("[")) {
      try {
        meta[key] = JSON.parse(value);
      } catch {
        meta[key] = [];
      }
    } else {
      meta[key] = value.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
    }
  }
  return { meta, body };
}

/**
 * DingTalk exports escape `_` and `*` (`proc\_info\_getbymzh`), which makes those
 * tokens unsearchable. Only those two are unescaped: a broader set eats the
 * trailing backslash of Windows paths that sit inside inline code.
 */
export function unescapeKnowledgeMd(text: string): string {
  let inFence = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      return inFence ? line : line.replace(/\\([_*])/g, "$1");
    })
    .join("\n");
}

/** Split body into `## name` sections, preserving order. */
export function splitKnowledgeSections(body: string): KnowledgeSection[] {
  const out: KnowledgeSection[] = [];
  const lines = body.split("\n");
  let current: KnowledgeSection = { name: "", lines: [] };
  for (const line of lines) {
    const match = /^##\s+(.+?)\s*$/.exec(line);
    if (match && !line.startsWith("###")) {
      out.push(current);
      current = { name: match[1].trim(), lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  out.push(current);
  return out.filter((section) => section.name || section.lines.join("").trim());
}

/** Parse captions from `## 图片说明`: ``- `img/01-1.png`：desc``. */
export function parseImageCaptions(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of text.split("\n")) {
    const match = /^\s*[-*]\s*`(img\/[^`]+)`\s*[：:]\s*(.*)$/.exec(line);
    if (match) map.set(match[1], match[2].trim());
  }
  return map;
}

/** Ordered list items, with image markers stripped and continuation lines merged. */
export function parseNumberedSteps(text: string): string[] {
  const chunks: string[] = [];
  let buffer: string[] | null = null;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/!\[[^\]]*\]\([^)]*\)/g, "").trimEnd();
    const item = /^\s*\d+[.、)]\s+(.*)$/.exec(line);
    const nested = /^#{3,}\s/.test(line);
    if (item) {
      if (buffer) chunks.push(buffer.join(" "));
      buffer = [item[1].trim()];
    } else if (nested) {
      if (buffer) chunks.push(buffer.join(" "));
      buffer = null;
    } else if (buffer !== null) {
      const cleaned = line.replace(/^\s*[-*]\s+/, "").trim();
      if (cleaned) buffer.push(cleaned);
    }
  }
  if (buffer) chunks.push(buffer.join(" "));
  return chunks.map((chunk) => chunk.replace(/\s+/g, " ").trim()).filter(Boolean);
}

export function sectionText(sections: KnowledgeSection[], name: string): string {
  return sections.find((item) => item.name === name)?.lines.join("\n").trim() ?? "";
}

/** 正文里 ```![...](img/x.png)``` 引用的图片，按出现顺序去重。 */
export function collectBodyImages(body: string): string[] {
  return [...new Set([...body.matchAll(/!\[[^\]]*\]\((img\/[^)]+)\)/g)].map((match) => match[1]))];
}

export interface KnowledgeValidation {
  errors: string[];
  warnings: string[];
  bodyImages: string[];
}

/**
 * 校验解析结果。
 * @param existingImages 该条目已落盘的图片文件名（不含 img/ 前缀）；省略则跳过文件存在性检查。
 */
export function validateKnowledge(
  input: { meta: Record<string, unknown>; body: string; sections: KnowledgeSection[]; captions: Map<string, string> },
  existingImages?: Iterable<string>,
): KnowledgeValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const meta = input.meta as Partial<KnowledgeMeta>;

  for (const key of REQUIRED_META) {
    if (!meta[key]) errors.push(`frontmatter 缺少 ${key}`);
  }
  if (meta.type && !(KNOWLEDGE_TYPES as readonly string[]).includes(meta.type)) errors.push(`type 非法：${meta.type}`);
  if (meta.confidence && !(KNOWLEDGE_CONFIDENCE as readonly string[]).includes(meta.confidence)) {
    errors.push(`confidence 非法：${meta.confidence}`);
  }
  for (const key of ["error_codes", "tags"] as const) {
    const value = (meta as Record<string, unknown>)[key];
    if (value !== undefined && (!Array.isArray(value) || value.some((item) => typeof item !== "string"))) {
      errors.push(`${key} 必须是字符串数组`);
    }
  }

  const bodyImages = collectBodyImages(input.body);
  const captionImages = [...input.captions.keys()];

  if (existingImages !== undefined) {
    const known = new Set([...existingImages]);
    for (const image of new Set([...bodyImages, ...captionImages])) {
      const file = image.startsWith("img/") ? image.slice(4) : image;
      if (!known.has(file)) errors.push(`图片不存在：${image}（请先上传该图片再引用）`);
    }
  }

  const noCaption = bodyImages.filter((image) => !input.captions.has(image));
  if (noCaption.length) errors.push(`正文图片缺少图片说明：${[...new Set(noCaption)].join(", ")}`);
  const noPosition = captionImages.filter((image) => !bodyImages.includes(image));
  if (noPosition.length) errors.push(`图片说明有条目但正文无位置：${[...new Set(noPosition)].join(", ")}`);

  for (const section of input.sections) {
    if (section.name && !KNOWLEDGE_SECTIONS.has(section.name)) warnings.push(`未识别段落「${section.name}」已并入正文`);
  }
  for (const name of REQUIRED_SECTIONS[String(meta.type)] ?? []) {
    if (!input.sections.some((section) => section.name === name)) warnings.push(`${meta.type} 类型缺少段落「${name}」`);
  }
  return { errors, warnings, bodyImages };
}

/** 把图片 alt 替换为图片说明，让说明文本进 FTS 并可读。 */
export function buildKnowledgeBody(sections: KnowledgeSection[], captions: Map<string, string>): string {
  const kept = sections.filter((section) => section.name !== "图片说明");
  const text = kept
    .map((section) => {
      const content = section.lines
        .join("\n")
        .replace(/!\[[^\]]*\]\((img\/[^)]+)\)/g, (_match, file: string) => {
          const caption = (captions.get(file) ?? "").replace(/[\[\]]/g, "");
          return `![${caption || file.split("/").pop() || file}](${file})`;
        })
        .trim();
      return section.name ? `## ${section.name}\n\n${content}` : content;
    })
    .filter(Boolean)
    .join("\n\n");
  return `${text}\n`;
}

export interface ParsedKnowledgeEntry {
  title: string;
  type: string;
  symptom: string | null;
  scope: string | null;
  rootCause: string | null;
  steps: string[];
  solution: string | null;
  commands: string | null;
  notes: string | null;
  product: string;
  category: string;
  tags: string[];
  errorCodes: string[];
  bodyMd: string;
  images: Array<{ file: string; caption: string | null }>;
  sourceUrl: string | null;
  sourceTitle: string;
  confidence: string;
  sectionPath: string | null;
  prerequisite: string | null;
}

/** 解析整篇 MD → 可直接写库的字段集合（导入与编辑共用）。 */
export function parseKnowledgeEntry(markdown: string): {
  meta: Record<string, unknown>;
  sections: KnowledgeSection[];
  captions: Map<string, string>;
  entry: ParsedKnowledgeEntry;
  validation: KnowledgeValidation;
} {
  const { meta: rawMeta, body } = parseKnowledgeFrontmatter(unescapeKnowledgeMd(markdown));
  const meta = rawMeta as Partial<KnowledgeMeta> & Record<string, unknown>;
  const sections = splitKnowledgeSections(body);
  const captions = parseImageCaptions(sectionText(sections, "图片说明"));
  const entry: ParsedKnowledgeEntry = {
    title: String(meta.title ?? "").trim(),
    type: String(meta.type ?? ""),
    symptom: sectionText(sections, "现象") || null,
    scope: sectionText(sections, "适用范围") || null,
    rootCause: sectionText(sections, "根因") || null,
    steps: parseNumberedSteps(sectionText(sections, "排查步骤") || sectionText(sections, "操作步骤")),
    solution: sectionText(sections, "解决方案") || null,
    commands: sectionText(sections, "相关 SQL / 命令") || null,
    notes: sectionText(sections, "注意事项") || null,
    product: String(meta.product ?? "").trim(),
    category: String(meta.category ?? "").trim(),
    tags: Array.isArray(meta.tags) ? (meta.tags as string[]) : [],
    errorCodes: Array.isArray(meta.error_codes) ? (meta.error_codes as string[]) : [],
    bodyMd: buildKnowledgeBody(sections, captions),
    images: [...captions.keys()].map((image) => ({ file: image.split("/").pop() ?? image, caption: captions.get(image) ?? null })),
    sourceUrl: (meta.source_url as string) || null,
    sourceTitle: String(meta.source_title ?? ""),
    confidence: String(meta.confidence ?? ""),
    sectionPath: (meta.section_path as string) || null,
    prerequisite: (meta.prerequisite as string) || null,
  };
  const validation = validateKnowledge({ meta, body, sections, captions });
  return { meta, sections, captions, entry, validation };
}

function yamlValue(value: string): string {
  if (!value) return '""';
  // 含 YAML 特殊字符时用双引号并转义内部双引号
  if (/[:#\[\]{}"'*&!|>%@`\n]/.test(value) || /^\s|\s$/.test(value)) return `"${value.replace(/"/g, '\\"')}"`;
  return value;
}

function yamlArray(values: string[]): string {
  return `[${values.map((value) => JSON.stringify(value)).join(", ")}]`;
}

export interface RenderablePlaybook {
  title: string;
  type: string;
  product: string | null;
  category: string | null;
  tags: string[];
  errorCodes: string[];
  sourceUrl: string | null;
  sourceTitle: string | null;
  confidence: string | null;
  bodyMd: string | null;
  images: Array<{ file: string; caption: string | null }>;
}

/**
 * 把条目反向序列化成标准 MD（编辑器打开时的初始内容）。
 * 解析回写后应与原条目字段一致——round-trip 由测试保证。
 */
export function renderKnowledgeMd(playbook: RenderablePlaybook): string {
  const lines: string[] = ["---"];
  lines.push(`title: ${yamlValue(playbook.title)}`);
  lines.push(`type: ${playbook.type}`);
  lines.push(`product: ${yamlValue(playbook.product ?? "")}`);
  lines.push(`category: ${yamlValue(playbook.category ?? "")}`);
  lines.push(`error_codes: ${yamlArray(playbook.errorCodes)}`);
  lines.push(`tags: ${yamlArray(playbook.tags)}`);
  lines.push(`source_url: ${yamlValue(playbook.sourceUrl ?? "")}`);
  lines.push(`source_title: ${yamlValue(playbook.sourceTitle ?? playbook.title)}`);
  lines.push(`confidence: ${playbook.confidence ?? "medium"}`);
  lines.push("---", "");

  const body = (playbook.bodyMd ?? "").replace(/\r\n/g, "\n").trimEnd();
  if (body) lines.push(body, "");

  if (playbook.images.length) {
    lines.push("## 图片说明", "");
    for (const image of playbook.images) {
      lines.push(`- \`img/${image.file}\`：${image.caption ?? image.file}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
