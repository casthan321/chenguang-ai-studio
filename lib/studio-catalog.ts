import {
  BRAND_PRESETS,
  GENERATION_PROFILES,
  SCENARIO_CATEGORIES,
  STYLE_CATEGORIES,
  TEMPLATE_CATALOG_PROFILES,
} from "./studio-presets";

export type CatalogItemKind =
  | "scenario"
  | "style"
  | "template"
  | "recipe"
  | "brand"
  | "generation-profile";

export type RecipeFamily =
  | "opening"
  | "navigation"
  | "narrative"
  | "comparison"
  | "process"
  | "data"
  | "evidence"
  | "people"
  | "closing";

export type CatalogDensity = "airy" | "balanced" | "dense";
export type CatalogLuminosity = "light" | "dark" | "adaptive";

export interface SearchableEntity {
  id: string;
  slug: string;
  name: string;
  description: string;
  /** Includes English, Chinese and manually curated pinyin spellings. */
  aliases: readonly string[];
  tags: readonly string[];
  industries: readonly string[];
}

export interface RecommendationRange {
  min: number;
  ideal: number;
  max: number;
}

export interface StoryArcStep {
  id: string;
  label: string;
  purpose: string;
}

export interface ScenarioCategory extends SearchableEntity {
  kind: "scenario";
  audiences: readonly string[];
  objectives: readonly string[];
  recommendedSlides: RecommendationRange;
  recommendedDurationMinutes: RecommendationRange;
  recommendedStoryArc: readonly StoryArcStep[];
  preferredRecipeIds: readonly string[];
  rank: number;
}

export interface AccessibilityProfile {
  contrastTarget: "AA" | "AAA";
  minimumContrastRatio: number;
  colorBlindSafe: boolean;
  largeTypeFriendly: boolean;
  darkModeReady: boolean;
  notes: readonly string[];
}

export interface StyleCategory extends SearchableEntity {
  kind: "style";
  luminosity: CatalogLuminosity;
  density: CatalogDensity;
  colorTemperature: "cool" | "warm" | "neutral" | "mixed";
  moods: readonly string[];
  audiences: readonly string[];
  accessibility: AccessibilityProfile;
  rank: number;
}

export interface TemplateVariant {
  id: string;
  name: string;
  description: string;
  aliases: readonly string[];
  paletteOverrides: Readonly<Record<string, string>>;
  typographyOverrides?: {
    headingFont?: string;
    bodyFont?: string;
    monoFont?: string;
  };
  density?: CatalogDensity;
  mood?: string;
}

export interface TemplateCatalogProfile extends SearchableEntity {
  kind: "template";
  templateId: string;
  styleId: string;
  scenarioIds: readonly string[];
  audiences: readonly string[];
  objectives: readonly string[];
  luminosity: CatalogLuminosity;
  density: CatalogDensity;
  moods: readonly string[];
  accessibility: AccessibilityProfile;
  variants: readonly TemplateVariant[];
  rank: number;
}

export interface BrandPreset extends SearchableEntity {
  kind: "brand";
  palette: Readonly<Record<"primary" | "secondary" | "accent" | "background" | "surface" | "text" | "muted", string>>;
  typography: {
    headingFont: string;
    bodyFont: string;
    monoFont?: string;
  };
  logoPlacement: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  cornerRadius: number;
  luminosity: CatalogLuminosity;
  density: CatalogDensity;
  moods: readonly string[];
  accessibility: AccessibilityProfile;
  rank: number;
}

export type GenerationProfileId = "speed" | "balanced" | "professional" | "high-fidelity";

export interface GenerationProfile extends SearchableEntity {
  kind: "generation-profile";
  profileId: GenerationProfileId;
  passes: readonly ("brief" | "outline" | "content" | "visual" | "fact-check" | "qa")[];
  plannerDepth: 1 | 2 | 3 | 4;
  candidateCount: number;
  researchMode: "off" | "citations" | "deep";
  visualSearch: "off" | "selective" | "per-slide";
  speakerNotes: "off" | "key-slides" | "all-slides";
  qaThreshold: number;
  estimatedMinutes: RecommendationRange;
  configurable: readonly GenerationOptionKey[];
  rank: number;
}

export type GenerationOptionKey =
  | "language"
  | "slideCount"
  | "durationMinutes"
  | "audience"
  | "objective"
  | "scenarioId"
  | "templateId"
  | "templateVariantId"
  | "brandPresetId"
  | "tone"
  | "density"
  | "imageStrategy"
  | "dataPolicy"
  | "citationPolicy"
  | "speakerNotes"
  | "accessibilityLevel"
  | "creativity"
  | "qaThreshold";

export interface GenerationOptionDefinition {
  key: GenerationOptionKey;
  label: string;
  description: string;
  type: "text" | "integer" | "number" | "select" | "boolean";
  defaultValue: string | number | boolean;
  min?: number;
  max?: number;
  choices?: readonly { value: string; label: string }[];
}

export type RecipeElementType =
  | "text"
  | "shape"
  | "image"
  | "icon"
  | "chart"
  | "table"
  | "connector"
  | "metric"
  | "group";

export interface RecipeElementSkeleton {
  role: string;
  type: RecipeElementType;
  required: boolean;
  repeatable?: boolean;
  minItems?: number;
  maxItems?: number;
  contentHint: string;
  editableProperties: readonly string[];
}

export interface RecipeConstraints {
  requiredRoles: readonly string[];
  maxPrimaryElements: number;
  maxWords: number;
  gridColumns: 4 | 6 | 8 | 12;
  safeAreaPercent: number;
  minimumFontSizePt: number;
  maxPaletteColors: number;
  mustFitWithinSlide: true;
  requireAltTextFor: readonly RecipeElementType[];
  rules: readonly string[];
}

export interface StudioRecipe extends SearchableEntity {
  kind: "recipe";
  recipeKind: "layout" | "component";
  family: RecipeFamily;
  purposes: readonly string[];
  audiences: readonly string[];
  objectives: readonly string[];
  scenarioIds: readonly string[];
  dataRequirements: readonly string[];
  skeleton: readonly RecipeElementSkeleton[];
  constraints: RecipeConstraints;
  aiSignals: readonly string[];
  rank: number;
}

const commonConstraints = (
  requiredRoles: readonly string[],
  overrides: Partial<Omit<RecipeConstraints, "requiredRoles" | "mustFitWithinSlide">> = {},
): RecipeConstraints => ({
  requiredRoles,
  maxPrimaryElements: 6,
  maxWords: 90,
  gridColumns: 12,
  safeAreaPercent: 5,
  minimumFontSizePt: 18,
  maxPaletteColors: 4,
  mustFitWithinSlide: true,
  requireAltTextFor: ["image", "chart", "table"],
  rules: ["标题与正文必须具有明确层级", "任何元素不得越过安全区", "正文不依赖颜色作为唯一含义载体"],
  ...overrides,
});

const element = (
  role: string,
  type: RecipeElementType,
  contentHint: string,
  editableProperties: readonly string[],
  options: Partial<Pick<RecipeElementSkeleton, "required" | "repeatable" | "minItems" | "maxItems">> = {},
): RecipeElementSkeleton => ({
  role,
  type,
  contentHint,
  editableProperties,
  required: options.required ?? true,
  repeatable: options.repeatable,
  minItems: options.minItems,
  maxItems: options.maxItems,
});

export const STUDIO_RECIPES: readonly StudioRecipe[] = [
  {
    id: "recipe.cover-hero",
    slug: "cover-hero",
    name: "主视觉封面",
    description: "用一句核心主张、必要署名和单一主视觉建立第一印象。",
    aliases: ["cover", "title slide", "fengmian", "封面", "开场"],
    tags: ["封面", "主视觉", "标题"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "layout",
    family: "opening",
    purposes: ["建立主题", "吸引注意", "定义语气"],
    audiences: ["通用"],
    objectives: ["认知", "说服", "启发"],
    scenarioIds: ["business-proposal", "fundraising-pitch", "product-launch", "event-talk", "portfolio"],
    dataRequirements: ["演示标题", "一句副标题", "作者或组织", "日期（可选）", "主视觉方向"],
    skeleton: [
      element("eyebrow", "text", "场景、版本或品牌眉题", ["text", "font", "color", "alignment"], { required: false }),
      element("title", "text", "不超过两行的核心标题", ["text", "font", "size", "weight", "color", "alignment"]),
      element("subtitle", "text", "对标题做具体化的一句话", ["text", "font", "size", "color"], { required: false }),
      element("hero-visual", "image", "与主题相关且留有文字呼吸区的主视觉", ["source", "crop", "focalPoint", "altText", "opacity"], { required: false }),
      element("byline", "text", "作者、组织与日期", ["text", "font", "size", "color"], { required: false }),
    ],
    constraints: commonConstraints(["title"], { maxPrimaryElements: 5, maxWords: 28, minimumFontSizePt: 20 }),
    aiSignals: ["演示第一张", "用户需要强开场", "输入包含标题和副标题", "品牌或发布会场景"],
    rank: 100,
  },
  {
    id: "recipe.agenda",
    slug: "agenda",
    name: "议程导航",
    description: "将演示分成清晰章节，提前建立观众的认知地图。",
    aliases: ["agenda", "table of contents", "mulu", "目录", "议程"],
    tags: ["目录", "导航", "章节"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "layout",
    family: "navigation",
    purposes: ["说明结构", "设定预期"],
    audiences: ["管理层", "客户", "学习者", "投资人"],
    objectives: ["告知", "对齐"],
    scenarioIds: ["business-proposal", "work-report", "training", "academic-defense", "data-report"],
    dataRequirements: ["3 至 6 个章节名称", "可选章节说明"],
    skeleton: [
      element("title", "text", "议程或今日内容", ["text", "font", "size", "color"]),
      element("agenda-item", "group", "编号、章节名称和可选说明", ["order", "label", "description", "icon"], { repeatable: true, minItems: 3, maxItems: 6 }),
      element("progress", "shape", "章节顺序或进度提示", ["style", "color", "labels"], { required: false }),
    ],
    constraints: commonConstraints(["title", "agenda-item"], { maxPrimaryElements: 7, maxWords: 55 }),
    aiSignals: ["内容超过 8 页", "存在三个以上主题", "正式汇报或培训", "用户提供目录"],
    rank: 92,
  },
  {
    id: "recipe.section-divider",
    slug: "section-divider",
    name: "章节过渡",
    description: "在故事节点切换时重新聚焦，用短标题和一句承接语完成转场。",
    aliases: ["section", "divider", "zhangjie", "章节", "过渡页"],
    tags: ["章节", "过渡", "节奏"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "layout",
    family: "navigation",
    purposes: ["切换章节", "控制节奏", "强调转折"],
    audiences: ["通用"],
    objectives: ["对齐", "启发"],
    scenarioIds: ["work-report", "training", "academic-defense", "event-talk"],
    dataRequirements: ["章节编号", "章节标题", "承上启下句"],
    skeleton: [
      element("section-number", "text", "章节编号或进度", ["text", "font", "size", "color"], { required: false }),
      element("title", "text", "短而有力的章节标题", ["text", "font", "size", "weight", "color"]),
      element("transition-line", "text", "解释为什么进入本章节", ["text", "font", "size", "color"], { required: false }),
    ],
    constraints: commonConstraints(["title"], { maxPrimaryElements: 3, maxWords: 22, minimumFontSizePt: 22 }),
    aiSignals: ["故事弧进入新阶段", "章节边界", "需要节奏停顿", "上一页与下一页话题差异大"],
    rank: 88,
  },
  {
    id: "recipe.image-text",
    slug: "image-text",
    name: "图文叙事",
    description: "用一张高相关度图片与简洁论点形成视觉和信息的互补。",
    aliases: ["image text", "split", "tuwen", "图文", "左右图文"],
    tags: ["图文", "叙事", "视觉"],
    industries: ["消费", "科技", "教育", "文化创意"],
    kind: "recipe",
    recipeKind: "layout",
    family: "narrative",
    purposes: ["解释概念", "呈现场景", "讲述故事"],
    audiences: ["客户", "公众", "学习者"],
    objectives: ["认知", "启发", "说服"],
    scenarioIds: ["product-launch", "marketing", "training", "event-talk", "portfolio"],
    dataRequirements: ["一句结论型标题", "1 张图片", "1 至 3 个支持点"],
    skeleton: [
      element("title", "text", "结论型标题", ["text", "font", "size", "color"]),
      element("visual", "image", "补充而非重复文字的信息图像", ["source", "crop", "focalPoint", "altText"]),
      element("body", "text", "简短解释或要点", ["text", "font", "size", "color", "bullets"]),
      element("caption", "text", "图片说明或来源", ["text", "font", "size", "color"], { required: false }),
    ],
    constraints: commonConstraints(["title", "visual", "body"], { maxPrimaryElements: 4, maxWords: 75 }),
    aiSignals: ["人物、地点或产品场景", "用户强调视觉表达", "概念需要具象化", "有可用图片资产"],
    rank: 91,
  },
  {
    id: "recipe.comparison",
    slug: "comparison",
    name: "双栏对比",
    description: "在相同维度下比较两个方案、前后状态或竞争对象。",
    aliases: ["comparison", "versus", "duibi", "对比", "前后对照"],
    tags: ["对比", "方案", "决策"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "layout",
    family: "comparison",
    purposes: ["比较选项", "突出差异", "支持决策"],
    audiences: ["管理层", "客户", "投资人"],
    objectives: ["说服", "决策"],
    scenarioIds: ["business-proposal", "fundraising-pitch", "work-report", "product-launch"],
    dataRequirements: ["两个对比对象", "2 至 5 个一致的比较维度", "推荐结论（可选）"],
    skeleton: [
      element("title", "text", "直接说明比较结论", ["text", "font", "size", "color"]),
      element("left-option", "group", "对象 A 的名称、视觉和指标", ["label", "visual", "metrics", "color"]),
      element("right-option", "group", "对象 B 的名称、视觉和指标", ["label", "visual", "metrics", "color"]),
      element("verdict", "text", "推荐或关键差异", ["text", "font", "size", "color"], { required: false }),
    ],
    constraints: commonConstraints(["title", "left-option", "right-option"], { maxPrimaryElements: 5, maxWords: 90 }),
    aiSignals: ["出现 vs、相比、之前/之后", "存在两个方案", "需要做取舍", "竞争分析"],
    rank: 95,
  },
  {
    id: "recipe.matrix",
    slug: "matrix",
    name: "二维矩阵",
    description: "按两个关键维度定位多个对象，揭示聚类、空白或优先级。",
    aliases: ["matrix", "quadrant", "juzhen", "矩阵", "四象限"],
    tags: ["矩阵", "四象限", "定位"],
    industries: ["咨询", "科技", "金融", "营销"],
    kind: "recipe",
    recipeKind: "layout",
    family: "comparison",
    purposes: ["战略定位", "优先级排序", "竞争分析"],
    audiences: ["管理层", "投资人", "客户"],
    objectives: ["分析", "决策", "说服"],
    scenarioIds: ["business-proposal", "fundraising-pitch", "marketing", "data-report"],
    dataRequirements: ["横轴与纵轴定义", "3 至 12 个对象", "每个对象的二维位置", "重点对象"],
    skeleton: [
      element("title", "text", "矩阵揭示的结论", ["text", "font", "size", "color"]),
      element("axis-x", "shape", "横轴及端点标签", ["labelMin", "labelMax", "color"]),
      element("axis-y", "shape", "纵轴及端点标签", ["labelMin", "labelMax", "color"]),
      element("matrix-item", "group", "对象标签、位置和可选图标", ["label", "x", "y", "icon", "color"], { repeatable: true, minItems: 3, maxItems: 12 }),
      element("insight", "text", "解释关键聚类或空白", ["text", "font", "size", "color"], { required: false }),
    ],
    constraints: commonConstraints(["title", "axis-x", "axis-y", "matrix-item"], { maxPrimaryElements: 14, maxWords: 65, minimumFontSizePt: 16 }),
    aiSignals: ["两个评价维度", "四象限", "定位分析", "对象数量在 3 到 12 之间"],
    rank: 86,
  },
  {
    id: "recipe.timeline",
    slug: "timeline",
    name: "时间线",
    description: "按时间顺序呈现里程碑、历史、计划或路线图。",
    aliases: ["timeline", "roadmap", "shijianxian", "时间线", "路线图"],
    tags: ["时间线", "里程碑", "路线图"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "layout",
    family: "process",
    purposes: ["说明演进", "规划未来", "同步进度"],
    audiences: ["管理层", "团队", "客户", "投资人"],
    objectives: ["告知", "对齐", "决策"],
    scenarioIds: ["fundraising-pitch", "work-report", "product-launch", "academic-defense", "portfolio"],
    dataRequirements: ["3 至 7 个时间点", "每个时间点的事件", "当前状态或未来节点（可选）"],
    skeleton: [
      element("title", "text", "时间线的核心信息", ["text", "font", "size", "color"]),
      element("timeline-axis", "connector", "时间方向与基线", ["direction", "style", "color"]),
      element("milestone", "group", "时间、事件名称和一句说明", ["date", "label", "description", "status", "icon"], { repeatable: true, minItems: 3, maxItems: 7 }),
      element("now-marker", "shape", "当前节点", ["position", "label", "color"], { required: false }),
    ],
    constraints: commonConstraints(["title", "timeline-axis", "milestone"], { maxPrimaryElements: 9, maxWords: 85, minimumFontSizePt: 16 }),
    aiSignals: ["年份、季度或月份序列", "路线图", "里程碑", "过去到未来的变化"],
    rank: 96,
  },
  {
    id: "recipe.process-flow",
    slug: "process-flow",
    name: "流程步骤",
    description: "用方向明确的节点说明工作流、方法论或因果链条。",
    aliases: ["process", "workflow", "liucheng", "流程", "步骤"],
    tags: ["流程", "步骤", "方法"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "layout",
    family: "process",
    purposes: ["解释方法", "标准化流程", "说明因果"],
    audiences: ["团队", "客户", "学习者"],
    objectives: ["告知", "教学", "对齐"],
    scenarioIds: ["business-proposal", "work-report", "training", "academic-defense"],
    dataRequirements: ["3 至 6 个步骤", "步骤名称", "输入/输出或负责人（可选）"],
    skeleton: [
      element("title", "text", "流程带来的结果", ["text", "font", "size", "color"]),
      element("step", "group", "编号、动作词和一句说明", ["order", "label", "description", "owner", "icon"], { repeatable: true, minItems: 3, maxItems: 6 }),
      element("flow-connector", "connector", "步骤之间的方向关系", ["direction", "style", "color"], { repeatable: true, minItems: 2, maxItems: 5 }),
      element("outcome", "text", "最终输出或价值", ["text", "font", "size", "color"], { required: false }),
    ],
    constraints: commonConstraints(["title", "step", "flow-connector"], { maxPrimaryElements: 13, maxWords: 100, minimumFontSizePt: 16 }),
    aiSignals: ["先、再、然后、最终", "方法论", "操作步骤", "输入输出链条"],
    rank: 94,
  },
  {
    id: "recipe.kpi-dashboard",
    slug: "kpi-dashboard",
    name: "KPI 仪表盘",
    description: "用少量高价值指标和趋势信号快速传达经营状态。",
    aliases: ["kpi", "dashboard", "yibiaopan", "仪表盘", "指标卡"],
    tags: ["KPI", "指标", "经营"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "layout",
    family: "data",
    purposes: ["汇报表现", "监控状态", "突出成果"],
    audiences: ["管理层", "团队", "投资人"],
    objectives: ["告知", "决策", "说服"],
    scenarioIds: ["fundraising-pitch", "work-report", "data-report", "marketing"],
    dataRequirements: ["3 至 6 个指标", "当前值", "对比基准或趋势", "时间范围"],
    skeleton: [
      element("title", "text", "指标共同说明的结论", ["text", "font", "size", "color"]),
      element("metric-card", "metric", "指标名、数值、单位和变化", ["label", "value", "unit", "change", "trend", "color"], { repeatable: true, minItems: 3, maxItems: 6 }),
      element("insight", "text", "对异常或亮点的解释", ["text", "font", "size", "color"], { required: false }),
      element("source", "text", "数据口径与来源", ["text", "font", "size", "color"], { required: false }),
    ],
    constraints: commonConstraints(["title", "metric-card"], { maxPrimaryElements: 8, maxWords: 70, minimumFontSizePt: 17 }),
    aiSignals: ["多个百分比或金额", "同比、环比", "经营看板", "需要一眼看到表现"],
    rank: 99,
  },
  {
    id: "recipe.chart-insight",
    slug: "chart-insight",
    name: "图表与洞察",
    description: "让一个图表只服务于一个明确结论，并附数据来源与解释。",
    aliases: ["chart", "graph", "tubiao", "图表", "数据洞察"],
    tags: ["图表", "趋势", "数据"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "layout",
    family: "data",
    purposes: ["解释趋势", "比较数值", "证明观点"],
    audiences: ["管理层", "客户", "投资人", "研究者"],
    objectives: ["分析", "说服", "决策"],
    scenarioIds: ["fundraising-pitch", "work-report", "academic-defense", "data-report", "marketing"],
    dataRequirements: ["类别或时间序列", "一个或多个数值系列", "单位", "来源", "希望强调的结论"],
    skeleton: [
      element("title", "text", "直接写出数据结论", ["text", "font", "size", "color"]),
      element("chart", "chart", "与问题匹配的原生可编辑图表", ["type", "categories", "series", "axis", "legend", "colors", "altText"]),
      element("annotation", "text", "标注异常点或关键变化", ["text", "position", "color"], { required: false, repeatable: true, maxItems: 3 }),
      element("source", "text", "来源、口径和日期", ["text", "font", "size", "color"]),
    ],
    constraints: commonConstraints(["title", "chart", "source"], { maxPrimaryElements: 6, maxWords: 55, minimumFontSizePt: 14 }),
    aiSignals: ["连续数值", "趋势或相关性", "同比环比", "需要用数据支撑结论"],
    rank: 100,
  },
  {
    id: "recipe.data-table",
    slug: "data-table",
    name: "结构化表格",
    description: "在必须精确查阅多个对象与字段时，用轻量表格呈现细节。",
    aliases: ["table", "grid", "biaoge", "表格", "明细"],
    tags: ["表格", "明细", "数据"],
    industries: ["金融", "咨询", "科研", "通用"],
    kind: "recipe",
    recipeKind: "layout",
    family: "data",
    purposes: ["精确比较", "披露明细", "列出计划"],
    audiences: ["管理层", "研究者", "客户"],
    objectives: ["告知", "分析", "决策"],
    scenarioIds: ["work-report", "academic-defense", "data-report", "business-proposal"],
    dataRequirements: ["2 至 6 列", "2 至 8 行", "列名", "单位和来源（如适用）"],
    skeleton: [
      element("title", "text", "说明表格要回答的问题", ["text", "font", "size", "color"]),
      element("table", "table", "列名、行数据和强调单元格", ["headers", "rows", "columnWidths", "format", "highlight", "altText"]),
      element("takeaway", "text", "提炼最重要的一条发现", ["text", "font", "size", "color"], { required: false }),
      element("source", "text", "数据来源与口径", ["text", "font", "size", "color"], { required: false }),
    ],
    constraints: commonConstraints(["title", "table"], { maxPrimaryElements: 4, maxWords: 125, minimumFontSizePt: 13 }),
    aiSignals: ["对象与多个属性", "用户需要精确数值", "方案清单", "表格输入"],
    rank: 82,
  },
  {
    id: "recipe.quote",
    slug: "quote",
    name: "关键引语",
    description: "以人物原话、客户证言或权威观点制造情绪停顿与可信度。",
    aliases: ["quote", "testimonial", "yinyu", "引语", "金句"],
    tags: ["引语", "证言", "观点"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "layout",
    family: "evidence",
    purposes: ["增强可信度", "建立情绪", "强调观点"],
    audiences: ["公众", "客户", "投资人", "学习者"],
    objectives: ["说服", "启发"],
    scenarioIds: ["business-proposal", "fundraising-pitch", "marketing", "training", "event-talk"],
    dataRequirements: ["不超过 40 字的引语", "引语人", "身份或来源", "头像（可选）"],
    skeleton: [
      element("quote-mark", "shape", "装饰性引号或强调符号", ["style", "size", "color"], { required: false }),
      element("quote", "text", "保留原意的短引语", ["text", "font", "size", "weight", "color"]),
      element("attribution", "text", "姓名、职务和来源", ["text", "font", "size", "color"]),
      element("portrait", "image", "引语人头像", ["source", "crop", "altText"], { required: false }),
    ],
    constraints: commonConstraints(["quote", "attribution"], { maxPrimaryElements: 4, maxWords: 55, minimumFontSizePt: 18 }),
    aiSignals: ["用户给出直接引语", "客户评价", "专家观点", "需要情绪转折"],
    rank: 84,
  },
  {
    id: "recipe.team",
    slug: "team",
    name: "团队阵容",
    description: "用一致的人物卡展示核心成员、角色和与主题直接相关的资历。",
    aliases: ["team", "people", "tuandui", "团队", "成员"],
    tags: ["团队", "人物", "组织"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "layout",
    family: "people",
    purposes: ["建立信任", "说明分工", "展示经验"],
    audiences: ["投资人", "客户", "团队"],
    objectives: ["说服", "告知"],
    scenarioIds: ["fundraising-pitch", "business-proposal", "work-report", "portfolio"],
    dataRequirements: ["2 至 6 名成员", "姓名", "角色", "一条相关资历", "头像（可选）"],
    skeleton: [
      element("title", "text", "团队与任务的匹配关系", ["text", "font", "size", "color"]),
      element("person-card", "group", "头像、姓名、角色与相关资历", ["portrait", "name", "role", "credential", "layout"], { repeatable: true, minItems: 2, maxItems: 6 }),
      element("team-proof", "text", "团队共同成就或互补性", ["text", "font", "size", "color"], { required: false }),
    ],
    constraints: commonConstraints(["title", "person-card"], { maxPrimaryElements: 8, maxWords: 95, minimumFontSizePt: 15 }),
    aiSignals: ["姓名与职位列表", "为什么是我们", "核心成员", "组织架构简版"],
    rank: 87,
  },
  {
    id: "recipe.case-study",
    slug: "case-study",
    name: "案例证明",
    description: "按挑战、行动、结果压缩一个案例，用量化结果验证能力。",
    aliases: ["case study", "success story", "anli", "案例", "客户故事"],
    tags: ["案例", "证明", "成果"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "layout",
    family: "evidence",
    purposes: ["证明能力", "展示影响", "降低决策风险"],
    audiences: ["客户", "投资人", "管理层"],
    objectives: ["说服", "决策"],
    scenarioIds: ["business-proposal", "fundraising-pitch", "marketing", "portfolio"],
    dataRequirements: ["客户或情境", "挑战", "行动", "量化结果", "可公开来源"],
    skeleton: [
      element("title", "text", "案例的结果型标题", ["text", "font", "size", "color"]),
      element("context", "text", "客户或情境背景", ["text", "font", "size", "color"]),
      element("challenge", "group", "挑战及其影响", ["label", "body", "icon"]),
      element("action", "group", "采取的关键行动", ["label", "body", "icon"]),
      element("result", "metric", "量化结果与时间范围", ["label", "value", "unit", "source", "color"]),
      element("proof-visual", "image", "案例相关图片或标识", ["source", "crop", "altText"], { required: false }),
    ],
    constraints: commonConstraints(["title", "context", "challenge", "action", "result"], { maxPrimaryElements: 7, maxWords: 110, minimumFontSizePt: 15 }),
    aiSignals: ["客户案例", "挑战-方案-结果", "出现量化成果", "需要社会证明"],
    rank: 97,
  },
  {
    id: "recipe.closing-cta",
    slug: "closing-cta",
    name: "行动结尾",
    description: "重申核心主张、给出单一下一步，并保留必要联系方式。",
    aliases: ["closing", "call to action", "jiewei", "结尾", "行动号召"],
    tags: ["结尾", "CTA", "行动"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "layout",
    family: "closing",
    purposes: ["促成行动", "强化记忆", "结束演示"],
    audiences: ["通用"],
    objectives: ["说服", "决策", "启发"],
    scenarioIds: ["business-proposal", "fundraising-pitch", "product-launch", "marketing", "event-talk", "portfolio"],
    dataRequirements: ["一句总结", "一个明确下一步", "联系方式（可选）"],
    skeleton: [
      element("summary", "text", "可被复述的一句核心主张", ["text", "font", "size", "weight", "color"]),
      element("cta", "text", "具体、可执行且单一的下一步", ["text", "font", "size", "color"]),
      element("contact", "text", "联系人、邮箱或二维码说明", ["text", "font", "size", "color"], { required: false }),
      element("closing-visual", "image", "简洁的收束视觉", ["source", "crop", "altText"], { required: false }),
    ],
    constraints: commonConstraints(["summary", "cta"], { maxPrimaryElements: 4, maxWords: 35, minimumFontSizePt: 20 }),
    aiSignals: ["最后一页", "下一步", "联系方式", "需要促成决定"],
    rank: 98,
  },
  {
    id: "recipe.problem-solution",
    slug: "problem-solution",
    name: "问题与方案",
    description: "将用户痛点、根因和解决机制放在同一页形成清晰因果。",
    aliases: ["problem solution", "pain point", "wenti fangan", "问题方案", "痛点"],
    tags: ["问题", "方案", "价值"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "layout",
    family: "narrative",
    purposes: ["定义问题", "解释价值", "建立因果"],
    audiences: ["客户", "投资人", "管理层"],
    objectives: ["说服", "决策"],
    scenarioIds: ["business-proposal", "fundraising-pitch", "product-launch"],
    dataRequirements: ["一个明确问题", "问题影响", "方案机制", "可验证收益"],
    skeleton: [
      element("title", "text", "从问题到结果的结论", ["text", "font", "size", "color"]),
      element("problem", "group", "问题、根因与影响", ["label", "body", "metric", "icon"]),
      element("bridge", "connector", "方案如何作用于根因", ["label", "direction", "style", "color"]),
      element("solution", "group", "方案、机制与收益", ["label", "body", "metric", "icon"]),
    ],
    constraints: commonConstraints(["title", "problem", "bridge", "solution"], { maxPrimaryElements: 5, maxWords: 95 }),
    aiSignals: ["痛点与解决方案", "现状不理想", "价值主张", "因果链需要显性表达"],
    rank: 100,
  },
  {
    id: "recipe.portfolio-gallery",
    slug: "portfolio-gallery",
    name: "作品画廊",
    description: "以统一比例的视觉卡片展示作品，并用极少文字标注角色与成果。",
    aliases: ["portfolio", "gallery", "zuopin", "作品集", "画廊"],
    tags: ["作品", "画廊", "图片"],
    industries: ["设计", "建筑", "摄影", "文化创意"],
    kind: "recipe",
    recipeKind: "layout",
    family: "evidence",
    purposes: ["展示作品", "建立风格印象", "证明经验"],
    audiences: ["客户", "招聘方", "公众"],
    objectives: ["说服", "展示"],
    scenarioIds: ["portfolio", "marketing", "event-talk"],
    dataRequirements: ["2 至 6 张作品图", "作品名称", "角色或成果（可选）"],
    skeleton: [
      element("title", "text", "作品组的主题", ["text", "font", "size", "color"]),
      element("work-card", "group", "图片、项目名和短说明", ["image", "title", "role", "result", "layout"], { repeatable: true, minItems: 2, maxItems: 6 }),
      element("gallery-caption", "text", "系列说明或版权信息", ["text", "font", "size", "color"], { required: false }),
    ],
    constraints: commonConstraints(["title", "work-card"], { maxPrimaryElements: 8, maxWords: 65, minimumFontSizePt: 14 }),
    aiSignals: ["多张作品图片", "项目合集", "视觉优先", "个人作品集"],
    rank: 90,
  },
  {
    id: "recipe.architecture",
    slug: "architecture",
    name: "系统架构",
    description: "用分层节点和连接关系解释系统边界、数据流或技术依赖。",
    aliases: ["architecture", "system diagram", "jiagou", "架构", "系统图"],
    tags: ["架构", "技术", "关系"],
    industries: ["科技", "制造", "工程"],
    kind: "recipe",
    recipeKind: "layout",
    family: "process",
    purposes: ["解释系统", "展示边界", "说明数据流"],
    audiences: ["技术团队", "客户", "管理层"],
    objectives: ["告知", "评审", "决策"],
    scenarioIds: ["business-proposal", "work-report", "training", "academic-defense"],
    dataRequirements: ["系统层级或泳道", "3 至 12 个节点", "节点间关系", "系统边界"],
    skeleton: [
      element("title", "text", "架构设计解决的问题", ["text", "font", "size", "color"]),
      element("system-boundary", "shape", "系统范围与外部边界", ["label", "style", "color"]),
      element("architecture-node", "group", "模块名、职责与层级", ["label", "description", "layer", "icon", "color"], { repeatable: true, minItems: 3, maxItems: 12 }),
      element("relationship", "connector", "调用、数据或依赖方向", ["source", "target", "label", "direction", "style"], { repeatable: true, minItems: 2, maxItems: 16 }),
      element("legend", "text", "颜色与线型含义", ["text", "font", "size", "color"], { required: false }),
    ],
    constraints: commonConstraints(["title", "system-boundary", "architecture-node", "relationship"], { maxPrimaryElements: 18, maxWords: 115, minimumFontSizePt: 13 }),
    aiSignals: ["模块与依赖", "数据流", "技术架构", "系统边界或分层"],
    rank: 89,
  },
  {
    id: "recipe.big-number",
    slug: "big-number",
    name: "单一大数字",
    description: "用一个关键数字、解释和来源创造强记忆点。",
    aliases: ["big number", "hero metric", "dashuzi", "大数字", "核心指标"],
    tags: ["数字", "指标", "强调"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "component",
    family: "data",
    purposes: ["突出成果", "制造记忆点", "建立规模感"],
    audiences: ["通用"],
    objectives: ["说服", "告知"],
    scenarioIds: ["fundraising-pitch", "work-report", "marketing", "data-report"],
    dataRequirements: ["一个数值", "单位", "比较基准或上下文", "来源"],
    skeleton: [
      element("metric", "metric", "核心数值与单位", ["value", "unit", "font", "size", "color"]),
      element("metric-label", "text", "解释数值代表什么", ["text", "font", "size", "color"]),
      element("metric-context", "text", "时间范围或比较基准", ["text", "font", "size", "color"], { required: false }),
      element("source", "text", "数据来源", ["text", "font", "size", "color"]),
    ],
    constraints: commonConstraints(["metric", "metric-label", "source"], { maxPrimaryElements: 4, maxWords: 30, minimumFontSizePt: 16 }),
    aiSignals: ["存在显著单一数字", "数字是页面主结论", "需要强化记忆", "同比增长或市场规模"],
    rank: 93,
  },
  {
    id: "recipe.takeaway-callout",
    slug: "takeaway-callout",
    name: "结论强调块",
    description: "可嵌入其他版式的结论组件，统一呈现页面最重要的信息。",
    aliases: ["callout", "takeaway", "jielun", "结论", "强调块"],
    tags: ["结论", "强调", "组件"],
    industries: ["通用"],
    kind: "recipe",
    recipeKind: "component",
    family: "narrative",
    purposes: ["提炼结论", "引导注意", "支持扫读"],
    audiences: ["通用"],
    objectives: ["告知", "说服", "决策"],
    scenarioIds: ["business-proposal", "work-report", "academic-defense", "data-report"],
    dataRequirements: ["一句结论", "可选证据标签"],
    skeleton: [
      element("takeaway", "text", "能独立理解的完整结论句", ["text", "font", "size", "weight", "color", "background"]),
      element("evidence-chip", "group", "可选证据或置信度", ["label", "value", "color"], { required: false, repeatable: true, maxItems: 2 }),
    ],
    constraints: commonConstraints(["takeaway"], { maxPrimaryElements: 3, maxWords: 28, minimumFontSizePt: 17 }),
    aiSignals: ["页面需要一句所以呢", "复杂内容需要提炼", "决策者快速扫读", "图表需要结论"],
    rank: 98,
  },
] as const;

/** Stable UI-facing aliases: layouts are slide-level, components are embeddable. */
export const LAYOUT_RECIPES: readonly StudioRecipe[] = STUDIO_RECIPES.filter((recipe) => recipe.recipeKind === "layout");
export const COMPONENT_RECIPES: readonly StudioRecipe[] = STUDIO_RECIPES.filter((recipe) => recipe.recipeKind === "component");
export const SCENE_CATEGORIES = SCENARIO_CATEGORIES;
export const STYLE_FACETS = STYLE_CATEGORIES;
export { GENERATION_PROFILES };

export interface StudioCatalogRecord extends SearchableEntity {
  kind: CatalogItemKind;
  rank: number;
  audiences: readonly string[];
  objectives: readonly string[];
  scenarioIds: readonly string[];
  moods: readonly string[];
  luminosity?: CatalogLuminosity;
  density?: CatalogDensity;
  accessible: boolean;
  recipeFamily?: RecipeFamily;
  source: ScenarioCategory | StyleCategory | TemplateCatalogProfile | StudioRecipe | BrandPreset | GenerationProfile;
}

export interface StudioCatalogFilters {
  kinds?: readonly CatalogItemKind[];
  industries?: readonly string[];
  audiences?: readonly string[];
  objectives?: readonly string[];
  scenarioIds?: readonly string[];
  moods?: readonly string[];
  luminosities?: readonly CatalogLuminosity[];
  densities?: readonly CatalogDensity[];
  accessibleOnly?: boolean;
  tags?: readonly string[];
  recipeFamilies?: readonly RecipeFamily[];
}

export type StudioCatalogSort = "relevance" | "name" | "kind" | "rank";

export interface StudioCatalogSearchResult {
  item: StudioCatalogRecord;
  score: number;
  reasons: readonly string[];
}

export interface StudioCatalogQuery {
  query?: string;
  filters?: StudioCatalogFilters;
  sort?: StudioCatalogSort;
  limit?: number;
}

export interface StudioRecommendationInput extends StudioCatalogQuery {
  scenarioId?: string;
  industry?: string;
  audience?: string;
  objective?: string;
  slideIntent?: string;
  dataKinds?: readonly string[];
  mood?: string;
  preferDark?: boolean;
  accessibilityRequired?: boolean;
  generationProfileId?: GenerationProfileId;
}

const asRecord = (
  source: StudioCatalogRecord["source"],
  details: Pick<StudioCatalogRecord, "audiences" | "objectives" | "scenarioIds" | "moods" | "accessible"> &
    Partial<Pick<StudioCatalogRecord, "luminosity" | "density" | "recipeFamily">>,
): StudioCatalogRecord => ({
  id: source.id,
  slug: source.slug,
  name: source.name,
  description: source.description,
  aliases: source.aliases,
  tags: source.tags,
  industries: source.industries,
  kind: source.kind,
  rank: source.rank,
  source,
  ...details,
});

export const STUDIO_CATALOG: readonly StudioCatalogRecord[] = [
  ...SCENARIO_CATEGORIES.map((source) =>
    asRecord(source, {
      audiences: source.audiences,
      objectives: source.objectives,
      scenarioIds: [source.slug],
      moods: [],
      accessible: true,
    }),
  ),
  ...STYLE_CATEGORIES.map((source) =>
    asRecord(source, {
      audiences: source.audiences,
      objectives: [],
      scenarioIds: [],
      moods: source.moods,
      luminosity: source.luminosity,
      density: source.density,
      accessible: source.accessibility.minimumContrastRatio >= 4.5,
    }),
  ),
  ...TEMPLATE_CATALOG_PROFILES.map((source) =>
    asRecord(source, {
      audiences: source.audiences,
      objectives: source.objectives,
      scenarioIds: source.scenarioIds,
      moods: source.moods,
      luminosity: source.luminosity,
      density: source.density,
      accessible: source.accessibility.minimumContrastRatio >= 4.5,
    }),
  ),
  ...STUDIO_RECIPES.map((source) =>
    asRecord(source, {
      audiences: source.audiences,
      objectives: source.objectives,
      scenarioIds: source.scenarioIds,
      moods: [],
      accessible: source.constraints.minimumFontSizePt >= 13 && source.constraints.requireAltTextFor.length > 0,
      recipeFamily: source.family,
    }),
  ),
  ...BRAND_PRESETS.map((source) =>
    asRecord(source, {
      audiences: [],
      objectives: [],
      scenarioIds: [],
      moods: source.moods,
      luminosity: source.luminosity,
      density: source.density,
      accessible: source.accessibility.minimumContrastRatio >= 4.5,
    }),
  ),
  ...GENERATION_PROFILES.map((source) =>
    asRecord(source, {
      audiences: [],
      objectives: [],
      scenarioIds: [],
      moods: [],
      accessible: true,
    }),
  ),
] as const;

/**
 * Normalisation intentionally keeps Han characters while folding English and
 * manually curated pinyin aliases. This avoids shipping a heavy transliterator
 * to the browser while still supporting searches such as "rongzi" and "hui bao".
 */
export function normalizeCatalogText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("zh-CN")
    .replace(/[^a-z0-9\u3400-\u9fff]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const compact = (value: string): string => normalizeCatalogText(value).replace(/\s+/g, "");

const normalizedValues = (values: readonly string[]): string[] =>
  values.map(normalizeCatalogText).filter(Boolean);

const includesAny = (source: readonly string[], requested: readonly string[] | undefined): boolean => {
  if (!requested?.length) return true;
  const normalizedSource = new Set(normalizedValues(source));
  return requested.some((value) => normalizedSource.has(normalizeCatalogText(value)));
};

export function matchesStudioCatalogFilters(item: StudioCatalogRecord, filters: StudioCatalogFilters = {}): boolean {
  if (filters.kinds?.length && !filters.kinds.includes(item.kind)) return false;
  if (!includesAny(item.industries, filters.industries)) return false;
  if (!includesAny(item.audiences, filters.audiences)) return false;
  if (!includesAny(item.objectives, filters.objectives)) return false;
  if (!includesAny(item.scenarioIds, filters.scenarioIds)) return false;
  if (!includesAny(item.moods, filters.moods)) return false;
  if (filters.luminosities?.length && (!item.luminosity || !filters.luminosities.includes(item.luminosity))) return false;
  if (filters.densities?.length && (!item.density || !filters.densities.includes(item.density))) return false;
  if (filters.accessibleOnly && !item.accessible) return false;
  if (!includesAny(item.tags, filters.tags)) return false;
  if (filters.recipeFamilies?.length && (!item.recipeFamily || !filters.recipeFamilies.includes(item.recipeFamily))) return false;
  return true;
}

const scoreQuery = (item: StudioCatalogRecord, query: string): StudioCatalogSearchResult | null => {
  const normalizedQuery = normalizeCatalogText(query);
  if (!normalizedQuery) return { item, score: item.rank / 100, reasons: ["目录默认排序"] };

  const compactQuery = compact(query);
  const fields = [item.name, item.slug, item.id, ...item.aliases, ...item.tags, item.description];
  const normalizedFields = fields.map(normalizeCatalogText);
  const compactFields = fields.map(compact);
  const queryTokens = normalizedQuery.split(" ").filter(Boolean);
  let score = 0;
  const reasons: string[] = [];

  normalizedFields.forEach((field, index) => {
    if (!field) return;
    const weight = index === 0 ? 1.35 : index <= 2 ? 1.2 : index < 3 + item.aliases.length ? 1.05 : 0.72;
    if (field === normalizedQuery) score = Math.max(score, 100 * weight);
    else if (field.startsWith(normalizedQuery)) score = Math.max(score, 72 * weight);
    else if (field.includes(normalizedQuery)) score = Math.max(score, 48 * weight);
  });

  if (compactQuery.length > 1 && compactFields.some((field) => field.includes(compactQuery))) {
    score = Math.max(score, 68);
    reasons.push("匹配中文、英文或拼音别名");
  }

  const matchedTokens = queryTokens.filter((token) =>
    normalizedFields.some((field) => field.split(" ").some((part) => part === token || part.startsWith(token) || part.includes(token))),
  );
  if (matchedTokens.length) {
    score += (matchedTokens.length / queryTokens.length) * 28;
    reasons.push(`命中 ${matchedTokens.length}/${queryTokens.length} 个检索词`);
  }

  if (score <= 0) return null;
  if (!reasons.length) reasons.push("名称或元数据匹配");
  return { item, score: Number((score + item.rank / 100).toFixed(2)), reasons };
};

export function sortStudioCatalogResults(
  results: readonly StudioCatalogSearchResult[],
  sort: StudioCatalogSort = "relevance",
): StudioCatalogSearchResult[] {
  return [...results].sort((a, b) => {
    if (sort === "name") return a.item.name.localeCompare(b.item.name, "zh-CN") || b.score - a.score;
    if (sort === "kind") return a.item.kind.localeCompare(b.item.kind) || b.score - a.score;
    if (sort === "rank") return b.item.rank - a.item.rank || b.score - a.score;
    return b.score - a.score || b.item.rank - a.item.rank || a.item.name.localeCompare(b.item.name, "zh-CN");
  });
}

export function searchStudioCatalog({
  query = "",
  filters = {},
  sort = "relevance",
  limit,
}: StudioCatalogQuery = {}): StudioCatalogSearchResult[] {
  const results = STUDIO_CATALOG.filter((item) => matchesStudioCatalogFilters(item, filters))
    .map((item) => scoreQuery(item, query))
    .filter((result): result is StudioCatalogSearchResult => result !== null);
  const sorted = sortStudioCatalogResults(results, sort);
  return typeof limit === "number" ? sorted.slice(0, Math.max(0, limit)) : sorted;
}

export function filterStudioCatalog(filters: StudioCatalogFilters): StudioCatalogRecord[] {
  return searchStudioCatalog({ filters, sort: "rank" }).map((result) => result.item);
}

const addReason = (result: StudioCatalogSearchResult, points: number, reason: string): StudioCatalogSearchResult => ({
  ...result,
  score: result.score + points,
  reasons: [...result.reasons, reason],
});

/** Returns cross-catalog recommendations, suitable for a single command palette. */
export function recommendStudioCatalog(input: StudioRecommendationInput): StudioCatalogSearchResult[] {
  const filters: StudioCatalogFilters = {
    ...input.filters,
    accessibleOnly: input.accessibilityRequired || input.filters?.accessibleOnly,
  };
  let results = searchStudioCatalog({ query: input.query ?? "", filters });

  results = results.map((initial) => {
    let result = initial;
    const item = result.item;
    if (input.scenarioId && item.scenarioIds.includes(input.scenarioId)) result = addReason(result, 38, "适合当前场景");
    if (input.industry && includesAny(item.industries, [input.industry])) result = addReason(result, 18, "行业匹配");
    if (input.audience && includesAny(item.audiences, [input.audience])) result = addReason(result, 18, "受众匹配");
    if (input.objective && includesAny(item.objectives, [input.objective])) result = addReason(result, 20, "目标匹配");
    if (input.mood && includesAny(item.moods, [input.mood])) result = addReason(result, 12, "情绪风格匹配");
    if (input.preferDark === true && item.luminosity === "dark") result = addReason(result, 10, "符合深色偏好");
    if (input.preferDark === false && item.luminosity === "light") result = addReason(result, 10, "符合明亮偏好");
    if (input.accessibilityRequired && item.accessible) result = addReason(result, 14, "满足可访问性要求");

    if (item.kind === "recipe") {
      const recipe = item.source as StudioRecipe;
      const semanticInput = normalizeCatalogText([input.slideIntent, ...(input.dataKinds ?? [])].filter(Boolean).join(" "));
      const signals = normalizeCatalogText([...recipe.aiSignals, ...recipe.dataRequirements, ...recipe.purposes].join(" "));
      const semanticTokens = semanticInput.split(" ").filter((token) => token.length > 1);
      const matches = semanticTokens.filter((token) => signals.includes(token));
      if (matches.length) result = addReason(result, Math.min(30, matches.length * 8), "内容信号适合此版式");
    }

    if (item.kind === "generation-profile" && input.generationProfileId) {
      const profile = item.source as GenerationProfile;
      if (profile.profileId === input.generationProfileId) result = addReason(result, 45, "用户指定生成档位");
    }
    return result;
  });

  const sorted = sortStudioCatalogResults(results, "relevance");
  return typeof input.limit === "number" ? sorted.slice(0, Math.max(0, input.limit)) : sorted;
}

export interface RecipeValidationIssue {
  path: string;
  message: string;
}

export function validateStudioRecipe(recipe: StudioRecipe): RecipeValidationIssue[] {
  const issues: RecipeValidationIssue[] = [];
  const roles = recipe.skeleton.map((item) => item.role);
  const roleSet = new Set(roles);
  if (roleSet.size !== roles.length) issues.push({ path: "skeleton", message: "元素 role 必须唯一" });
  recipe.constraints.requiredRoles.forEach((role) => {
    if (!roleSet.has(role)) issues.push({ path: "constraints.requiredRoles", message: `缺少必需元素 ${role}` });
  });
  recipe.skeleton.forEach((item, index) => {
    if (item.repeatable && item.minItems !== undefined && item.maxItems !== undefined && item.minItems > item.maxItems) {
      issues.push({ path: `skeleton.${index}`, message: "minItems 不能大于 maxItems" });
    }
    if (!item.editableProperties.length) issues.push({ path: `skeleton.${index}.editableProperties`, message: "元素必须声明可编辑属性" });
  });
  if (recipe.constraints.maxPrimaryElements < recipe.constraints.requiredRoles.length) {
    issues.push({ path: "constraints.maxPrimaryElements", message: "最大主元素数不能少于必需角色数" });
  }
  if (recipe.constraints.maxWords <= 0) issues.push({ path: "constraints.maxWords", message: "字数上限必须大于 0" });
  if (recipe.constraints.safeAreaPercent < 3 || recipe.constraints.safeAreaPercent > 12) {
    issues.push({ path: "constraints.safeAreaPercent", message: "安全区应位于 3% 至 12%" });
  }
  if (recipe.constraints.minimumFontSizePt < 12) {
    issues.push({ path: "constraints.minimumFontSizePt", message: "最小字号不能低于 12pt" });
  }
  if (!recipe.aiSignals.length) issues.push({ path: "aiSignals", message: "必须提供 AI 选择信号" });
  if (!recipe.dataRequirements.length) issues.push({ path: "dataRequirements", message: "必须提供数据要求" });
  return issues;
}

export function getStudioCatalogItem(idOrSlug: string): StudioCatalogRecord | undefined {
  const target = normalizeCatalogText(idOrSlug);
  return STUDIO_CATALOG.find((item) => normalizeCatalogText(item.id) === target || normalizeCatalogText(item.slug) === target);
}

/** Compact aliases used by picker and command-palette components. */
export function searchCatalog(query = "", filters: StudioCatalogFilters = {}): StudioCatalogSearchResult[] {
  return searchStudioCatalog({ query, filters });
}

export function recommendCatalog(input: StudioRecommendationInput): StudioCatalogSearchResult[] {
  return recommendStudioCatalog(input);
}
