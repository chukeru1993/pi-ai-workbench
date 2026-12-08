import type { PlaybookOrigin, PlaybookType } from "@workbench/shared";

/** Shared display labels so list/editor/detail never drift apart. */
export const TYPE_LABEL: Record<PlaybookType, string> = {
  troubleshooting: "故障排查",
  config: "配置说明",
  sop: "操作手册",
  manual: "手册",
};

/** Short form for dense list rows. */
export const TYPE_LABEL_SHORT: Record<PlaybookType, string> = {
  troubleshooting: "排查",
  config: "配置",
  sop: "手册",
  manual: "手册",
};

export const ORIGIN_LABEL: Record<PlaybookOrigin, string> = {
  session: "会话沉淀",
  dingtalk: "历史导入",
};

export const TYPE_OPTIONS = (Object.keys(TYPE_LABEL) as PlaybookType[]).map((value) => ({
  value,
  label: TYPE_LABEL[value],
}));
