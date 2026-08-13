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
  })
  .strict();

export const DeckSpecSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    subtitle: z.string().trim().min(1).max(240).optional(),
    audience: z.string().trim().min(1).max(160).optional(),
    language: z.enum(["zh", "en"]),
    theme: z.string().trim().min(1).max(120).optional(),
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
          metric: {
            anyOf: [
              {
                type: "object",
                additionalProperties: false,
                properties: {
                  value: { type: "string", minLength: 1, maxLength: 80 },
                  label: { type: "string", minLength: 1, maxLength: 120 },
                },
                required: ["value", "label"],
              },
              { type: "null" },
            ],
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
          "metric",
        ],
      },
    },
  },
  required: ["title", "subtitle", "audience", "language", "theme", "slides"],
} as const;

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
      return slide;
    });
  }

  return normalized;
}
