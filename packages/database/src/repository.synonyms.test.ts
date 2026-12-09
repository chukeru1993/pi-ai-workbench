import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase } from "./index.ts";
import { Repository } from "./repository.ts";

/** 同义词组：全局词级映射，检索时组内任一词命中查询即扩展整组（患者↔病人 等）。 */
describe("Repository synonym groups & search expansion", () => {
  let dir: string;
  let repo: Repository;

  const seedEntry = (id: string, symptom: string): void => {
    repo.createPlaybook({
      id,
      workspaceId: "team",
      title: `测试条目 ${id}`,
      symptom,
      steps: [],
      solution: "处理完成",
      evidence: { problemText: "无", uploads: [], keyMessages: [] },
    });
    repo.publishPlaybook({
      workspaceId: "team",
      id,
      product: "测试产品",
      category: "测试分类",
      mode: "new",
    });
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "workbench-synonym-test-"));
    repo = new Repository(createDatabase({ file: join(dir, "test.db") }));
    repo.createWorkspace("team", "Team");
    repo.ensureDefaultProfile("team");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("expands a synonym group bidirectionally during search", () => {
    seedEntry("entry-bingren", "病人 信息调用失败");
    seedEntry("entry-jiuzhen", "接诊 列表超时");

    // No synonyms yet: wording mismatch means nothing is found.
    const before = repo.searchKnowledgePaged("team", "患者", { limit: 5 });
    expect(before.hits.some((hit) => hit.id === "entry-bingren")).toBe(false);

    const group = repo.createSynonym({ id: "syn-1", workspaceId: "team", terms: ["患者", "病人"] });
    expect(group.terms).toEqual(["患者", "病人"]);
    repo.createSynonym({ id: "syn-2", workspaceId: "team", terms: ["就诊", "接诊"] });

    const listed = repo.listSynonyms("team");
    expect(listed).toHaveLength(2);

    // 患者 now expands to 病人 → the entry written with 病人 is matched.
    const after = repo.searchKnowledgePaged("team", "患者", { limit: 5 });
    expect(after.hits.some((hit) => hit.id === "entry-bingren")).toBe(true);

    // And the reverse direction: query with 接诊 matches the entry written 就诊.
    const reverse = repo.searchKnowledgePaged("team", "就诊 列表", { limit: 5 });
    expect(reverse.hits.some((hit) => hit.id === "entry-jiuzhen")).toBe(true);
  });

  it("validates that a group needs at least two distinct terms", () => {
    const workspaceId = "team";
    expect(() => repo.createSynonym({ id: "s1", workspaceId, terms: ["只有一个词"] })).toThrow();
    expect(() => repo.createSynonym({ id: "s2", workspaceId, terms: [] })).toThrow();
    expect(repo.listSynonyms(workspaceId)).toHaveLength(0);
  });

  it("updates and deletes groups", () => {
    repo.createSynonym({ id: "syn-1", workspaceId: "team", terms: ["患者", "病人"] });

    const updated = repo.updateSynonym("team", "syn-1", ["患者", "病人", "病员"]);
    expect(updated.terms).toEqual(["患者", "病人", "病员"]);

    expect(repo.deleteSynonym("team", "syn-1")).toBe(true);
    expect(repo.deleteSynonym("team", "syn-1")).toBe(false);
    expect(repo.listSynonyms("team")).toHaveLength(0);
  });
});
