import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import JSZip from "jszip";

import { generateRequestSchema } from "../lib/ai-schema.ts";
import { runLocalGenerationPipeline } from "../lib/generation-pipeline.ts";
import { createStudioDocument, runStudioQa } from "../lib/studio-core.ts";
import { exportStudioPptxBlob } from "../lib/studio-presentation.ts";
import { BUILT_IN_TEMPLATES } from "../lib/templates.ts";
import { hydratePremiumMedia } from "../lib/visual-composer.ts";

function localRequest() {
  return generateRequestSchema.parse({
    topic: "AI 产品从试点走向规模化",
    audience: "管理层",
    objective: "形成可执行的推广路径",
    desiredOutcome: "确认下一阶段行动与责任边界",
    pageCount: 10,
    language: "zh",
    profileId: "professional",
    provider: "local",
  });
}

function composedElements(document) {
  return document.slides.flatMap((slide) =>
    slide.elements.filter((element) => element.metadata?.visualComposer === true),
  );
}

function profileSignature(document) {
  return [...new Set(
    composedElements(document).map((element) =>
      [
        element.type,
        element.type === "shape" ? element.shape : "",
        element.type === "timeline" ? element.direction : "",
        element.style?.stroke?.dash ?? "",
      ].join(":"),
    ),
  )]
    .sort()
    .join("|");
}

test("local generation becomes a QA-safe editable visual deck in every built-in template", async () => {
  const generated = runLocalGenerationPipeline(localRequest());
  const signatures = new Set();

  for (const template of BUILT_IN_TEMPLATES) {
    const document = createStudioDocument(generated.deck, template);
    const elements = composedElements(document);
    const types = new Set(elements.map((element) => element.type));
    assert.equal(
      document.theme.metadata?.visualProfile,
      template.style,
      `${template.id} should select its own structural profile`,
    );
    for (const required of ["shape", "icon", "timeline"]) {
      assert.ok(types.has(required), `${template.id} should contain native ${required} objects`);
    }
    assert.ok(
      elements.every((element) =>
        element.type === "timeline" ||
        element.role === "decorative" ||
        Boolean(element.tokenBindings),
      ),
      `${template.id} visual objects should bind to template tokens`,
    );
    const report = runStudioQa(document);
    const blockers = report.issues.filter((issue) =>
      ["OUT_OF_BOUNDS", "OVERLAP_RISK", "TEXT_TOO_DENSE"].includes(issue.code),
    );
    assert.deepEqual(
      blockers.map((issue) => ({ code: issue.code, slideId: issue.slideId, elementId: issue.elementId })),
      [],
      `${template.id} should pass representative layout QA`,
    );
    const blob = await exportStudioPptxBlob(document);
    assert.ok(blob.size > 20_000, `${template.id} should export an editable PPTX`);
    signatures.add(profileSignature(document));
  }

  assert.equal(
    signatures.size,
    BUILT_IN_TEMPLATES.length,
    "the four built-in templates must differ structurally, not only by color",
  );
});

test("narrative relationships map to native metric, process, comparison, chart, table, quote and brand objects", async () => {
  const deck = {
    title: "可编辑视觉系统验收",
    subtitle: "从叙事关系到原生对象",
    language: "zh-CN",
    slides: [
      {
        id: "visual-cover",
        type: "cover",
        title: "可编辑视觉系统验收",
        subtitle: "每一类视觉都能继续编辑",
        visualHint: "品牌化主视觉与留白",
        notes: "说明验收目标。",
      },
      {
        id: "visual-section",
        type: "section",
        title: "先建立叙事关系",
        subtitle: "再选择表达关系的版式",
        visualHint: "章节过渡",
        notes: "切换到方法部分。",
      },
      {
        id: "visual-process",
        type: "content",
        title: "三个步骤形成交付闭环",
        content: ["输入：确认目标与材料", "设计：组织故事与版式", "交付：检查并导出"],
        visualHint: "三步横向流程时间线",
        notes: "逐步解释流程。",
      },
      {
        id: "visual-comparison",
        type: "content",
        title: "两种方案需要并排比较",
        content: ["人工方式：多次搬运与反复排版", "智能工作台：同一场景内生成、编辑与导出"],
        visualHint: "左右方案对比",
        notes: "强调工作流差异。",
      },
      {
        id: "visual-chart",
        type: "data",
        title: "用户提供的数据保留为原生图表",
        content: ["所有数值均来自用户附件", "不根据普通文案推测序列"],
        chart: {
          type: "column",
          categories: ["规划", "制作", "复核"],
          series: [{ name: "完成度", values: [62, 81, 96] }],
          valueSuffix: "%",
          showLegend: false,
        },
        visualHint: "可编辑柱状图",
        notes: "[Sources] 用户上传的验收数据。",
      },
      {
        id: "visual-table",
        type: "content",
        title: "结构化输入保留为可编辑表格",
        columns: [
          { title: "当前方式", body: "对象分散", bullets: ["复用困难"] },
          { title: "目标方式", body: "对象原生", bullets: ["可以继续编辑"] },
        ],
        visualHint: "表格方式比较",
        notes: "比较两个工作方式。",
      },
      {
        id: "visual-metric",
        type: "data",
        title: "一个关键数值应成为视觉焦点",
        metric: { value: "96%", label: "用户提供的验收完成度" },
        content: ["数值来自用户提供的验收记录"],
        visualHint: "主指标聚焦",
        notes: "[Sources] 用户提供的验收记录。",
      },
      {
        id: "visual-qualitative",
        type: "data",
        title: "没有结构化数据时不伪造图表",
        content: ["先确认事实来源", "再决定是否使用数值图表", "缺少数值时使用定性结构图"],
        visualHint: "定性仪表盘，不预填数值",
        notes: "说明事实安全边界。",
      },
      {
        id: "visual-quote",
        type: "quote",
        title: "一页只承担一个主要任务",
        quote: "版式的价值，是让重要关系更容易理解。",
        quoteAttribution: "演示设计原则",
        visualHint: "编辑式引语页",
        notes: "停顿后再进入结论。",
      },
      {
        id: "visual-closing",
        type: "closing",
        title: "确认下一步并开始执行",
        content: ["确认负责人", "确定首个里程碑", "安排复核时间"],
        callToAction: "从第一项决策开始",
        visualHint: "品牌化行动收束页",
        notes: "推动一个具体承诺。",
      },
    ],
  };

  const document = createStudioDocument(deck, BUILT_IN_TEMPLATES[3]);
  const typeBySlide = new Map(
    document.slides.map((slide) => [slide.id, new Set(slide.elements.map((element) => element.type))]),
  );
  assert.ok(typeBySlide.get("visual-process").has("timeline"));
  assert.ok(typeBySlide.get("visual-comparison").has("shape"));
  assert.ok(typeBySlide.get("visual-chart").has("chart"));
  assert.ok(typeBySlide.get("visual-table").has("table"));
  assert.ok(typeBySlide.get("visual-metric").has("metric"));
  assert.ok(typeBySlide.get("visual-quote").has("quote"));
  assert.ok(typeBySlide.get("visual-cover").has("icon"));
  assert.ok(typeBySlide.get("visual-section").has("shape"));
  assert.ok(typeBySlide.get("visual-closing").has("shape"));

  const qualitative = typeBySlide.get("visual-qualitative");
  assert.equal(qualitative.has("chart"), false, "prose must not be converted into invented chart data");
  assert.equal(qualitative.has("table"), false, "prose must not become a fake data table");
  assert.equal(qualitative.has("metric"), false, "numbers are never inferred from prose");

  const chart = document.slides
    .find((slide) => slide.id === "visual-chart")
    .elements.find((element) => element.type === "chart");
  assert.deepEqual(chart.categories, ["规划", "制作", "复核"]);
  assert.deepEqual(chart.series[0].values, [62, 81, 96]);
  assert.equal(chart.metadata.evidencePolicy, "explicit-data");

  const report = runStudioQa(document);
  const layoutBlockers = report.issues.filter((issue) =>
    ["OUT_OF_BOUNDS", "OVERLAP_RISK", "TEXT_TOO_DENSE", "CHART_DATA_MISMATCH"].includes(issue.code),
  );
  assert.deepEqual(
    layoutBlockers.map((issue) => ({ code: issue.code, slideId: issue.slideId, elementId: issue.elementId })),
    [],
  );

  const blob = await exportStudioPptxBlob(document);
  const zip = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()), { checkCRC32: true });
  const chartFiles = Object.keys(zip.files).filter((name) => /^ppt\/charts\/chart\d+\.xml$/u.test(name));
  assert.ok(chartFiles.length >= 1, "native chart XML should remain in the editable package");
  const slideXml = (
    await Promise.all(
      Object.keys(zip.files)
        .filter((name) => /^ppt\/slides\/slide\d+\.xml$/u.test(name))
        .map((name) => zip.files[name].async("string")),
    )
  ).join("\n");
  assert.match(slideXml, /<a:tbl>/u, "native table markup should remain editable");
  assert.match(slideXml, /visual-timeline/u, "timeline/process components should export as named native editable objects");
});

test("premium cover media is consumed, embedded and never exported as a placeholder", async () => {
  const generated = runLocalGenerationPipeline(localRequest());
  const document = createStudioDocument(generated.deck, BUILT_IN_TEMPLATES[0]);
  const before = document.slides[0].elements.find(
    (element) => element.type === "image" && element.metadata?.premiumBundledMedia === true,
  );
  assert.equal(before?.source, "/premium-media/aurora-cover-v1.png");

  const hydrated = await hydratePremiumMedia(document, {
    fetcher: async (path) => {
      const bytes = await readFile(`public${String(path)}`);
      return new Response(bytes, {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    },
  });
  const premiumImages = hydrated.slides.flatMap((slide) =>
    slide.elements.filter(
      (element) => element.type === "image" && element.metadata?.premiumBundledMedia === true,
    ),
  );
  assert.ok(premiumImages.length >= 2, "cover and section should use the bundled visual sparingly");
  assert.ok(premiumImages.every((element) => element.source?.startsWith("data:image/png;base64,")));
  assert.equal(hydrated.theme.metadata?.premiumMediaHydration, "embedded");
  assert.equal(
    runStudioQa(hydrated).issues.some((issue) => issue.code === "EXTERNAL_IMAGE_NOT_EMBEDDED"),
    false,
  );

  const blob = await exportStudioPptxBlob(hydrated);
  const zip = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()), { checkCRC32: true });
  const mediaParts = Object.keys(zip.files).filter((name) => /^ppt\/media\/image[^/]*\.png$/u.test(name));
  assert.ok(mediaParts.length >= 1, "the generated PPTX must contain a real PNG media part");
  const slideXml = (
    await Promise.all(
      Object.keys(zip.files)
        .filter((name) => /^ppt\/slides\/slide\d+\.xml$/u.test(name))
        .map((name) => zip.files[name].async("string")),
    )
  ).join("\n");
  assert.doesNotMatch(slideXml, /-placeholder(?:-label)?/u);
});
