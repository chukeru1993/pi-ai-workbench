import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";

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
