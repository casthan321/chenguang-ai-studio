import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createStudioDocument } from "../lib/studio-core.ts";
import {
  applyStyleProfileToTemplate,
  buildTemplateStyleEvidence,
  createDescriptionStyleProfile,
  createLocalExtractedStyleProfile,
  descriptionEvidence,
  mergeAiTemplateStyleDraft,
  sanitizeTemplateStyleEvidence,
} from "../lib/template-style-intelligence.ts";
import { importPptxDocument } from "../lib/pptx-document-import.ts";
import { BUILT_IN_TEMPLATES } from "../lib/templates.ts";
import { createRealisticTemplateFixture } from "./helpers/realistic-template-fixture.mjs";

test("PPTX style evidence is bounded, style-only and provenance-aware", async () => {
  const fixture = await createRealisticTemplateFixture();
  const imported = await importPptxDocument(fixture.file);
  const evidence = buildTemplateStyleEvidence(
    imported.templateResult,
    imported.document,
  );
  const serialized = JSON.stringify(evidence);

  assert.equal(evidence.source, "pptx");
  assert.ok(evidence.observedColors.includes("C4475D"));
  assert.ok(evidence.observedFonts.includes("Fixture Display A"));
  assert.ok(evidence.items.some((item) => item.category === "spacing"));
  assert.ok(evidence.items.some((item) => item.category === "image"));
  assert.ok(evidence.items.some((item) => item.category === "chart"));
  assert.ok(evidence.items.some((item) => item.category === "asset"));
  assert.equal(serialized.includes("data:image"), false);
  assert.equal(serialized.includes("PK\u0003\u0004"), false);
  for (const sentinel of fixture.sourceOnlyText) {
    assert.equal(
      serialized.includes(sentinel),
      false,
      `style-only AI evidence leaked source content: ${sentinel}`,
    );
  }
  const sanitized = sanitizeTemplateStyleEvidence({
    ...evidence,
    limitations: [...evidence.limitations, "x".repeat(2_000)],
  });
  assert.ok(sanitized.limitations.every((item) => item.length <= 300));
  assert.deepEqual(sanitized.pageSize, evidence.pageSize);
});

test("AI extraction suggestions cannot invent unobserved colors, fonts or assets", async () => {
  const fixture = await createRealisticTemplateFixture();
  const imported = await importPptxDocument(fixture.file);
  const evidence = buildTemplateStyleEvidence(
    imported.templateResult,
    imported.document,
  );
  const base = createLocalExtractedStyleProfile(
    imported.templateResult,
    evidence,
  );
  const merged = mergeAiTemplateStyleDraft(
    base,
    {
      name: "AI interpreted system",
      palette: {
        primary: "ABCDEF",
        secondary: evidence.observedColors[1],
      },
      typography: {
        headingFont: "Imaginary Proprietary Font",
        bodyFont: evidence.observedFonts[1],
        bodySize: 8,
      },
      geometry: { safeMargin: 99, cornerRadius: -4 },
      chartColors: ["123456", evidence.observedColors[0]],
      rules: ["Use observed visual grammar"],
    },
    evidence,
    "deepseek",
    "flash",
  );

  assert.equal(merged.provenance, "ai-suggested");
  assert.equal(merged.palette.primary, base.palette.primary);
  assert.equal(merged.palette.secondary, evidence.observedColors[1]);
  assert.equal(merged.typography.headingFont, base.typography.headingFont);
  assert.equal(merged.typography.bodyFont, evidence.observedFonts[1]);
  assert.equal(merged.typography.bodySize, 14);
  assert.equal(merged.geometry.safeMargin, 2);
  assert.equal(merged.geometry.cornerRadius, 0);
  assert.equal(merged.chartColors[0], base.chartColors[0]);
  assert.deepEqual(merged.reusableAssetRefs, base.reusableAssetRefs);
});

test("description creates a complete editable style system and material visual furniture", () => {
  const description = "现代深色科技发布会模板，强调大图、图表和未来感";
  const profile = createDescriptionStyleProfile(
    description,
    BUILT_IN_TEMPLATES[0],
  );
  const evidence = descriptionEvidence(description);
  const template = applyStyleProfileToTemplate(
    BUILT_IN_TEMPLATES[0],
    profile,
    { id: "personal-ai-tech", userConfirmed: true },
  );
  const document = createStudioDocument(
    {
      title: "Style system acceptance",
      slides: [
        { id: "cover", type: "cover", title: "Visible style" },
        { id: "content", type: "content", title: "Editable content", content: ["One", "Two"] },
        { id: "close", type: "closing", title: "Next" },
      ],
    },
    template,
  );

  assert.equal(evidence.source, "description");
  assert.equal(profile.palette.background, "080B16");
  assert.equal(template.studioDesignSystem.styleProfile.provenance, "user");
  assert.equal(document.theme.metadata.styleProfileVersion, "1.0");
  assert.ok(
    document.theme.masters[0].elements.some(
      (element) => element.name === "风格强调线" && element.type === "shape",
    ),
    "style profile should create visual template furniture, not only text tokens",
  );
  assert.ok(
    document.theme.layouts.every((layout) =>
      layout.regions.some((region) => region.textStyle?.fontFamily),
    ),
  );
});

test("AI template route and foolproof UI expose explicit privacy and confirmation contracts", async () => {
  const [route, workbench, creator, app] = await Promise.all([
    readFile(new URL("../app/api/templates/style/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/TemplateImportWorkbench.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/AiTemplateWorkbench.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/ChenguangApp.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(route, /sanitizeTemplateStyleEvidence/);
  assert.match(route, /attempts:\s*1/);
  assert.match(route, /redirect:\s*"manual"/);
  assert.match(route, /DeepSeek 模式只连接官方 api\.deepseek\.com/);
  assert.match(route, /original PPTX, slide text,[\s\S]*speaker notes, media binaries or data URLs/);
  assert.match(workbench, /TemplateStyleProfileEditor/);
  assert.match(workbench, /一键确认并保存风格模板/);
  assert.match(workbench, /高级核对：母版、版式与证据/);
  assert.match(creator, /一句话生成模板/);
  assert.match(creator, /AI 只收到颜色、字体、几何和对象计数等安全证据/);
  assert.match(creator, /确认并保存个人模板/);
  assert.match(app, /AiTemplateCreator/);
  assert.match(app, /onTemplateCreated=\{handleAiTemplateCreated\}/);
  assert.match(app, /provider=\{provider\}/);
});
