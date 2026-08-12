import type { Template } from "./types";

/**
 * Four intentionally different visual systems. These are data-only, making
 * them safe to publish in a GitHub template catalogue or persist as JSON.
 */
export const BUILT_IN_TEMPLATES: readonly Template[] = [
  {
    id: "aurora-flow",
    name: "极光流光",
    description: "明亮渐层感与大标题，适合产品发布、创意提案和品牌故事。",
    category: "创意",
    style: "aurora",
    colors: { background: "F7F8FF", text: "15182B", primary: "5B5CF0", accent: "FF8A65" },
    palette: {
      primary: "5B5CF0",
      secondary: "23C9B8",
      accent: "FF8A65",
      background: "F7F8FF",
      surface: "FFFFFF",
      text: "15182B",
      muted: "6C728B",
      positive: "0E9F6E",
      negative: "D14343",
    },
    typography: {
      headingFont: "Aptos Display",
      bodyFont: "Aptos",
    },
    source: { kind: "built-in" },
    author: "SlideCraft",
    tags: ["产品", "品牌", "明亮"],
    preview: { background: "F7F8FF", foreground: "15182B", accent: "5B5CF0" },
  },
  {
    id: "midnight-stage",
    name: "午夜舞台",
    description: "电影感深色背景与电光蓝强调，适合路演、科技与高层汇报。",
    category: "商务",
    style: "midnight",
    colors: { background: "080B16", text: "F8FAFC", primary: "60A5FA", accent: "22D3EE" },
    palette: {
      primary: "60A5FA",
      secondary: "A78BFA",
      accent: "22D3EE",
      background: "080B16",
      surface: "13192B",
      text: "F8FAFC",
      muted: "9AA7BE",
      positive: "34D399",
      negative: "FB7185",
    },
    typography: {
      headingFont: "Aptos Display",
      bodyFont: "Aptos",
    },
    source: { kind: "built-in" },
    author: "SlideCraft",
    tags: ["科技", "路演", "深色"],
    preview: { background: "080B16", foreground: "F8FAFC", accent: "60A5FA" },
  },
  {
    id: "folio-editorial",
    name: "杂志编排",
    description: "暖白纸张、衬线标题与大胆留白，适合研究、文化与观点表达。",
    category: "编辑",
    style: "editorial",
    colors: { background: "F5F0E7", text: "27231F", primary: "A63D2F", accent: "D5A021" },
    palette: {
      primary: "A63D2F",
      secondary: "263238",
      accent: "D5A021",
      background: "F5F0E7",
      surface: "FFFDF8",
      text: "27231F",
      muted: "756E66",
      positive: "4F7C64",
      negative: "A63D2F",
    },
    typography: {
      headingFont: "Georgia",
      bodyFont: "Aptos",
    },
    source: { kind: "built-in" },
    author: "SlideCraft",
    tags: ["研究", "文化", "留白"],
    preview: { background: "F5F0E7", foreground: "27231F", accent: "A63D2F" },
  },
  {
    id: "signal-blueprint",
    name: "信号蓝图",
    description: "网格秩序、等宽标注与高对比黄，适合技术方案和数据复盘。",
    category: "技术",
    style: "blueprint",
    colors: { background: "EAF3F5", text: "102A34", primary: "0B4F6C", accent: "F5C542" },
    palette: {
      primary: "0B4F6C",
      secondary: "167D9A",
      accent: "F5C542",
      background: "EAF3F5",
      surface: "F8FCFD",
      text: "102A34",
      muted: "56717B",
      positive: "138A72",
      negative: "C94C4C",
    },
    typography: {
      headingFont: "Aptos Display",
      bodyFont: "Aptos",
      monoFont: "Courier New",
    },
    source: { kind: "built-in" },
    author: "SlideCraft",
    tags: ["技术", "数据", "网格"],
    preview: { background: "EAF3F5", foreground: "102A34", accent: "F5C542" },
  },
] satisfies readonly Template[];

/** Backward-friendly spelling used by some UI components. */
export const BUILTIN_TEMPLATES: readonly Template[] = BUILT_IN_TEMPLATES;
export const builtInTemplates: readonly Template[] = BUILT_IN_TEMPLATES;

export const DEFAULT_TEMPLATE: Template = BUILT_IN_TEMPLATES[0];

export function getTemplate(templateId: string): Template | undefined {
  return BUILT_IN_TEMPLATES.find((template) => template.id === templateId);
}

export function isBuiltInTemplate(template: Template): boolean {
  return template.source.kind === "built-in";
}
