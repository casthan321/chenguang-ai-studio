import type { StudioAiScope } from "./ai-director";
import type {
  StudioAsset,
  StudioBlock,
  StudioElement,
  StudioLayoutRegion,
  StudioQaIssue,
  StudioSection,
  StudioSlide,
} from "./studio-types";

const SLIDE_TYPE_LABELS: Record<StudioSlide["type"], string> = {
  cover: "封面页",
  section: "章节页",
  content: "内容页",
  data: "数据页",
  quote: "引语页",
  closing: "结束页",
  custom: "自定义页",
};

const SECTION_ROLE_LABELS: Record<StudioSection["role"], string> = {
  hero: "主视觉",
  content: "正文内容",
  evidence: "证据与数据",
  transition: "章节过渡",
  closing: "收束行动",
  custom: "自定义",
};

const BLOCK_KIND_LABELS: Record<StudioBlock["kind"], string> = {
  header: "页眉标题",
  content: "正文内容",
  media: "图片媒体",
  data: "数据图表",
  footer: "页脚信息",
  group: "组合对象",
  custom: "自定义",
};

const BLOCK_LAYOUT_LABELS: Record<StudioBlock["layout"], string> = {
  absolute: "自由布局",
  horizontal: "横向排列",
  vertical: "纵向排列",
  grid: "网格排列",
};

const ELEMENT_TYPE_LABELS: Record<StudioElement["type"], string> = {
  text: "文字",
  shape: "形状",
  image: "图片",
  icon: "图标",
  chart: "图表",
  table: "表格",
  timeline: "时间线",
  metric: "关键指标",
  quote: "引语",
};

const REGION_ROLE_LABELS: Record<StudioLayoutRegion["role"], string> = {
  title: "标题区",
  body: "正文区",
  media: "图片区",
  data: "数据区",
  footer: "页脚区",
  custom: "自定义区",
};

const ASSET_KIND_LABELS: Record<StudioAsset["kind"], string> = {
  image: "图片",
  logo: "标志",
  icon: "图标",
  font: "字体",
  data: "数据",
};

const AI_SCOPE_LABELS: Record<StudioAiScope, string> = {
  deck: "整份演示",
  story: "故事线",
  slide: "当前页面",
  section: "页面区块",
  block: "内容板块",
  element: "当前对象",
  template: "模板与品牌",
  qa: "质量检查",
};

const QA_CODE_LABELS: Record<StudioQaIssue["code"], string> = {
  OUT_OF_BOUNDS: "对象超出页面",
  OVERLAP_RISK: "对象可能重叠",
  FONT_TOO_SMALL: "字号过小",
  TEXT_FRAME_TOO_SHORT: "文字框高度不足",
  TEXT_TOO_DENSE: "文字过密",
  DATA_VISUAL_MISSING: "数据页缺少图表或指标",
  PRODUCTION_COPY_LEAK: "生成提示文案泄露",
  REPEATED_COMPOSITION: "连续页面构图重复",
  LOW_CONTRAST: "对比度不足",
  MISSING_TITLE: "缺少页面标题",
  EMPTY_ELEMENT: "存在空对象",
  MISSING_ALT_TEXT: "图片缺少说明",
  EXTERNAL_IMAGE_NOT_EMBEDDED: "外部图片未嵌入",
  SAFE_AREA: "超出安全区域",
  CHART_DATA_MISMATCH: "图表数据不一致",
  TABLE_TOO_DENSE: "表格过密",
  MISSING_SOURCE: "事实缺少来源",
  BRAND_CONSTRAINT: "不符合品牌规则",
  MISSING_NOTES: "缺少讲者备注",
  INVISIBLE_LINE: "线条不可见",
  ROTATED_BOUNDS_RISK: "旋转对象可能越界",
  GRADIENT_EXPORT_APPROXIMATION: "渐变导出将近似处理",
  CHART_PREVIEW_LIMITATION: "图表预览存在边界",
  TABLE_PREVIEW_LIMITATION: "表格预览存在边界",
  ROTATION_EXPORT_LIMITATION: "旋转对象导出存在边界",
  CHART_EXPORT_LIMITATION: "图表导出存在边界",
  TABLE_EXPORT_LIMITATION: "表格导出存在边界",
  INVALID_HYPERLINK: "链接无效",
  HYPERLINK_EXPORT_LIMITATION: "链接导出存在边界",
  MOTION_EXPORT_LIMITATION: "动态效果仅供网页放映",
};

export const SHAPE_LABELS = {
  rectangle: "矩形",
  "rounded-rectangle": "圆角矩形",
  ellipse: "椭圆",
  line: "直线",
  arrow: "箭头",
  triangle: "三角形",
  hexagon: "六边形",
} as const;

export const IMAGE_FIT_LABELS = {
  cover: "裁切铺满",
  contain: "完整显示",
  fill: "拉伸铺满",
} as const;

export const CHART_TYPE_LABELS = {
  bar: "横向条形图",
  column: "纵向柱状图",
  line: "折线图",
  area: "面积图",
  pie: "饼图",
  doughnut: "环形图",
} as const;

export function studioSlideTypeLabel(value: StudioSlide["type"]): string {
  return SLIDE_TYPE_LABELS[value];
}

export function studioSectionRoleLabel(value: StudioSection["role"]): string {
  return SECTION_ROLE_LABELS[value];
}

export function studioBlockKindLabel(value: StudioBlock["kind"]): string {
  return BLOCK_KIND_LABELS[value];
}

export function studioBlockLayoutLabel(value: StudioBlock["layout"]): string {
  return BLOCK_LAYOUT_LABELS[value];
}

export function studioElementTypeLabel(value: StudioElement["type"]): string {
  return ELEMENT_TYPE_LABELS[value];
}

export function studioRegionRoleLabel(value: StudioLayoutRegion["role"]): string {
  return REGION_ROLE_LABELS[value];
}

export function studioAssetKindLabel(value: StudioAsset["kind"]): string {
  return ASSET_KIND_LABELS[value];
}

export function studioAiScopeLabel(value: StudioAiScope): string {
  return AI_SCOPE_LABELS[value];
}

export function studioQaCodeLabel(value: StudioQaIssue["code"]): string {
  return QA_CODE_LABELS[value];
}

export function studioProviderLabel(value: string): string {
  return (
    {
      local: "本地智能",
      "local-layout": "本地图片编排",
      deepseek: "DeepSeek",
      openai: "OpenAI",
      compatible: "兼容模型",
      "codex-bridge": "Codex 本地桥接",
    }[value] ?? value
  );
}
