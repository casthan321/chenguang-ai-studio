import assert from "node:assert/strict";
import test from "node:test";

import {
  commercialGrid,
  paginateCommercialContent,
  planCommercialLayout,
} from "../lib/commercial-layout-system.ts";
import { createStudioDocument } from "../lib/studio-core.ts";
import { BUILT_IN_TEMPLATES } from "../lib/templates.ts";

const canvas = { width: 13.333, height: 7.5 };

test("commercial grid keeps every content frame inside a six-percent safe area", () => {
  const grid = commercialGrid(canvas.width, canvas.height);
  assert.ok(grid.safeX >= canvas.width * 0.05);
  assert.ok(grid.safeY >= canvas.height * 0.05);
  assert.ok(grid.title.x >= grid.safeX);
  assert.ok(grid.content.x >= grid.safeX);
  assert.ok(grid.content.x + grid.content.width <= canvas.width - grid.safeX + 0.001);
  assert.ok(grid.content.y + grid.content.height <= canvas.height - grid.safeY + 0.001);
});

test("dense copy is load-shed instead of shrinking commercial body type", () => {
  const slide = {
    id: "dense",
    type: "content",
    title: "一个页面只保留最有价值的信息",
    content: Array.from({ length: 9 }, (_, index) =>
      `第 ${index + 1} 项：这是一段明显超过商业演示页面合理密度的解释文字，用来验证系统会裁短或移交后续页面，而不是无限缩小字号。`,
    ),
  };
  const plan = planCommercialLayout(slide, 3, canvas, "aurora", []);
  assert.equal(plan.visiblePoints.length, 4);
  assert.equal(plan.omittedPoints.length, 5);
  assert.equal(plan.loadShedding, "omitted-points");
  assert.ok(plan.budget.bodyFontSize >= 18);
  assert.ok(plan.visiblePoints.every((point) => point.length <= plan.budget.maxCharsPerPoint));
  assert.deepEqual(paginateCommercialContent(slide.content, 4).map((page) => page.length), [4, 4, 1]);
});

test("adjacent flexible pages change silhouette after two repeated compositions", () => {
  const base = {
    id: "narrative",
    type: "content",
    title: "同一设计系统也需要视觉节奏",
    content: ["核心结论", "第一项证据", "第二项证据"],
  };
  const first = planCommercialLayout(base, 1, canvas, "editorial", []);
  const second = planCommercialLayout({ ...base, id: "two" }, 3, canvas, "editorial", [first.silhouette]);
  const third = planCommercialLayout(
    { ...base, id: "three" },
    5,
    canvas,
    "editorial",
    [first.silhouette, second.silhouette],
  );
  assert.equal(first.silhouette, "right-heavy");
  assert.equal(second.silhouette, "right-heavy");
  assert.equal(third.silhouette, "left-heavy");
});

test("section pages discard stacked content and ordinary pages use one flat composition", () => {
  const deck = {
    title: "商业版式验收",
    language: "zh-CN",
    slides: [
      {
        id: "section",
        type: "section",
        title: "第二章",
        content: ["只保留这一句过渡陈述", "这句不应继续堆叠", "这句也不应继续堆叠"],
      },
      {
        id: "narrative",
        type: "content",
        title: "主结论与证据形成一个整体",
        content: ["主结论：商业演示需要清晰焦点", "证据一：字号足够", "证据二：层级明确", "证据三：邻页有节奏"],
      },
    ],
  };
  const document = createStudioDocument(deck, BUILT_IN_TEMPLATES[2]);
  const section = document.slides[0];
  const boundSectionContent = section.elements.filter((element) =>
    /^slide\.(?:content|bullets|body)/u.test(element.binding?.path ?? ""),
  );
  assert.equal(boundSectionContent.length, 0);
  const sectionStatements = section.elements.filter(
    (element) => element.metadata?.visualIntent === "section" && element.role === "body",
  );
  assert.equal(sectionStatements.length, 1);

  const narrative = document.slides[1];
  const generatedBody = narrative.elements.filter(
    (element) => element.metadata?.visualIntent === "narrative-split" && element.role === "body",
  );
  assert.ok(generatedBody.length >= 2);
  assert.ok(generatedBody.every((element) => element.style?.fill?.type === "solid" && element.style.fill.opacity === 0));
  const commercialBlock = narrative.sections
    .flatMap((sectionItem) => sectionItem.blocks)
    .find((block) => block.metadata?.commercialLayout === "narrative-split");
  assert.equal(commercialBlock?.metadata?.omittedPointCount, 0);
});

test("qualitative risk prompts use an evidence-safe diagnostic instead of an empty matrix", () => {
  const slide = {
    id: "risk-without-axes",
    type: "data",
    title: "真正的阻力来自根因，而非表面症状",
    content: ["梳理主要阻力", "区分症状与根因", "找到优先撬动点"],
    visualHint: "风险诊断矩阵，不预填数值",
  };
  const plan = planCommercialLayout(slide, 3, canvas, "aurora", []);
  assert.equal(plan.kind, "diagnostic");
  assert.equal(plan.visiblePoints.length, 3);
  const document = createStudioDocument(
    { title: "风险诊断", language: "zh-CN", slides: [slide] },
    BUILT_IN_TEMPLATES[0],
  );
  const elements = document.slides[0].elements;
  assert.ok(elements.some((element) => element.metadata?.visualIntent === "diagnostic"));
  assert.equal(elements.some((element) => element.name.includes("matrix-zone")), false);
});
