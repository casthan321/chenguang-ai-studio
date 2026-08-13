import assert from "node:assert/strict";
import test from "node:test";

async function importTypeScriptModule(relativePath) {
  return import(new URL(relativePath, import.meta.url));
}

function blockElements(slide) {
  return slide.sections.flatMap((section) =>
    section.blocks.flatMap((block) => block.elements),
  );
}

function updateElement(slide, predicate, update) {
  const nested = blockElements(slide).find(predicate);
  assert.ok(nested, `expected an editable element on ${slide.id}`);
  update(nested);
  const flattened = slide.elements.find((element) => element.id === nested.id);
  if (flattened && flattened !== nested) update(flattened);
  return nested;
}

test("commercial release QA blocks missing evidence, leaked scaffolding, unsafe type and rendered title overflow", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const { DEFAULT_TEMPLATE } = await importTypeScriptModule("../lib/templates.ts");
  const deck = {
    title: "Commercial QA",
    language: "zh-CN",
    slides: [
      { id: "cover", type: "cover", title: "商业发布质量门禁", subtitle: "每一页都必须经得起交付" },
      { id: "data-without-evidence", type: "data", title: "经营结果", content: ["本页用于展示经营结果"] },
      { id: "narrow-title", type: "content", title: "增长来自更清晰的产品价值、渠道执行与客户成功协同", content: ["明确优先级", "统一行动"] },
      { id: "small-copy", type: "content", title: "行动必须落实到负责人", content: ["建立周度复盘", "确认关键里程碑"] },
      { id: "timeline", type: "content", title: "实施路线图", visualHint: "timeline", content: ["第一阶段：验证", "第二阶段：扩展", "第三阶段：固化"] },
    ],
  };
  const document = studio.createStudioDocument(deck, structuredClone(DEFAULT_TEMPLATE));
  // The composer correctly retypes qualitative provider output to `content`.
  // Simulate a later AI/editor operation that incorrectly marks it as data so
  // the final release gate still protects the export boundary.
  document.slides[1].type = "data";

  updateElement(
    document.slides[1],
    (element) =>
      element.role === "body" &&
      (element.type === "text" || (element.type === "shape" && element.textStyle)),
    (element) => {
      if (element.type === "text" || element.type === "shape") {
        element.text = "视觉提示：把结果写成一段说明";
      }
    },
  );
  updateElement(
    document.slides[2],
    (element) => element.role === "slide-title" && element.type === "text",
    (element) => {
      element.text = "增长来自更清晰的产品价值、渠道执行与客户成功协同";
      element.frame = { x: 0.1, y: 0.45, width: 3.1, height: 0.48 };
      element.textStyle.fontSize = 36;
      element.textStyle.lineHeight = 1.12;
      element.textStyle.maxLines = 2;
    },
  );
  // Put a visible semantic object in the title's rendered wrap path. The
  // commercial composer may otherwise place every body object in the right
  // column, which creates overflow but no actual object intersection. This
  // fixture deliberately exercises the stronger release-gate guarantee:
  // PowerPoint's estimated title bounds must collide with and identify the
  // next content object.
  updateElement(
    document.slides[2],
    (element) => element.role === "body" && element.opacity > 0.05,
    (element) => {
      element.frame = { x: 0.15, y: 1.05, width: 3, height: 0.9 };
    },
  );
  updateElement(
    document.slides[3],
    (element) =>
      element.role === "body" &&
      (element.type === "text" || (element.type === "shape" && element.textStyle)),
    (element) => {
      element.frame.x = 0.1;
      element.textStyle.fontSize = 17;
    },
  );
  for (const slide of document.slides.slice(1, 4)) {
    updateElement(
      slide,
      (element) =>
        element.role === "slide-title" || element.role === "deck-title",
      (element) => {
        element.metadata = {
          ...(element.metadata ?? {}),
          commercialSilhouette: "left-heavy",
        };
      },
    );
  }
  const insertedTimeline = {
    id: "qa-native-timeline",
    name: "Native timeline inserted in the editor",
    type: "timeline",
    frame: { x: 1, y: 2.2, width: 10.8, height: 2.5 },
    rotation: 0,
    zIndex: 60,
    locked: false,
    visible: true,
    opacity: 1,
    role: "body",
    altText: "Three implementation phases",
    direction: "horizontal",
    items: [
      { id: "phase-1", label: "Validate", status: "current" },
      { id: "phase-2", label: "Scale", status: "future" },
      { id: "phase-3", label: "Standardize", status: "future" },
    ],
  };
  document.slides[4].sections[0].blocks[0].elements.push(insertedTimeline);
  document.slides[4].elements.push(insertedTimeline);

  const report = studio.runStudioQa(document);
  const byCode = (code) => report.issues.filter((item) => item.code === code);
  for (const code of [
    "DATA_VISUAL_MISSING",
    "PRODUCTION_COPY_LEAK",
    "TEXT_FRAME_TOO_SHORT",
    "FONT_TOO_SMALL",
    "SAFE_AREA",
  ]) {
    assert.ok(
      byCode(code).some((item) => item.severity === "error"),
      `expected blocking ${code}`,
    );
  }
  assert.ok(
    byCode("TEXT_TOO_DENSE").some(
      (item) =>
        item.slideId === "narrow-title" &&
        Number(item.details?.estimatedLineCount) > Number(item.details?.maxLines),
    ),
    "estimated wrapping must enforce the declared maxLines",
  );
  assert.ok(
    byCode("OVERLAP_RISK").some(
      (item) => item.details?.estimatedTextOverflow === true,
    ),
    "wrapped title bounds must participate in semantic overlap detection",
  );
  assert.ok(
    byCode("REPEATED_COMPOSITION").some(
      (item) => item.details?.consecutiveSlides === 3,
    ),
  );
  assert.ok(
    byCode("FONT_TOO_SMALL").some(
      (item) => item.details?.renderer === "native-timeline",
    ),
    "timeline export typography must be included in the commercial gate",
  );
  assert.equal(report.passed, false);
});

test("uploaded and custom template documents keep compatibility QA without commercial false blockers", async () => {
  const studio = await importTypeScriptModule("../lib/studio-core.ts");
  const { DEFAULT_TEMPLATE } = await importTypeScriptModule("../lib/templates.ts");
  const variants = [
    {
      ...structuredClone(DEFAULT_TEMPLATE),
      id: "uploaded-template",
      source: { kind: "uploaded", fileName: "source.pptx" },
    },
    {
      ...structuredClone(DEFAULT_TEMPLATE),
      id: "custom-template",
      style: "custom",
      source: { kind: "built-in" },
    },
  ];
  for (const template of variants) {
    const document = studio.createStudioDocument(
      {
        title: "Compatibility QA",
        language: "en",
        slides: [
          {
            id: `data-${template.id}`,
            type: "data",
            title: "Qualitative evidence",
            content: ["This slide is used to explain the evidence"],
          },
        ],
      },
      template,
    );
    updateElement(
      document.slides[0],
      (element) => element.role === "slide-title" && element.type === "text",
      (element) => {
        element.frame = { x: 0.1, y: 0.1, width: 3, height: 0.1 };
      },
    );
    const report = studio.runStudioQa(document);
    const codes = new Set(report.issues.map((item) => item.code));
    assert.equal(codes.has("DATA_VISUAL_MISSING"), false, template.id);
    assert.equal(codes.has("PRODUCTION_COPY_LEAK"), false, template.id);
    assert.equal(codes.has("REPEATED_COMPOSITION"), false, template.id);
    assert.ok(
      report.issues.some(
        (item) =>
          item.code === "TEXT_FRAME_TOO_SHORT" && item.severity === "warning",
      ),
      `${template.id} should receive guidance, not a commercial export blocker`,
    );
    assert.equal(
      report.issues.some(
        (item) => item.code === "SAFE_AREA" && item.severity === "error",
      ),
      false,
      template.id,
    );
  }
});
