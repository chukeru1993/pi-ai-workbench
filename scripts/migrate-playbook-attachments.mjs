#!/usr/bin/env node
/**
 * Backfill: copy evidence attachments of already-distilled knowledge entries into
 * `data/knowledge/<playbookId>/` with normalized names, and record them in
 * `evidence.uploads[].file` + `images_json`.
 *
 * Idempotent: entries whose uploads already carry `file` are skipped. Original upload
 * files are kept — the chat transcript still renders them via the upload route; they
 * are removed when the session is hard-deleted (see session-cleanup.ts).
 *
 * Usage: node scripts/migrate-playbook-attachments.mjs [--dry-run]
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { createDatabase } from "../packages/database/dist/index.js";

const root = resolve(import.meta.dirname, "..");
const dryRun = process.argv.includes("--dry-run");
const dataRoot = resolve(root, process.env.WORKBENCH_DATA_ROOT ?? "data");
const dbFile = resolve(root, process.env.WORKBENCH_DB_FILE ?? join(dataRoot, "workbench.db"));
const knowledgeRoot = resolve(dataRoot, "knowledge");

const db = createDatabase({ file: dbFile });
const rows = db.sqlite
  .prepare("SELECT id, title, evidence_json, images_json FROM playbooks WHERE evidence_json IS NOT NULL")
  .all();

let entries = 0;
let files = 0;
let skipped = 0;
let missing = 0;

for (const row of rows) {
  const evidence = JSON.parse(row.evidence_json);
  if (!Array.isArray(evidence.uploads) || evidence.uploads.length === 0) continue;
  if (evidence.uploads.every((upload) => upload.file)) {
    skipped += 1;
    continue;
  }

  const images = [];
  const nextUploads = evidence.uploads.map((upload, index) => {
    if (upload.file) {
      if (upload.kind === "image") images.push({ file: upload.file, caption: null });
      return upload;
    }
    const record = db.sqlite.prepare("SELECT stored_path FROM uploads WHERE id = ?").get(upload.id);
    if (!record) {
      console.log(`  ! ${row.id} 附件 ${upload.id} 不在 uploads 表中，跳过`);
      missing += 1;
      return upload;
    }
    const source = record.stored_path.startsWith("/") ? record.stored_path : resolve(dataRoot, record.stored_path);
    if (!existsSync(source)) {
      console.log(`  ! ${row.id} 附件文件不存在：${source}，跳过`);
      missing += 1;
      return upload;
    }
    const dir = join(knowledgeRoot, row.id);
    const ext = (extname(upload.filename) || extname(source) || ".bin").toLowerCase();
    const file = `01-${index + 1}${ext}`;
    if (!dryRun) {
      mkdirSync(dir, { recursive: true });
      copyFileSync(source, join(dir, file));
    }
    const size = statSync(source).size;
    console.log(`  + ${row.id}  ${upload.filename} -> ${file} (${Math.round(size / 1024)} KB)`);
    files += 1;
    if (upload.kind === "image") images.push({ file, caption: null });
    return { ...upload, file };
  });

  if (dryRun) continue;
  evidence.uploads = nextUploads;
  db.sqlite
    .prepare("UPDATE playbooks SET evidence_json = ?, images_json = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify(evidence), JSON.stringify(images), new Date().toISOString(), row.id);
  entries += 1;
}

const label = dryRun ? "[dry-run] " : "";
console.log(`\n${label}处理 ${entries} 个条目，复制 ${files} 个文件，已迁移跳过 ${skipped} 个，缺失 ${missing} 个`);
if (!dryRun && files > 0) {
  console.log("提示：images 列不参与 FTS，无需重建索引；前端证据图已改为优先读知识库目录。");
}
db.close();
