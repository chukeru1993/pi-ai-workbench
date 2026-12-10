#!/usr/bin/env node
/**
 * Import converted knowledge Markdown into the workbench knowledge base.
 *
 * Input: `knowledge-import/pending/<source>/<entry>.md` (+ `img/`), produced per
 * docs/知识库导入格式规范.md. Output: `playbooks` rows with `origin='dingtalk'`
 * and image files under `data/knowledge/<playbookId>/`.
 *
 * Insert-only: 同 id 条目已存在时跳过（绝不覆盖）。导入后的修订走后台编辑器
 * （GET/PUT /api/playbooks/:id/source），数据库是唯一真相源。
 *
 * Deterministic: no model calls.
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

import {
  buildKnowledgeBody,
  parseImageCaptions,
  parseKnowledgeEntry,
  parseKnowledgeFrontmatter,
  parseNumberedSteps,
  sectionText as sharedSectionText,
  splitKnowledgeSections,
  unescapeKnowledgeMd,
  validateKnowledge,
} from "../packages/shared/dist/index.js";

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
        const text = readFileSync(mdFile, "utf8");
        const parsed = parseKnowledgeEntry(text);
        // 文件存在性检查：把 md 同级 img/ 目录下已有的文件名注入校验
        const imgDir = join(mdDir, "img");
        const existingFiles = existsSync(imgDir)
          ? readdirSync(imgDir).filter((name) => !name.startsWith("."))
          : [];
        const check = validateKnowledge(
          { meta: parsed.meta, body: parsed.entry.bodyMd, sections: parsed.sections, captions: parsed.captions },
          existingFiles,
        );
        if (check.errors.length) {
          failures += 1;
          rows.push({ file: rel, status: "拒绝", detail: check.errors.join("; ") });
          continue;
        }

        const id = `kb-${createHash("sha1").update(`${args.workspace}:${rel}`).digest("hex").slice(0, 12)}`;
        const entry = parsed.entry;

        if (!args.dryRun) {
          const targetDir = join(knowledgeRoot, id);
          mkdirSync(targetDir, { recursive: true });
          for (const image of entry.images) {
            copyFileSync(join(imgDir, image.file), join(targetDir, image.file));
          }
        }

        const payload = {
          id,
          workspaceId: args.workspace,
          title: entry.title,
          type: entry.type,
          symptom: entry.symptom,
          scope: entry.scope,
          rootCause: entry.rootCause,
          steps: entry.steps,
          solution: entry.solution,
          commands: entry.commands,
          notes: entry.notes,
          product: entry.product,
          category: entry.category,
          tags: entry.tags,
          errorCodes: entry.errorCodes,
          bodyMd: entry.bodyMd,
          images: entry.images,
          sourceUrl: entry.sourceUrl,
          sourceTitle: entry.sourceTitle,
          confidence: entry.confidence,
          sectionPath: entry.sectionPath,
          prerequisite: entry.prerequisite,
          createdBy: admin?.id ?? null,
        };

        const exists = Boolean(repo.getPlaybook(args.workspace, id));
        const result = args.dryRun
          ? { created: !exists, skipped: exists }
          : repo.insertImportedPlaybook(payload);
        rows.push({
          file: rel,
          status: args.dryRun
            ? (exists ? "已存在(跳过)" : "通过(未写入)")
            : (result.skipped ? "已存在(跳过)" : "新建"),
          detail: `${id} · ${entry.type} · 图 ${entry.images.length} · 步骤 ${entry.steps.length}${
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
