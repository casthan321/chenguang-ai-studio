import assert from "node:assert/strict";
import test from "node:test";

import {
  DeckSpecSchema,
  generateRequestSchema,
  normalizeDeckSpecForValidation,
} from "../lib/ai-schema.ts";
import {
  generationPipelineInstructions,
  runLocalGenerationPipeline,
} from "../lib/generation-pipeline.ts";

function request(overrides = {}) {
  return generateRequestSchema.parse({
    topic: "企业 AI 落地",
    audience: "管理层",
    pageCount: 6,
    language: "zh",
    provider: "local",
    ...overrides,
  });
}

test("legacy DeckSpec is upgraded to the commercial design contract", () => {
  const legacy = {
    title: "AI 战略",
    audience: "管理层",
    language: "zh",
    slides: [
      {
        id: "cover",
        type: "cover",
        title: "AI 战略",
        content: [],
        visualHint: "编辑感封面主视觉",
      },
      {
        id: "plan",
        type: "content",
        title: "三阶段推进可以控制风险",
        content: ["验证高价值场景", "固化质量门禁", "规模化复制"],
        visualHint: "三阶段横向路线图",
      },
      {
        id: "close",
        type: "closing",
        title: "批准试点并明确负责人",
        content: [],
      },
    ],
  };

  const parsed = DeckSpecSchema.parse(normalizeDeckSpecForValidation(legacy));
  assert.equal(parsed.story?.arc, "situation-complication-resolution");
  assert.equal(parsed.slides[1].layoutIntent, "timeline");
  assert.equal(parsed.slides[1].visualPlan?.kind, "timeline");
  assert.equal(parsed.slides[1].takeawayHeadline, parsed.slides[1].title);
  assert.equal(parsed.slides[1].assetBrief?.sourcePreference, "none");
  assert.equal(parsed.slides[1].density, "balanced");
});

test("local fallback builds a story and varied, renderer-ready slide contracts", () => {
  const input = request({
    scenario: "董事会决策",
    objective: "批准一个边界清晰的 AI 试点",
    desiredOutcome: "明确范围、负责人和复盘日期",
    profileId: "professional",
    density: "balanced",
  });
  const { deck, pipeline } = runLocalGenerationPipeline(input);

  assert.equal(deck.story?.arc, "problem-evidence-option-choice");
  assert.equal(deck.slides.length, input.pageCount);
  assert.ok(
    deck.slides.every(
      (slide) =>
        slide.purpose &&
        slide.takeawayHeadline === slide.title &&
        slide.layoutIntent &&
        slide.visualPlan &&
        slide.assetBrief,
    ),
  );
  assert.ok(
    new Set(deck.slides.map((slide) => slide.layoutIntent)).size >= 4,
    "the fallback should vary composition instead of repeating one card grid",
  );
  assert.ok(
    deck.slides
      .flatMap((slide) => slide.content)
      .every((point) => !point.includes("将这一视角直接应用于")),
    "slide bodies must not repeat topic/audience boilerplate",
  );
  const visualStage = pipeline.stages.find((stage) => stage.id === "visual");
  assert.equal(visualStage?.details?.completeDesignContracts, input.pageCount);
});

test("provider instructions prohibit text-only output and fabricated numeric visuals", () => {
  const instructions = generationPipelineInstructions(
    request({ sourcePolicy: "provided-only", imageStrategy: "ai" }),
  );
  assert.match(instructions, /one coherent story arc/);
  assert.match(instructions, /Give every slide exactly one job/);
  assert.match(instructions, /layoutIntent/);
  assert.match(instructions, /Do not default to bullet cards/);
  assert.match(instructions, /Only populate chart, metrics, or numeric metric/);
  assert.match(instructions, /without invented values/);
});

test("DeepSeek-shaped rich output is accepted in one mocked call", async () => {
  const { POST } = await import("../app/api/generate/route.ts");
  const originalFetch = globalThis.fetch;
  let outbound;
  const slide = (id, type, title, layoutIntent, kind, content = []) => ({
    id,
    type,
    title,
    subtitle: null,
    content,
    notes: "讲解要点。",
    visualHint: `${kind} 原生可编辑构图`,
    purpose: `说明${title}为何影响决策。`,
    takeawayHeadline: title,
    layoutIntent,
    density: content.length > 3 ? "balanced" : "airy",
    visualPlan: {
      kind,
      composition: `以${title}为单一焦点，按从左到右的阅读顺序对齐。`,
      focalPoint: title,
      supportingElements: content,
      dataPolicy: "qualitative-only",
    },
    assetBrief: {
      kind: "none",
      description: "使用原生可编辑形状。",
      purpose: "保持可编辑性。",
      placement: "遵循主内容网格。",
      sourcePreference: "none",
      altText: `支持${title}的可编辑构图`,
    },
    metric: null,
    metrics: null,
    chart: null,
    columns: null,
    insight: null,
    evidenceStatus: "supplied",
  });
  const richDeck = {
    title: "AI 战略",
    subtitle: "从试点到规模化",
    audience: "管理层",
    language: "zh",
    theme: "现代编辑感",
    story: {
      arc: "situation-complication-resolution",
      centralClaim: "边界清晰的试点是规模化的前提。",
      audienceBeliefBefore: "管理层需要判断投入是否可控。",
      audienceBeliefAfter: "管理层能够批准试点并明确责任人。",
      strongestEvidence: "仅依据用户提供的业务约束。",
      mainObjection: "试点可能无法安全扩展。",
    },
    slides: [
      slide("s1", "cover", "AI 战略需要从受控试点开始", "cover-hero", "hero"),
      slide("s2", "content", "三项边界让试点风险可控", "process", "process", [
        "锁定场景",
        "保留人工复核",
        "设置退出条件",
      ]),
      slide("s3", "closing", "批准试点并明确负责人", "closing-action", "typography"),
    ],
  };
  globalThis.fetch = async (_url, init) => {
    outbound = JSON.parse(String(init?.body));
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: { content: JSON.stringify(richDeck) },
            finish_reason: "stop",
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  try {
    const response = await POST(
      new Request("http://localhost/api/generate", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-ai-api-key": "mock-only-key",
        },
        body: JSON.stringify({
          topic: "AI 战略",
          audience: "管理层",
          pageCount: 3,
          language: "zh",
          provider: "deepseek",
          providerConfig: {
            baseUrl: "https://api.deepseek.com/v1",
            model: "deepseek-chat",
          },
        }),
      }),
    );
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.equal(payload.slides[1].layoutIntent, "process");
    assert.equal(payload.slides[1].visualPlan.kind, "process");
    assert.match(outbound.messages[0].content, /Do not return a text-only outline/);
    assert.deepEqual(outbound.thinking, { type: "disabled" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("mocked DeepSeek chart values absent from the brief fail explicitly", async () => {
  const input = request({ provider: "deepseek", pageCount: 3 });
  const deck = runLocalGenerationPipeline({ ...input, provider: "local" }).deck;
  deck.slides[1].chart = {
    type: "column",
    categories: ["A", "B"],
    series: [{ name: "收入", values: [37, 82] }],
  };
  deck.slides[1].layoutIntent = "chart";
  deck.slides[1].visualPlan = {
    kind: "chart",
    composition: "柱状图突出差异",
    focalPoint: "收入差异",
    supportingElements: [],
    dataPolicy: "supplied-only",
  };

  const { runRemoteGenerationPipeline } = await import("../lib/generation-pipeline.ts");
  await assert.rejects(
    runRemoteGenerationPipeline(input, "deepseek", async () => deck),
    /absent from the supplied brief.*rejected to prevent fabricated data/,
  );
});

test("generate route exposes fabricated structured data as a retryable provider error", async () => {
  const { POST } = await import("../app/api/generate/route.ts");
  const input = request({ provider: "local", pageCount: 3 });
  const deck = runLocalGenerationPipeline(input).deck;
  deck.slides[1].chart = {
    type: "column",
    categories: ["方案 A", "方案 B"],
    series: [{ name: "收益", values: [41, 96] }],
  };
  deck.slides[1].layoutIntent = "chart";
  deck.slides[1].visualHint = "chart 柱状图对比";
  deck.slides[1].visualPlan = {
    kind: "chart",
    composition: "使用柱状图比较两种方案",
    focalPoint: "收益差异",
    supportingElements: [],
    dataPolicy: "supplied-only",
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            message: { content: JSON.stringify(deck) },
            finish_reason: "stop",
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  try {
    const response = await POST(
      new Request("http://localhost/api/generate", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-ai-api-key": "mock-only-key",
        },
        body: JSON.stringify({
          topic: input.topic,
          audience: input.audience,
          pageCount: 3,
          language: "zh",
          provider: "deepseek",
          providerConfig: {
            baseUrl: "https://api.deepseek.com/v1",
            model: "deepseek-chat",
          },
        }),
      }),
    );
    const payload = await response.json();
    assert.equal(response.status, 502);
    assert.equal(payload.code, "PROVIDER_UNSUPPORTED_STRUCTURED_DATA");
    assert.equal(payload.retryable, true);
    assert.match(payload.error, /rejected to prevent fabricated data/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
