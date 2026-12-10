import { existsSync, mkdirSync, copyFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, resolve } from "node:path";

/** Content type for the image formats the importer produces. */
export function imageMimeType(file: string): string {
  const lower = file.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  return "application/octet-stream";
}

/**
 * Copy one attachment from `data/uploads/...` into the entry's own directory,
 * renaming it to `<条目序号>-<序号>.<ext>` (the same convention the DingTalk importer
 * uses). After this the entry owns its files: deleting the session or the upload no
 * longer breaks the knowledge base.
 */
export function storeKnowledgeFile(input: {
  knowledgeRoot: string;
  playbookId: string;
  sourcePath: string;
  index: number;
  originalName: string;
}): { file: string; sizeBytes: number } | null {
  if (!existsSync(input.sourcePath)) return null;
  const dir = resolve(input.knowledgeRoot, input.playbookId);
  mkdirSync(dir, { recursive: true });
  const ext = extname(input.originalName).toLowerCase() || extname(input.sourcePath).toLowerCase() || ".bin";
  const file = `01-${input.index}${ext}`;
  const target = resolve(dir, file);
  copyFileSync(input.sourcePath, target);
  return { file, sizeBytes: statSync(target).size };
}

/**
 * Resolve `<knowledgeRoot>/<playbookId>/<file>` for a file that the entry actually
 * declared. The caller must pass the recorded inventory so a crafted `file` cannot
 * escape the entry directory (`basename` is a second belt-and-braces guard).
 */
export function readKnowledgeImage(
  knowledgeRoot: string,
  playbookId: string,
  file: string,
  allowed: Array<{ file: string }>,
): Buffer | null {
  const name = basename(file);
  if (!allowed.some((image) => image.file === name)) return null;
  const absolute = resolve(knowledgeRoot, playbookId, name);
  if (!existsSync(absolute)) return null;
  return readFileSync(absolute);
}

/** 编辑器补图：写入 base64 图片到条目目录，返回落盘文件名。 */
export function writeKnowledgeImage(input: {
  knowledgeRoot: string;
  playbookId: string;
  fileName: string;
  bytes: Buffer;
}): { file: string; sizeBytes: number } {
  const rawExt = extname(input.fileName).toLowerCase();
  const ext = [".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(rawExt) ? rawExt : ".png";
  const dir = resolve(input.knowledgeRoot, input.playbookId);
  mkdirSync(dir, { recursive: true });
  const base = basename(input.fileName, rawExt).replace(/[^\w\u4e00-\u9fa5-]+/g, "-").slice(0, 40) || "image";
  let file = `${base}${ext}`;
  let index = 1;
  while (existsSync(resolve(dir, file))) {
    file = `${base}-${index}${ext}`;
    index += 1;
  }
  const target = resolve(dir, file);
  writeFileSync(target, input.bytes);
  return { file, sizeBytes: statSync(target).size };
}
