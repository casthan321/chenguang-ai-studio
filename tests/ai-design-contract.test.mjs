import assert from "node:assert/strict";
import test from "node:test";

import {
  DeckSpecSchema,
  generateRequestSchema,
  normalizeDeckSpecForValidation,
} from "../lib/ai-schema.ts";
import {
  evaluateBriefAlignment,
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
  assert.match(instructions, /IMMUTABLE BRIEF ANCHORS/);
  assert.match(instructions, /Do not invent customer stories/);
});

const COMMERCIAL_RELEASE_BRIEF = {
  topic: "AI 演示软件商业化发布决策",
  audience: "产品管理层",
  objective: "判断发布条件与八周动作",
  desiredOutcome: "明确 go/no-go 条件、负责人和八周行动计划",
  pageCount: 6,
  language: "zh",
  sourcePolicy: "provided-only",
  qaThreshold: 90,
};

function mockedDeepSeekResponse(deck) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(deck) }, finish_reason: "stop" }],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

test("brief alignment uses bilingual concepts and Unicode n-grams rather than exact Chinese segmentation", () => {
  const input = generateRequestSchema.parse({
    ...COMMERCIAL_RELEASE_BRIEF,
    provider: "deepseek",
  });
  const aligned = runLocalGenerationPipeline({ ...input, provider: "local" }).deck;
  aligned.title = "PPT 软件商业落地的上线判断";
  aligned.slides[0].title = "演示文稿商业化：该不该上线";
  aligned.slides[1].content = ["用准入门槛做 go/no-go 决策", "形成 8 周行动路线图"];
  aligned.slides.at(-1).title = "确认上线门槛、责任人和八周路线图";

  const report = evaluateBriefAlignment(aligned, input);
  assert.equal(report.passed, true, JSON.stringify(report));
  assert.ok(report.topicTitleScore >= 0.32);
  assert.ok(report.objectiveScore >= 0.18);
  assert.ok(report.desiredOutcomeScore >= 0.18);
});

test("real DeepSeek adjacent-theme drift is rejected after one call with structured retry metadata", async () => {
  const { POST } = await import("../app/api/generate/route.ts");
  const driftInput = generateRequestSchema.parse({
    topic: "AI 产业未来趋势与战略应对",
    audience: COMMERCIAL_RELEASE_BRIEF.audience,
    objective: "研判产业趋势并制定战略应对",
    pageCount: COMMERCIAL_RELEASE_BRIEF.pageCount,
    language: "zh",
    provider: "local",
  });
  const driftDeck = runLocalGenerationPipeline(driftInput).deck;
  driftDeck.title = "AI 产业未来趋势与战略应对";
  driftDeck.slides[0].title = driftDeck.title;
  driftDeck.slides[1].content = ["制造业 AI 质检案例正在扩大", "金融行业智能风控案例加速落地"];

  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return mockedDeepSeekResponse(driftDeck);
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
          ...COMMERCIAL_RELEASE_BRIEF,
          provider: "deepseek",
          providerConfig: {
            baseUrl: "https://api.deepseek.com/v1",
            model: "deepseek-chat",
          },
        }),
      }),
    );
    const payload = await response.json();
    assert.equal(calls, 1, "a rejected paid response must never trigger an automatic retry");
    assert.equal(response.status, 502);
    assert.equal(payload.code, "PROVIDER_BRIEF_MISMATCH");
    assert.equal(payload.retryable, true);
    assert.match(payload.details.failedAnchors, /topic|body|objective|desiredOutcome/);
    assert.equal("slides" in payload, false, "a drifted response must not masquerade as a deck");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("an aligned DeepSeek response passes the same deterministic brief gate in one call", async () => {
  const input = generateRequestSchema.parse({
    ...COMMERCIAL_RELEASE_BRIEF,
    provider: "local",
  });
  const alignedDeck = runLocalGenerationPipeline(input).deck;
  const { runRemoteGenerationPipeline } = await import("../lib/generation-pipeline.ts");
  let calls = 0;
  const result = await runRemoteGenerationPipeline(
    { ...input, provider: "deepseek" },
    "deepseek",
    async () => {
      calls += 1;
      return alignedDeck;
    },
  );
  assert.equal(calls, 1);
  assert.equal(result.pipeline.quality.passed, true);
  assert.equal(result.deck.title, COMMERCIAL_RELEASE_BRIEF.topic);
});

test("topic-aligned DeepSeek output with omitted objective and outcome is repaired without a second call", async () => {
  const { POST } = await import("../app/api/generate/route.ts");
  const topicOnlyInput = generateRequestSchema.parse({
    topic: COMMERCIAL_RELEASE_BRIEF.topic,
    audience: COMMERCIAL_RELEASE_BRIEF.audience,
    pageCount: COMMERCIAL_RELEASE_BRIEF.pageCount,
    language: "zh",
    provider: "local",
    sourcePolicy: "provided-only",
  });
  const providerDeck = runLocalGenerationPipeline(topicOnlyInput).deck;
  const before = evaluateBriefAlignment(
    providerDeck,
    generateRequestSchema.parse({
      ...COMMERCIAL_RELEASE_BRIEF,
      provider: "deepseek",
    }),
  );
  assert.equal(before.topicTitleScore, 1);
  assert.equal(before.topicBodyScore, 1);
  assert.ok(before.objectiveScore < 0.18);
  assert.ok(before.desiredOutcomeScore < 0.18);

  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return mockedDeepSeekResponse(providerDeck);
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
          ...COMMERCIAL_RELEASE_BRIEF,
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
    assert.equal(calls, 1, "deterministic anchor repair must not spend another API call");
    const outputText = JSON.stringify(payload);
    assert.match(outputText, new RegExp(COMMERCIAL_RELEASE_BRIEF.objective));
    assert.match(outputText, new RegExp(COMMERCIAL_RELEASE_BRIEF.desiredOutcome));
    const firstContent = payload.slides.find(
      (slide, index) => index > 0 && slide.type === "content",
    );
    assert.ok(firstContent);
    assert.equal(firstContent.title, firstContent.takeawayHeadline);
    assert.ok(firstContent.content.length >= 2 && firstContent.content.length <= 5);
    const closing = payload.slides.at(-1);
    assert.equal(closing.title, closing.takeawayHeadline);
    assert.ok(closing.content.length >= 2 && closing.content.length <= 5);
    const briefStage = payload.pipeline.stages.find((stage) => stage.id === "brief");
    assert.equal(briefStage.details.briefAnchorRepairApplied, true);
    assert.match(briefStage.warnings.join("\n"), /未追加模型调用/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("provided-only invented industry cases are a blocking QA issue even when the topic is aligned", async () => {
  const input = generateRequestSchema.parse({
    ...COMMERCIAL_RELEASE_BRIEF,
    provider: "deepseek",
    qaThreshold: 60,
  });
  const deck = runLocalGenerationPipeline({ ...input, provider: "local" }).deck;
  deck.slides[1].content = [
    "制造业 AI 质检案例证明方案已经成熟",
    "金融行业智能风控案例证明可以直接复制",
  ];
  const { runRemoteGenerationPipeline } = await import("../lib/generation-pipeline.ts");
  await assert.rejects(
    runRemoteGenerationPipeline(input, "deepseek", async () => deck),
    (error) => {
      assert.equal(error.code, "PROVIDER_QA_REJECTED");
      assert.match(error.details.issueCodes, /unsupported-provided-only-claim/);
      return true;
    },
  );
});

test("qaThreshold blocks unresolved source and placeholder debt instead of returning a warning-only deck", async () => {
  const input = generateRequestSchema.parse({
    ...COMMERCIAL_RELEASE_BRIEF,
    provider: "deepseek",
    qaThreshold: 100,
  });
  const deck = runLocalGenerationPipeline({ ...input, provider: "local" }).deck;
  deck.slides[2].type = "data";
  deck.slides[2].evidenceStatus = "placeholder";
  deck.slides[2].visualHint = "待补数据占位符";
  const { runRemoteGenerationPipeline } = await import("../lib/generation-pipeline.ts");
  await assert.rejects(
    runRemoteGenerationPipeline(input, "deepseek", async () => deck),
    (error) => {
      assert.equal(error.code, "PROVIDER_QA_REJECTED");
      assert.equal(error.details.threshold, 100);
      assert.ok(error.details.score < 100);
      assert.match(error.details.issueCodes, /missing-source|unresolved-placeholder/);
      return true;
    },
  );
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
