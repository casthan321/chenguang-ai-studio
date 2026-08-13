import { z } from "zod";

export const deckSlideTypeSchema = z.enum([
  "cover",
  "section",
  "content",
  "data",
  "quote",
  "closing",
]);

export const deckMetricSchema = z
  .object({
    value: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(120),
    change: z.string().trim().min(1).max(80).optional(),
    trend: z.enum(["up", "down", "neutral"]).optional(),
  })
  .strict();

export const deckChartSchema = z
  .object({
    type: z.enum(["bar", "column", "line", "pie", "doughnut"]).optional(),
    categories: z.array(z.string().trim().min(1).max(80)).min(1).max(12),
    series: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(120),
            values: z.array(z.number().finite()).min(1).max(12),
          })
          .strict(),
      )
      .min(1)
      .max(6),
    valueSuffix: z.string().trim().max(20).optional(),
    showLegend: z.boolean().optional(),
  })
  .strict()
  .superRefine((chart, context) => {
    for (const [index, series] of chart.series.entries()) {
      if (series.values.length !== chart.categories.length) {
        context.addIssue({
          code: "custom",
          path: ["series", index, "values"],
          message: "Chart values must match the category count.",
        });
      }
    }
  });

export const deckColumnSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    body: z.string().trim().max(500).optional(),
    bullets: z.array(z.string().trim().min(1).max(240)).max(5).optional(),
  })
  .strict();

export const deckNarrativeArcSchema = z.enum([
  "situation-complication-resolution",
  "why-what-how-now",
  "problem-evidence-option-choice",
  "claim-proof-implication",
  "past-present-future",
]);

export const deckStorySchema = z
  .object({
    arc: deckNarrativeArcSchema,
    centralClaim: z.string().trim().min(1).max(320),
    audienceBeliefBefore: z.string().trim().min(1).max(320),
    audienceBeliefAfter: z.string().trim().min(1).max(320),
    strongestEvidence: z.string().trim().min(1).max(500),
    mainObjection: z.string().trim().min(1).max(500),
  })
  .strict();

export const deckLayoutIntentSchema = z.enum([
  "cover-hero",
  "section-break",
  "statement",
  "process",
  "timeline",
  "comparison",
  "relationship",
  "matrix",
  "metrics",
  "chart",
  "table",
  "quote",
  "image-led",
  "closing-action",
]);

export const deckVisualKindSchema = z.enum([
  "hero",
  "process",
  "timeline",
  "comparison",
  "relationship",
  "matrix",
  "metrics",
  "chart",
  "table",
  "quote",
  "image",
  "diagram",
  "typography",
]);

export const deckVisualPlanSchema = z
  .object({
    kind: deckVisualKindSchema,
    composition: z.string().trim().min(1).max(500),
    focalPoint: z.string().trim().min(1).max(200),
    supportingElements: z
      .array(z.string().trim().min(1).max(160))
      .max(5),
    dataPolicy: z.enum([
      "supplied-only",
      "qualitative-only",
      "verify-before-use",
    ]),
  })
  .strict();

export const deckAssetBriefSchema = z
  .object({
    kind: z.enum(["none", "image", "illustration", "icon", "screenshot", "logo"]),
    description: z.string().trim().min(1).max(500),
    purpose: z.string().trim().min(1).max(240),
    placement: z.string().trim().min(1).max(240),
    sourcePreference: z.enum(["provided", "generate", "licensed-stock", "none"]),
    altText: z.string().trim().min(1).max(320),
  })
  .strict();

export const deckSlideSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    type: deckSlideTypeSchema,
    title: z.string().trim().min(1).max(160),
    subtitle: z.string().trim().min(1).max(240).optional(),
    content: z.array(z.string().trim().min(1).max(320)).max(8),
    notes: z.string().trim().max(2_000).optional(),
    visualHint: z.string().trim().max(320).optional(),
    metric: deckMetricSchema.optional(),
    purpose: z.string().trim().min(1).max(500).optional(),
    takeawayHeadline: z.string().trim().min(1).max(160).optional(),
    layoutIntent: deckLayoutIntentSchema.optional(),
    density: z.enum(["airy", "balanced", "dense"]).optional(),
    visualPlan: deckVisualPlanSchema.optional(),
    assetBrief: deckAssetBriefSchema.optional(),
    metrics: z.array(deckMetricSchema).min(2).max(6).optional(),
    chart: deckChartSchema.optional(),
    columns: z.array(deckColumnSchema).min(2).max(6).optional(),
    insight: z.string().trim().min(1).max(320).optional(),
    evidenceStatus: z.enum(["supplied", "verified", "placeholder"]).optional(),
  })
  .strict();

export const DeckSpecSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    subtitle: z.string().trim().min(1).max(240).optional(),
    audience: z.string().trim().min(1).max(160).optional(),
    language: z.enum(["zh", "en"]),
    theme: z.string().trim().min(1).max(120).optional(),
    story: deckStorySchema.optional(),
    slides: z.array(deckSlideSchema).min(1).max(40),
  })
  .strict();

const providerTypeSchema = z.enum([
  "local",
  "deepseek",
  "openai",
  "compatible",
  "codex-bridge",
]);

const providerSettingsShape = {
  apiKey: z.string().trim().max(1_024).optional(),
  baseUrl: z.string().trim().max(2_048).optional(),
  model: z.string().trim().min(1).max(160).optional(),
  timeoutMs: z.coerce.number().int().min(3_000).max(120_000).optional(),
};

export const generationProfileIdSchema = z.enum([
  "speed",
  "balanced",
  "professional",
  "high-fidelity",
]);

export const imageStrategySchema = z.enum(["placeholder", "provided", "ai"]);
export const sourcePolicySchema = z.enum([
  "provided-only",
  "verified-web",
  "model-knowledge",
]);
export const citationPolicySchema = z.enum(["speaker-notes", "footnote", "none"]);

const reasoningEffortSchema = z.enum([
  "none",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

export const generationReasoningSchema = z.union([
  reasoningEffortSchema,
  z
    .object({
      effort: reasoningEffortSchema.default("medium"),
      mode: z.enum(["standard", "pro"]).default("standard"),
    })
    .strict(),
]);

export const generationDensitySchema = z.enum(["airy", "balanced", "dense"]);

export const generationStoryArcStepSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(120),
    purpose: z.string().trim().min(1).max(500),
  })
  .strict();

export const providerConfigSchema = z
  .object(providerSettingsShape)
  .strict()
  .optional();

export const generateRequestSchema = z
  .object({
    topic: z.string().trim().min(2).max(160),
    audience: z.string().trim().min(1).max(160).default("通用受众"),
    scenario: z.string().trim().min(1).max(160).optional(),
    objective: z.string().trim().min(1).max(500).optional(),
    desiredOutcome: z.string().trim().min(1).max(500).optional(),
    durationMinutes: z.coerce.number().int().min(1).max(480).optional(),
    tone: z.string().trim().min(1).max(240).optional(),
    density: generationDensitySchema.optional(),
    includeSpeakerNotes: z.boolean().optional(),
    storyArc: z.array(generationStoryArcStepSchema).min(1).max(20).optional(),
    pageCount: z.coerce.number().int().min(3).max(40).default(10),
    language: z.enum(["zh", "en", "zh-CN", "en-US"]).default("zh"),
    theme: z.string().trim().min(1).max(120).optional(),
    profileId: generationProfileIdSchema.optional(),
    imageStrategy: imageStrategySchema.optional(),
    sourcePolicy: sourcePolicySchema.optional(),
    citationPolicy: citationPolicySchema.optional(),
    qaThreshold: z.coerce.number().int().min(60).max(100).optional(),
    customInstructions: z.string().trim().max(8_000).optional(),
    sourceContext: z.string().trim().max(20_000).optional(),
    sourceNames: z.array(z.string().trim().min(1).max(180)).max(6).optional(),
    reasoning: generationReasoningSchema.optional(),
    ...providerSettingsShape,
    provider: z
      .union([
        providerTypeSchema,
        z
          .object({
            type: providerTypeSchema,
            ...providerSettingsShape,
          })
          .strict(),
      ])
      .default("local"),
    providerConfig: providerConfigSchema,
  })
  .strict();

export type DeckSlide = z.infer<typeof deckSlideSchema>;
export type DeckSpec = z.infer<typeof DeckSpecSchema>;
export type ProviderType = z.infer<typeof providerTypeSchema>;
export type GenerateRequest = z.infer<typeof generateRequestSchema>;

// Kept explicit so this can be sent to providers without coupling runtime output
// validation to a schema-conversion package.
export const deckSpecJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    title: { type: "string", minLength: 1, maxLength: 160 },
    subtitle: { type: ["string", "null"], maxLength: 240 },
    audience: { type: ["string", "null"], maxLength: 160 },
    language: { type: "string", enum: ["zh", "en"] },
    theme: { type: ["string", "null"], maxLength: 120 },
    story: {
      type: "object",
      additionalProperties: false,
      properties: {
        arc: {
          type: "string",
          enum: [
            "situation-complication-resolution",
            "why-what-how-now",
            "problem-evidence-option-choice",
            "claim-proof-implication",
            "past-present-future",
          ],
        },
        centralClaim: { type: "string", minLength: 1, maxLength: 320 },
        audienceBeliefBefore: { type: "string", minLength: 1, maxLength: 320 },
        audienceBeliefAfter: { type: "string", minLength: 1, maxLength: 320 },
        strongestEvidence: { type: "string", minLength: 1, maxLength: 500 },
        mainObjection: { type: "string", minLength: 1, maxLength: 500 },
      },
      required: [
        "arc",
        "centralClaim",
        "audienceBeliefBefore",
        "audienceBeliefAfter",
        "strongestEvidence",
        "mainObjection",
      ],
    },
    slides: {
      type: "array",
      minItems: 1,
      maxItems: 40,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string", minLength: 1, maxLength: 80 },
          type: {
            type: "string",
            enum: ["cover", "section", "content", "data", "quote", "closing"],
          },
          title: { type: "string", minLength: 1, maxLength: 160 },
          subtitle: { type: ["string", "null"], maxLength: 240 },
          content: {
            type: "array",
            maxItems: 8,
            items: { type: "string", minLength: 1, maxLength: 320 },
          },
          notes: { type: ["string", "null"], maxLength: 2_000 },
          visualHint: { type: ["string", "null"], maxLength: 320 },
          purpose: { type: "string", minLength: 1, maxLength: 500 },
          takeawayHeadline: { type: "string", minLength: 1, maxLength: 160 },
          layoutIntent: {
            type: "string",
            enum: [
              "cover-hero",
              "section-break",
              "statement",
              "process",
              "timeline",
              "comparison",
              "relationship",
              "matrix",
              "metrics",
              "chart",
              "table",
              "quote",
              "image-led",
              "closing-action",
            ],
          },
          density: { type: "string", enum: ["airy", "balanced", "dense"] },
          visualPlan: {
            type: "object",
            additionalProperties: false,
            properties: {
              kind: {
                type: "string",
                enum: [
                  "hero",
                  "process",
                  "timeline",
                  "comparison",
                  "relationship",
                  "matrix",
                  "metrics",
                  "chart",
                  "table",
                  "quote",
                  "image",
                  "diagram",
                  "typography",
                ],
              },
              composition: { type: "string", minLength: 1, maxLength: 500 },
              focalPoint: { type: "string", minLength: 1, maxLength: 200 },
              supportingElements: {
                type: "array",
                maxItems: 5,
                items: { type: "string", minLength: 1, maxLength: 160 },
              },
              dataPolicy: {
                type: "string",
                enum: ["supplied-only", "qualitative-only", "verify-before-use"],
              },
            },
            required: [
              "kind",
              "composition",
              "focalPoint",
              "supportingElements",
              "dataPolicy",
            ],
          },
          assetBrief: {
            anyOf: [
              {
                type: "object",
                additionalProperties: false,
                properties: {
                  kind: {
                    type: "string",
                    enum: ["none", "image", "illustration", "icon", "screenshot", "logo"],
                  },
                  description: { type: "string", minLength: 1, maxLength: 500 },
                  purpose: { type: "string", minLength: 1, maxLength: 240 },
                  placement: { type: "string", minLength: 1, maxLength: 240 },
                  sourcePreference: {
                    type: "string",
                    enum: ["provided", "generate", "licensed-stock", "none"],
                  },
                  altText: { type: "string", minLength: 1, maxLength: 320 },
                },
                required: [
                  "kind",
                  "description",
                  "purpose",
                  "placement",
                  "sourcePreference",
                  "altText",
                ],
              },
              { type: "null" },
            ],
          },
          metric: {
            anyOf: [
              {
                type: "object",
                additionalProperties: false,
                properties: {
                  value: { type: "string", minLength: 1, maxLength: 80 },
                  label: { type: "string", minLength: 1, maxLength: 120 },
                  change: { type: ["string", "null"], maxLength: 80 },
                  trend: { type: ["string", "null"], enum: ["up", "down", "neutral", null] },
                },
                required: ["value", "label", "change", "trend"],
              },
              { type: "null" },
            ],
          },
          metrics: {
            anyOf: [
              {
                type: "array",
                minItems: 2,
                maxItems: 6,
                items: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    value: { type: "string", minLength: 1, maxLength: 80 },
                    label: { type: "string", minLength: 1, maxLength: 120 },
                    change: { type: ["string", "null"], maxLength: 80 },
                    trend: { type: ["string", "null"], enum: ["up", "down", "neutral", null] },
                  },
                  required: ["value", "label", "change", "trend"],
                },
              },
              { type: "null" },
            ],
          },
          chart: {
            anyOf: [
              {
                type: "object",
                additionalProperties: false,
                properties: {
                  type: { type: ["string", "null"], enum: ["bar", "column", "line", "pie", "doughnut", null] },
                  categories: {
                    type: "array",
                    minItems: 1,
                    maxItems: 12,
                    items: { type: "string", minLength: 1, maxLength: 80 },
                  },
                  series: {
                    type: "array",
                    minItems: 1,
                    maxItems: 6,
                    items: {
                      type: "object",
                      additionalProperties: false,
                      properties: {
                        name: { type: "string", minLength: 1, maxLength: 120 },
                        values: {
                          type: "array",
                          minItems: 1,
                          maxItems: 12,
                          items: { type: "number" },
                        },
                      },
                      required: ["name", "values"],
                    },
                  },
                  valueSuffix: { type: ["string", "null"], maxLength: 20 },
                  showLegend: { type: ["boolean", "null"] },
                },
                required: ["type", "categories", "series", "valueSuffix", "showLegend"],
              },
              { type: "null" },
            ],
          },
          columns: {
            anyOf: [
              {
                type: "array",
                minItems: 2,
                maxItems: 6,
                items: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    title: { type: "string", minLength: 1, maxLength: 120 },
                    body: { type: ["string", "null"], maxLength: 500 },
                    bullets: {
                      anyOf: [
                        {
                          type: "array",
                          maxItems: 5,
                          items: { type: "string", minLength: 1, maxLength: 240 },
                        },
                        { type: "null" },
                      ],
                    },
                  },
                  required: ["title", "body", "bullets"],
                },
              },
              { type: "null" },
            ],
          },
          insight: { type: ["string", "null"], maxLength: 320 },
          evidenceStatus: {
            type: ["string", "null"],
            enum: ["supplied", "verified", "placeholder", null],
          },
        },
        required: [
          "id",
          "type",
          "title",
          "subtitle",
          "content",
          "notes",
          "visualHint",
          "purpose",
          "takeawayHeadline",
          "layoutIntent",
          "density",
          "visualPlan",
          "assetBrief",
          "metric",
          "metrics",
          "chart",
          "columns",
          "insight",
          "evidenceStatus",
        ],
      },
    },
  },
  required: ["title", "subtitle", "audience", "language", "theme", "story", "slides"],
} as const;

function textValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function inferLayoutIntent(slide: Record<string, unknown>): z.infer<typeof deckLayoutIntentSchema> {
  const type = textValue(slide.type);
  const hint = `${textValue(slide.visualHint) ?? ""} ${textValue(slide.title) ?? ""}`.toLocaleLowerCase();
  if (type === "cover") return "cover-hero";
  if (type === "section") return "section-break";
  if (type === "quote") return "quote";
  if (type === "closing") return "closing-action";
  if (/timeline|roadmap|milestone|时间线|路线图|阶段/u.test(hint)) return "timeline";
  if (/comparison|versus|\bvs\b|对比|比较/u.test(hint)) return "comparison";
  if (/process|flow|流程|步骤|闭环/u.test(hint)) return "process";
  if (/matrix|矩阵|象限/u.test(hint)) return "matrix";
  if (/table|表格/u.test(hint)) return "table";
  if (/chart|趋势|柱状|折线|图表/u.test(hint)) return "chart";
  if (/metric|kpi|指标|仪表盘/u.test(hint) || type === "data") return "metrics";
  if (/image|photo|photograph|图片|照片|主视觉/u.test(hint)) return "image-led";
  if (/relationship|network|关系|关联/u.test(hint)) return "relationship";
  return "statement";
}

function visualKindForLayout(
  layout: z.infer<typeof deckLayoutIntentSchema>,
): z.infer<typeof deckVisualKindSchema> {
  if (layout === "cover-hero") return "hero";
  if (layout === "section-break" || layout === "statement" || layout === "closing-action") return "typography";
  if (layout === "image-led") return "image";
  return layout;
}

function legacyStoryFallback(deck: Record<string, unknown>): z.infer<typeof deckStorySchema> {
  const english = deck.language === "en";
  const title = textValue(deck.title) ?? (english ? "the topic" : "该主题");
  const audience = textValue(deck.audience) ?? (english ? "the audience" : "受众");
  return {
    arc: "situation-complication-resolution",
    centralClaim: english
      ? `${title} requires a focused decision and an executable next step.`
      : `${title}需要形成清晰判断并落实为可执行的下一步。`,
    audienceBeliefBefore: english
      ? `${audience} needs a shared view of the context and trade-offs.`
      : `${audience}尚需对背景与关键取舍形成共同判断。`,
    audienceBeliefAfter: english
      ? `${audience} can make the requested decision and name the next owner.`
      : `${audience}能够作出所需决策并明确下一步责任人。`,
    strongestEvidence: english
      ? "Evidence required: use only supplied material or subsequently verified sources."
      : "待补证据：仅使用用户提供的资料或后续核验通过的来源。",
    mainObjection: english
      ? "The recommendation must show that execution risk and dependencies are controlled."
      : "方案需要证明执行风险与关键依赖处于可控范围。",
  };
}

export function normalizeDeckSpecForValidation(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;

  const deck = value as Record<string, unknown>;
  const omitNull = (record: Record<string, unknown>, key: string) => {
    if (record[key] === null) delete record[key];
  };

  const normalized = structuredClone(deck);
  omitNull(normalized, "subtitle");
  omitNull(normalized, "audience");
  omitNull(normalized, "theme");
  if (normalized.story === null || normalized.story === undefined) {
    normalized.story = legacyStoryFallback(normalized);
  }

  if (Array.isArray(normalized.slides)) {
    normalized.slides = normalized.slides.map((rawSlide) => {
      if (!rawSlide || typeof rawSlide !== "object" || Array.isArray(rawSlide)) {
        return rawSlide;
      }
      const slide = { ...(rawSlide as Record<string, unknown>) };
      omitNull(slide, "subtitle");
      omitNull(slide, "notes");
      omitNull(slide, "visualHint");
      omitNull(slide, "metric");
      omitNull(slide, "assetBrief");
      omitNull(slide, "metrics");
      omitNull(slide, "chart");
      omitNull(slide, "columns");
      omitNull(slide, "insight");
      omitNull(slide, "evidenceStatus");
      if (slide.metric && typeof slide.metric === "object" && !Array.isArray(slide.metric)) {
        omitNull(slide.metric as Record<string, unknown>, "change");
        omitNull(slide.metric as Record<string, unknown>, "trend");
      }
      if (Array.isArray(slide.metrics)) {
        slide.metrics = slide.metrics.map((rawMetric) => {
          if (!rawMetric || typeof rawMetric !== "object" || Array.isArray(rawMetric)) return rawMetric;
          const metric = { ...(rawMetric as Record<string, unknown>) };
          omitNull(metric, "change");
          omitNull(metric, "trend");
          return metric;
        });
      }
      if (slide.chart && typeof slide.chart === "object" && !Array.isArray(slide.chart)) {
        const chart = { ...(slide.chart as Record<string, unknown>) };
        omitNull(chart, "type");
        omitNull(chart, "valueSuffix");
        omitNull(chart, "showLegend");
        slide.chart = chart;
      }
      if (Array.isArray(slide.columns)) {
        slide.columns = slide.columns.map((rawColumn) => {
          if (!rawColumn || typeof rawColumn !== "object" || Array.isArray(rawColumn)) return rawColumn;
          const column = { ...(rawColumn as Record<string, unknown>) };
          omitNull(column, "body");
          omitNull(column, "bullets");
          return column;
        });
      }

      const english = normalized.language === "en";
      const title = textValue(slide.title) ?? (english ? "Untitled slide" : "未命名页面");
      const type = textValue(slide.type);
      const content = Array.isArray(slide.content)
        ? slide.content.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
        : [];
      const layoutIntent = slide.layoutIntent ?? inferLayoutIntent(slide);
      if (slide.purpose === null || slide.purpose === undefined) {
        slide.purpose =
          type === "cover"
            ? english
              ? "Frame the topic, relevance, and intended audience outcome."
              : "建立主题、讨论价值与受众预期结果。"
            : type === "closing"
              ? english
                ? "Convert the argument into one explicit decision or next action."
                : "把全篇论证收束为一个明确决策或下一步行动。"
              : english
                ? `Make the audience understand why “${title}” matters to the decision.`
                : `让受众理解“${title}”为何影响当前决策。`;
      }
      if (slide.takeawayHeadline === null || slide.takeawayHeadline === undefined) {
        slide.takeawayHeadline = title;
      }
      if (slide.layoutIntent === null || slide.layoutIntent === undefined) {
        slide.layoutIntent = layoutIntent;
      }
      if (slide.density === null || slide.density === undefined) {
        slide.density = content.length <= 2 ? "airy" : content.length >= 5 ? "dense" : "balanced";
      }
      if (slide.visualPlan === null || slide.visualPlan === undefined) {
        const composition =
          textValue(slide.visualHint) ??
          (english
            ? `Use a ${String(layoutIntent).replaceAll("-", " ")} composition with one dominant focal point.`
            : `采用${String(layoutIntent)}构图，并只保留一个主视觉焦点。`);
        slide.visualPlan = {
          kind: visualKindForLayout(layoutIntent as z.infer<typeof deckLayoutIntentSchema>),
          composition,
          focalPoint: title,
          supportingElements: content.slice(0, 5).map((item) => item.slice(0, 160)),
          dataPolicy:
            type === "data" || layoutIntent === "chart" || layoutIntent === "metrics"
              ? "supplied-only"
              : "qualitative-only",
        };
      }
      if (slide.assetBrief === null || slide.assetBrief === undefined) {
        slide.assetBrief = {
          kind: "none",
          description: english
            ? "Use editable native text and shapes; no external asset is required by the legacy deck."
            : "使用可编辑的原生文字与形状；旧版文稿未要求外部素材。",
          purpose: english
            ? "Preserve editability without implying an asset was generated."
            : "保持可编辑性，且不暗示已生成外部素材。",
          placement: english ? "Follow the primary content grid." : "遵循页面主内容网格。",
          sourcePreference: "none",
          altText: english
            ? `Editable composition supporting: ${title}`
            : `用于支持“${title}”的可编辑构图`,
        };
      }
      if (slide.evidenceStatus === null || slide.evidenceStatus === undefined) {
        slide.evidenceStatus = "placeholder";
      }
      if (!textValue(slide.visualHint) && slide.visualPlan && typeof slide.visualPlan === "object") {
        const plan = slide.visualPlan as Record<string, unknown>;
        const composition = textValue(plan.composition);
        if (composition) slide.visualHint = composition.slice(0, 320);
      }
      return slide;
    });
  }

  return normalized;
}
