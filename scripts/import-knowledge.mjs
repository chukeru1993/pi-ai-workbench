#!/usr/bin/env node
/**
 * Import converted knowledge Markdown into the workbench knowledge base.
 *
 * Input: `knowledge-import/pending/<source>/<entry>.md` (+ `img/`), produced per
 * docs/知识库导入格式规范.md. Output: `playbooks` rows with `origin='dingtalk'`
 * and image files under `data/knowledge/<playbookId>/`.
 *
 * Deterministic and resumable: no model calls. Re-running replaces content for the
 * same source file while preserving reviewer state and usage counters.
 *
 * Usage:
 *   node scripts/import-knowledge.mjs [--dir <dir>] [--workspace team] [--dry-run]
 */

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, "..");
const dataRoot = resolve(projectRoot, process.env.WORKBENCH_DATA_ROOT ?? "data");

const { createDatabase, Repository } = await import(resolve(projectRoot, "packages/database/dist/index.js"));

const REQUIRED_META = ["title", "type", "product", "category", "source_title", "confidence"];
const TYPES = new Set(["troubleshooting", "config", "sop", "manual"]);
const CONFIDENCE = new Set(["high", "medium", "low"]);
/** Sections the importer understands; anything else is kept in the body only. */
const SECTIONS = new Set([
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

function parseArgs(argv) {
  const args = { dir: "knowledge-import/pending", workspace: "team", dryRun: false, verbose: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--dir") args.dir = argv[++i];
    else if (token === "--workspace") args.workspace = argv[++i];
    else if (token === "--dry-run") args.dryRun = true;
    else if (token === "--verbose") args.verbose = true;
    else if (token === "--help" || token === "-h") {
      console.log("usage: node scripts/import-knowledge.mjs [--dir <dir>] [--workspace <id>] [--dry-run] [--verbose]");
      process.exit(0);
    } else throw new Error(`unknown argument: ${token}`);
  }
  return args;
}

/** Split YAML-ish frontmatter. Supports plain scalars and JSON arrays. */
function parseFrontmatter(text) {
  if (!text.startsWith("---\n")) throw new Error("missing frontmatter");
  const end = text.indexOf("\n---", 3);
  if (end < 0) throw new Error("unterminated frontmatter");
  const raw = text.slice(4, end);
  const body = text.slice(end + 4).replace(/^\n/, "");
  const meta = {};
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
 * trailing backslash of Windows paths that sit inside inline code (`...\CefWeb\`).
 */
function unescapeMarkdown(text) {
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
function splitSections(body) {
  const out = [];
  const lines = body.split("\n");
  let current = { name: "", lines: [] };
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

/** Parse capsule captions from `## 图片说明`: `- `img/01-1.png`：desc`. */
function parseImageCaptions(text) {
  const map = new Map();
  for (const line of text.split("\n")) {
    const match = /^\s*[-*]\s*`(img\/[^`]+)`\s*[：:]\s*(.*)$/.exec(line);
    if (match) map.set(match[1], match[2].trim());
  }
  return map;
}

/** Ordered list items, with image markers stripped and continuation lines merged. */
function parseSteps(text) {
  const chunks = [];
  let buffer = null;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/!\[[^\]]*\]\([^)]*\)/g, "").trimEnd();
    const item = /^\s*\d+[.、)]\s+(.*)$/.exec(line);
    const nested = /^#{3,}\s/.test(line); // sub-heading resets the current step
    if (item) {
      if (buffer) chunks.push(buffer);
      buffer = [item[1].trim()];
    } else if (nested) {
      if (buffer) chunks.push(buffer);
      buffer = null;
    } else if (buffer !== null) {
      const cleaned = line.replace(/^\s*[-*]\s+/, "").trim();
      if (cleaned) buffer.push(cleaned);
    }
  }
  if (buffer) chunks.push(buffer);
  return chunks.map((parts) => parts.join(" ").replace(/\s+/g, " ").trim()).filter(Boolean);
}

function section(name, sections) {
  return sections.find((item) => item.name === name)?.lines.join("\n").trim() ?? "";
}

function validate({ file, meta, sections, captionMap, mdDir }) {
  const errors = [];
  const warnings = [];
  for (const key of REQUIRED_META) {
    if (!meta[key]) errors.push(`frontmatter 缺少 ${key}`);
  }
  if (meta.type && !TYPES.has(meta.type)) errors.push(`type 非法: ${meta.type}`);
  if (meta.confidence && !CONFIDENCE.has(meta.confidence)) errors.push(`confidence 非法: ${meta.confidence}`);
  for (const key of ["error_codes", "tags"]) {
    if (meta[key] !== undefined && (!Array.isArray(meta[key]) || meta[key].some((item) => typeof item !== "string"))) {
      errors.push(`${key} 必须是字符串数组`);
    }
  }

  const bodyImages = [...file.body.matchAll(/!\[[^\]]*\]\((img\/[^)]+)\)/g)].map((m) => m[1]);
  const descImages = [...captionMap.keys()];

  for (const image of new Set([...bodyImages, ...descImages])) {
    if (!existsSync(join(mdDir, image))) errors.push(`图片文件不存在: ${image}`);
  }
  const noCaption = bodyImages.filter((image) => !captionMap.has(image));
  if (noCaption.length) errors.push(`正文图片缺少图片说明: ${[...new Set(noCaption)].join(", ")}`);
  const noPosition = descImages.filter((image) => !bodyImages.includes(image));
  if (noPosition.length) errors.push(`图片说明有条目但正文无位置: ${[...new Set(noPosition)].join(", ")}`);

  for (const item of sections) {
    if (item.name && !SECTIONS.has(item.name)) warnings.push(`未识别段落「${item.name}」已并入正文`);
  }
  const requiredByType = {
    troubleshooting: ["现象", "根因", "排查步骤", "解决方案"],
    config: ["适用范围", "操作步骤"],
    sop: ["适用范围", "操作步骤"],
    manual: [],
  };
  for (const name of requiredByType[meta.type] ?? []) {
    if (!sections.some((item) => item.name === name)) warnings.push(`${meta.type} 类型缺少段落「${name}」`);
  }
  return { errors, warnings, bodyImages };
}

/** Replace image alt text with the caption so the text is searchable and shown. */
function buildBody(sections, captionMap) {
  const kept = sections.filter((item) => item.name !== "图片说明");
  const text = kept
    .map((item) => {
      const content = item.lines
        .join("\n")
        .replace(/!\[[^\]]*\]\((img\/[^)]+)\)/g, (_match, file) => {
          const caption = (captionMap.get(file) ?? "").replace(/[\[\]]/g, "");
          return `![${caption || basename(file)}](${file})`;
        })
        .trim();
      return item.name ? `## ${item.name}\n\n${content}` : content;
    })
    .filter(Boolean)
    .join("\n\n");
  return `${text}\n`;
}

function findMarkdown(root) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      if (name.startsWith(".")) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith(".md")) out.push(full);
    }
  };
  walk(root);
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const importRoot = resolve(projectRoot, args.dir);
  if (!existsSync(importRoot)) throw new Error(`目录不存在: ${importRoot}`);

  const database = createDatabase({ file: join(dataRoot, "workbench.db") });
  const repo = new Repository(database);
  const admin = database.sqlite.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY created_at LIMIT 1").get();
  const knowledgeRoot = join(dataRoot, "knowledge");

  const files = findMarkdown(importRoot);
  const rows = [];
  let failures = 0;

  try {
    for (const mdFile of files) {
      const rel = relative(importRoot, mdFile);
      const mdDir = dirname(mdFile);
      try {
        const text = unescapeMarkdown(readFileSync(mdFile, "utf8"));
        const { meta, body } = parseFrontmatter(text);
        const sections = splitSections(body);
        const captionMap = parseImageCaptions(section("图片说明", sections));
        const check = validate({ file: { body }, meta, sections, captionMap, mdDir });
        if (check.errors.length) {
          failures += 1;
          rows.push({ file: rel, status: "拒绝", detail: check.errors.join("; ") });
          continue;
        }

        const id = `kb-${createHash("sha1").update(`${args.workspace}:${rel}`).digest("hex").slice(0, 12)}`;
        const images = [...new Set([...captionMap.keys()])].map((image) => ({
          file: basename(image),
          caption: captionMap.get(image) ?? null,
        }));
        const bodyMd = buildBody(sections, captionMap);

        if (!args.dryRun) {
          const targetDir = join(knowledgeRoot, id);
          mkdirSync(targetDir, { recursive: true });
          for (const image of images) {
            copyFileSync(join(mdDir, "img", image.file), join(targetDir, image.file));
          }
        }

        const payload = {
          id,
          workspaceId: args.workspace,
          title: meta.title,
          type: meta.type,
          symptom: section("现象", sections) || null,
          scope: section("适用范围", sections) || null,
          rootCause: section("根因", sections) || null,
          steps: parseSteps(section("排查步骤", sections) || section("操作步骤", sections)),
          solution: section("解决方案", sections) || null,
          commands: section("相关 SQL / 命令", sections) || null,
          notes: section("注意事项", sections) || null,
          product: meta.product,
          category: meta.category,
          tags: Array.isArray(meta.tags) ? meta.tags : [],
          errorCodes: Array.isArray(meta.error_codes) ? meta.error_codes : [],
          bodyMd,
          images,
          sourceUrl: meta.source_url || null,
          sourceTitle: meta.source_title,
          confidence: meta.confidence,
          sectionPath: meta.section_path || null,
          prerequisite: meta.prerequisite || null,
          createdBy: admin?.id ?? null,
        };

        const result = args.dryRun
          ? { created: true }
          : repo.upsertImportedPlaybook(payload);
        rows.push({
          file: rel,
          status: args.dryRun ? "通过(未写入)" : result.created ? "新建" : "更新",
          detail: `${id} · ${meta.type} · 图 ${images.length} · 步骤 ${payload.steps.length}${
            check.warnings.length ? ` · 警告 ${check.warnings.length}` : ""
          }`,
        });
        if (args.verbose) {
          for (const warning of check.warnings) console.warn(`  ! ${rel}: ${warning}`);
        }
      } catch (error) {
        failures += 1;
        rows.push({ file: rel, status: "失败", detail: error instanceof Error ? error.message : String(error) });
      }
    }
  } finally {
    database.close();
  }

  const width = Math.max(4, ...rows.map((row) => row.file.length));
  console.log(`\n${args.dryRun ? "[dry-run] " : ""}导入 ${files.length} 个文件 → workspace=${args.workspace}\n`);
  for (const row of rows) {
    console.log(`  ${row.status.padEnd(10)} ${row.file.padEnd(width)}  ${row.detail}`);
  }
  console.log(`\n成功 ${rows.length - failures} / 失败或拒绝 ${failures}\n`);
  if (failures > 0) process.exitCode = 1;
}

await main();
