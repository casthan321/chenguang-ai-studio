import assert from "node:assert/strict";
import test from "node:test";

import {
  COMPONENT_RECIPES,
  GENERATION_PROFILES,
  LAYOUT_RECIPES,
  SCENE_CATEGORIES,
  STUDIO_CATALOG,
  STUDIO_RECIPES,
  STYLE_FACETS,
  filterStudioCatalog,
  recommendCatalog,
  searchCatalog,
  searchStudioCatalog,
  validateStudioRecipe,
} from "../lib/studio-catalog.ts";
import {
  applyStyleFacetToTemplate,
  BRAND_PRESETS,
  GENERATION_OPTION_DEFINITIONS,
  TEMPLATE_CATALOG_PROFILES,
  resolveTemplatePreset,
} from "../lib/studio-presets.ts";
import { createStudioDocument } from "../lib/studio-core.ts";
import { studioDocumentToTemplate } from "../lib/studio-template.ts";

test("scene taxonomy covers the ten required presentation scenarios", () => {
  const required = [
    "business-proposal",
    "fundraising-pitch",
    "work-report",
    "product-launch",
    "marketing",
    "training",
    "academic-defense",
    "data-report",
    "event-talk",
    "portfolio",
  ];
  assert.deepEqual([...SCENE_CATEGORIES.map((item) => item.slug)].sort(), required.sort());
  for (const scene of SCENE_CATEGORIES) {
    assert.match(scene.name, /[\u3400-\u9fff]/u);
    assert.ok(scene.industries.length > 0);
    assert.ok(scene.audiences.length > 0);
    assert.ok(scene.objectives.length > 0);
    assert.ok(scene.recommendedSlides.min <= scene.recommendedSlides.ideal);
    assert.ok(scene.recommendedSlides.ideal <= scene.recommendedSlides.max);
    assert.ok(scene.recommendedDurationMinutes.min <= scene.recommendedDurationMinutes.ideal);
    assert.ok(scene.recommendedStoryArc.length >= 5);
  }
});

test("catalog IDs and slugs are unique and stable UI aliases are complete", () => {
  assert.equal(new Set(STUDIO_CATALOG.map((item) => item.id)).size, STUDIO_CATALOG.length);
  assert.equal(new Set(STUDIO_CATALOG.map((item) => `${item.kind}:${item.slug}`)).size, STUDIO_CATALOG.length);
  assert.ok(STYLE_FACETS.length >= 8);
  assert.ok(LAYOUT_RECIPES.length >= 15);
  assert.ok(COMPONENT_RECIPES.length >= 2);
  assert.equal(LAYOUT_RECIPES.length + COMPONENT_RECIPES.length, STUDIO_RECIPES.length);
  assert.equal(GENERATION_PROFILES.length, 4);
});

test("search supports Chinese, English and compact or spaced pinyin", () => {
  assert.equal(searchCatalog("融资", { kinds: ["scenario"] })[0]?.item.slug, "fundraising-pitch");
  assert.equal(searchCatalog("fundraising", { kinds: ["scenario"] })[0]?.item.slug, "fundraising-pitch");
  assert.equal(searchCatalog("rongzi", { kinds: ["scenario"] })[0]?.item.slug, "fundraising-pitch");
  assert.equal(searchCatalog("hui bao", { kinds: ["scenario"] })[0]?.item.slug, "work-report");
  assert.equal(searchCatalog("时间线", { kinds: ["recipe"] })[0]?.item.slug, "timeline");
  assert.equal(searchCatalog("system diagram", { kinds: ["recipe"] })[0]?.item.slug, "architecture");
});

test("unified filters combine kind, style facets, accessibility and recipe family", () => {
  const darkAccessible = searchStudioCatalog({
    filters: { kinds: ["template", "brand"], luminosities: ["dark"], accessibleOnly: true },
  });
  assert.ok(darkAccessible.some((result) => result.item.slug === "midnight-stage"));
  assert.ok(darkAccessible.some((result) => result.item.slug === "premium-black"));
  assert.ok(darkAccessible.every((result) => result.item.accessible && result.item.luminosity === "dark"));

  const dataLayouts = filterStudioCatalog({ kinds: ["recipe"], recipeFamilies: ["data"] });
  assert.ok(dataLayouts.some((item) => item.slug === "kpi-dashboard"));
  assert.ok(dataLayouts.some((item) => item.slug === "chart-insight"));
  assert.ok(dataLayouts.every((item) => item.recipeFamily === "data"));
});

test("recommendation raises scene, audience and slide-intent matches with reasons", () => {
  const pitch = recommendCatalog({
    scenarioId: "fundraising-pitch",
    audience: "投资人",
    objective: "融资",
    filters: { kinds: ["template"] },
    limit: 4,
  });
  assert.equal(pitch[0]?.item.slug, "midnight-stage");
  assert.ok(pitch[0]?.reasons.includes("适合当前场景"));
  assert.ok(pitch[0]?.reasons.includes("受众匹配"));

  const process = recommendCatalog({
    scenarioId: "training",
    slideIntent: "解释操作步骤和输入输出流程",
    dataKinds: ["步骤", "方向关系"],
    filters: { kinds: ["recipe"] },
    limit: 6,
  });
  assert.ok(process.some((result) => result.item.slug === "process-flow"));
  const processResult = process.find((result) => result.item.slug === "process-flow");
  assert.ok(processResult?.reasons.includes("内容信号适合此版式"));
});

test("every layout recipe has valid skeleton, constraints and AI selection signals", () => {
  for (const recipe of STUDIO_RECIPES) {
    assert.deepEqual(validateStudioRecipe(recipe), [], recipe.slug);
    assert.ok(recipe.dataRequirements.length > 0);
    assert.ok(recipe.aiSignals.length > 0);
    assert.ok(recipe.constraints.requiredRoles.length > 0);
    assert.ok(recipe.constraints.mustFitWithinSlide);
    assert.ok(recipe.constraints.minimumFontSizePt >= 12);
  }

  const invalid = {
    ...STUDIO_RECIPES[0],
    constraints: { ...STUDIO_RECIPES[0].constraints, requiredRoles: ["missing-role"], minimumFontSizePt: 8 },
  };
  const issues = validateStudioRecipe(invalid);
  assert.ok(issues.some((issue) => issue.path === "constraints.requiredRoles"));
  assert.ok(issues.some((issue) => issue.path === "constraints.minimumFontSizePt"));
});

test("all four built-in templates have variants and can be resolved with a brand preset", () => {
  assert.deepEqual(
    [...TEMPLATE_CATALOG_PROFILES.map((profile) => profile.templateId)].sort(),
    ["aurora-flow", "folio-editorial", "midnight-stage", "signal-blueprint"].sort(),
  );
  assert.ok(TEMPLATE_CATALOG_PROFILES.every((profile) => profile.variants.length >= 3));
  assert.ok(BRAND_PRESETS.length >= 6);

  const resolved = resolveTemplatePreset({
    templateId: "aurora-flow",
    variantId: "sea-glass",
    brandPresetId: "brand.trust-blue",
  });
  assert.ok(resolved);
  assert.equal(resolved.template.palette.primary, "155EEF");
  assert.equal(resolved.template.source.kind, "personal");
  assert.match(resolved.template.name, /海盐/);
  assert.match(resolved.template.name, /可信蓝/);
  assert.equal(resolveTemplatePreset({ templateId: "missing" }), undefined);
});

test("generation profiles expose four quality levels and configurable professional controls", () => {
  assert.deepEqual(
    GENERATION_PROFILES.map((profile) => profile.profileId),
    ["speed", "balanced", "professional", "high-fidelity"],
  );
  assert.ok(GENERATION_PROFILES[0].qaThreshold < GENERATION_PROFILES[3].qaThreshold);
  assert.ok(GENERATION_PROFILES[0].plannerDepth < GENERATION_PROFILES[3].plannerDepth);
  const keys = new Set(GENERATION_OPTION_DEFINITIONS.map((option) => option.key));
  for (const key of ["audience", "scenarioId", "templateVariantId", "imageStrategy", "citationPolicy", "accessibilityLevel", "qaThreshold"]) {
    assert.ok(keys.has(key), key);
  }
});

function relativeLuminance(hex) {
  const channels = hex
    .replace(/^#/u, "")
    .match(/.{2}/gu)
    .map((value) => Number.parseInt(value, 16) / 255)
    .map((value) =>
      value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
    );
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrastRatio(left, right) {
  const [lighter, darker] = [relativeLuminance(left), relativeLuminance(right)].sort(
    (a, b) => b - a,
  );
  return (lighter + 0.05) / (darker + 0.05);
}

test("every style facet applies real accessible tokens while preserving template structure", () => {
  const resolved = resolveTemplatePreset({ templateId: "aurora-flow" });
  assert.ok(resolved);
  const seedDeck = {
    title: "Style proof",
    language: "en",
    slides: [
      {
        id: "cover",
        type: "cover",
        title: "Style proof",
        subtitle: "One template, distinct visual systems",
        content: [],
      },
    ],
  };
  const nativeTemplate = studioDocumentToTemplate(
    createStudioDocument(seedDeck, resolved.template),
  );
  const original = structuredClone(nativeTemplate);
  const styledBySlug = new Map();

  for (const facet of STYLE_FACETS) {
    const styled = applyStyleFacetToTemplate(nativeTemplate, facet.id);
    styledBySlug.set(facet.slug, styled);
    assert.equal(styled.colors.background, styled.palette.background, facet.slug);
    assert.equal(styled.colors.text, styled.palette.text, facet.slug);
    assert.equal(styled.preview.background, styled.palette.background, facet.slug);
    assert.equal(styled.preview.foreground, styled.palette.text, facet.slug);
    assert.ok(
      contrastRatio(styled.palette.text, styled.palette.background) >= 4.5,
      `${facet.slug} text/background must meet WCAG AA`,
    );
    assert.ok(
      contrastRatio(styled.palette.muted, styled.palette.background) >= 4.5,
      `${facet.slug} muted/background must meet WCAG AA`,
    );
    assert.equal(
      styled.studioDesignSystem.theme.colors.background,
      styled.palette.background,
    );
    assert.equal(
      styled.studioDesignSystem.theme.fonts.heading,
      styled.typography.headingFont,
    );
    assert.ok(
      styled.studioDesignSystem.theme.masters.every(
        (master) =>
          master.background?.type === "solid" &&
          master.background.color === styled.palette.background,
      ),
    );
    assert.deepEqual(
      styled.studioDesignSystem.theme.layouts,
      original.studioDesignSystem.theme.layouts,
      "style application must preserve layouts",
    );
    assert.deepEqual(
      styled.studioDesignSystem.theme.components,
      original.studioDesignSystem.theme.components,
      "style application must preserve components",
    );
  }

  const luminous = styledBySlug.get("luminous-modern");
  const cinematic = styledBySlug.get("cinematic-dark");
  assert.notDeepEqual(luminous.palette, cinematic.palette);
  const luminousStudio = createStudioDocument(seedDeck, luminous);
  const cinematicStudio = createStudioDocument(seedDeck, cinematic);
  assert.notEqual(luminousStudio.theme.colors.background, cinematicStudio.theme.colors.background);
  assert.notEqual(luminousStudio.theme.colors.text, cinematicStudio.theme.colors.text);
  assert.deepEqual(nativeTemplate, original, "style application must not mutate the base template");
  assert.throws(
    () => applyStyleFacetToTemplate(nativeTemplate, "style.unknown"),
    /Unknown presentation style facet/u,
  );
});
