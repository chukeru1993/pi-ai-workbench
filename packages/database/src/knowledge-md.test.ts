import { describe, expect, it } from "vitest";
import {
  parseKnowledgeEntry,
  renderKnowledgeMd,
  validateKnowledge,
  type RenderablePlaybook,
} from "@workbench/shared";

/** 真实导入条目形态：front-matter + 段落（含就地图片与说明）+ 图片说明。 */
const sample: RenderablePlaybook = {
  title: "分诊叫号屏启用多医生多候诊病人模式（80090010）",
  type: "config",
  product: "门诊分诊叫号子系统",
  category: "功能配置",
  tags: ["80090010", "800900100020", "1440*900"],
  errorCodes: [],
  sourceUrl: "",
  sourceTitle: "分诊叫号屏幕实现多个医生多个候诊病人模式",
  confidence: "high",
  bodyMd: [
    "## 适用范围",
    "",
    "门诊分诊叫号子系统。叫号屏分辨率必须为 1440×900。",
    "",
    "## 操作步骤",
    "",
    "1. 配置 80090010 为启用",
    "",
    "   ![屏上每列显示一个医生；红底为正在叫号的病人](img/03-1.png)",
    "",
    "2. 按医院需求调整子配置",
    "",
    "## 注意事项",
    "",
    "- 显示人数设得多字体小",
    "",
  ].join("\n"),
  images: [{ file: "03-1.png", caption: "屏上每列显示一个医生；红底为正在叫号的病人" }],
};

describe("knowledge markdown round-trip", () => {
  it("renders MD that parses back to the same fields", () => {
    const md = renderKnowledgeMd(sample);
    expect(md.startsWith("---\n")).toBe(true);
    expect(md).toContain("## 图片说明");
    expect(md).toContain("img/03-1.png");

    const { entry, validation } = parseKnowledgeEntry(md);
    expect(validation.errors).toEqual([]);
    expect(entry.title).toBe(sample.title);
    expect(entry.type).toBe(sample.type);
    expect(entry.product).toBe(sample.product);
    expect(entry.category).toBe(sample.category);
    expect(entry.tags).toEqual(sample.tags);
    expect(entry.sourceTitle).toBe(sample.sourceTitle);
    expect(entry.confidence).toBe(sample.confidence);
    expect(entry.steps).toEqual(["配置 80090010 为启用", "按医院需求调整子配置"]);
    expect(entry.scope).toContain("1440×900");
    expect(entry.notes).toContain("字体小");
    // bodyMd 归一化后应与原条目一致（图片来源列为 alt）
    expect(entry.bodyMd.trim()).toBe(sample.bodyMd.trim());
    expect(entry.images).toEqual([{ file: "03-1.png", caption: "屏上每列显示一个医生；红底为正在叫号的病人" }]);
  });

  it("flags missing captions, missing image files and bad types", () => {
    const broken = renderKnowledgeMd(sample).replace("## 图片说明\n\n- `img/03-1.png`：屏上每列显示一个医生；红底为正在叫号的病人\n", "");
    const parsed = parseKnowledgeEntry(broken);
    expect(parsed.validation.errors.join()).toContain("正文图片缺少图片说明");

    const parsedSample = parseKnowledgeEntry(renderKnowledgeMd(sample));
    expect(parsedSample.validation.errors).toEqual([]);
    // 传入已有文件集合后，引用不存在的图 → 报错
    const checked = validateKnowledge(
      { meta: parsedSample.meta, body: renderKnowledgeMd(sample), sections: parsedSample.sections, captions: parsedSample.captions },
      ["other.png"],
    );
    expect(checked.errors.join()).toContain("图片不存在");

    const badType = renderKnowledgeMd({ ...sample, type: "unknown" });
    expect(parseKnowledgeEntry(badType).validation.errors.join()).toContain("type 非法");
  });

  it("keeps unknown sections inside the body without failing", () => {
    const md = renderKnowledgeMd(sample).replace("## 注意事项", "## 自定义段落");
    const { entry, validation } = parseKnowledgeEntry(md);
    expect(validation.warnings.join()).toContain("未识别段落");
    expect(entry.bodyMd).toContain("## 自定义段落");
  });
});
