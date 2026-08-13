import assert from "node:assert/strict";
import test from "node:test";

import { createLocalStudioProposal, studioAiRequestSchema } from "../lib/ai-director.ts";
import {
  adaptStudioProposal,
  buildStudioAiContext,
} from "../lib/ai-studio-adapter.ts";
import {
  appendStudioChatMessage,
  buildStudioChatTargets,
  compactStudioChatContext,
  createStudioChatMention,
  resolveStudioChatTurn,
} from "../lib/studio-chat.ts";
import { applyStudioOperations, createStudioDocument } from "../lib/studio-core.ts";
import { BUILT_IN_TEMPLATES } from "../lib/templates.ts";

function fixture() {
  const document = createStudioDocument(
    {
      title: "董事会增长复盘",
      language: "zh-CN",
      slides: [
        {
          id: "s1",
          type: "content",
          title: "增长提案",
          subtitle: "市场采用率",
          content: ["采用率提升 38%", "建议扩大试点"],
        },
        {
          id: "s2",
          type: "data",
          title: "关键指标",
          subtitle: "季度趋势",
          content: ["收入 1200 万元", "成本下降 12%"],
        },
        {
          id: "s3",
          type: "content",
          title: "下一步行动",
          content: ["批准预算", "明确负责人"],
        },
      ],
    },
    BUILT_IN_TEMPLATES[0],
  );
  const first = document.slides[0];
  const targets = buildStudioChatTargets(document, first.id);
  const fallback = targets.find(
    (candidate) => candidate.target.kind === "slide" && candidate.target.id === first.id,
  );
  assert.ok(fallback);
  return { document, first, targets, fallback };
}

function request(document, turn) {
  return studioAiRequestSchema.parse({
    scope: turn.scope,
    intent: turn.intent,
    instruction: turn.instruction,
    ...buildStudioAiContext(document, turn.target.target, turn.scope),
    audience: {
      description: "董事会",
      knowledgeLevel: "expert",
      desiredDecision: "决定是否扩大试点",
      objections: [],
    },
    profile: {
      language: "zh-CN",
      tone: "专业、结论先行",
      visualStyle: "editorial",
      density: "balanced",
    },
    provider: "local",
    providerConfig: {},
  });
}

test("12+ realistic Chinese chat turns resolve targets and intents without scope escape", () => {
  const { document, targets, fallback } = fixture();
  const second = targets.find(
    (candidate) => candidate.target.kind === "slide" && candidate.target.id === document.slides[1].id,
  );
  const third = targets.find(
    (candidate) => candidate.target.kind === "slide" && candidate.target.id === document.slides[2].id,
  );
  const title = targets.find(
    (candidate) =>
      candidate.target.kind === "element" && /slide title|deck title|title/iu.test(candidate.searchText),
  );
  const subtitle = targets.find(
    (candidate) => candidate.target.kind === "element" && /subtitle/iu.test(candidate.searchText),
  );
  const body = targets.find(
    (candidate) => candidate.target.kind === "element" && /content 1|body/iu.test(candidate.searchText),
  );
  assert.ok(second && third && title && subtitle && body);
  const cases = [
    ["把本页标题改得更像董事会结论", title.target.id, "element", "rewrite"],
    ["精简正文，数字不能改", body.target.id, "element", "shorten"],
    ["副标题语气更专业", subtitle.target.id, "element", "tone"],
    [`${createStudioChatMention(second)} 把数字转成图表`, second.target.id, "slide", "data-to-visual"],
    ["@第3页 重新布局，增加留白", third.target.id, "slide", "layout"],
    ["@第2页 检查有没有信息过载", second.target.id, "slide", "critique"],
    ["把这页的配色和字体统一到品牌风格", fallback.target.id, "slide", "style"],
    ["扩写当前正文，补充为什么重要", body.target.id, "element", "expand"],
    ["把副标题翻译成英文", subtitle.target.id, "element", "translate"],
    ["总结本页核心结论", fallback.target.id, "slide", "summarize"],
    ["新增一条下一步行动", fallback.target.id, "slide", "create"],
    ["修复全稿所有 QA 问题", fallback.target.id, "slide", "fix-all"],
    ["继续改得更短一些", fallback.target.id, "slide", "shorten"],
    ["应用后再把标题改得更明确", title.target.id, "element", "rewrite"],
  ];
  for (const [input, targetId, scope, intent] of cases) {
    const turn = resolveStudioChatTurn(input, targets, fallback);
    assert.equal(turn.target.target.id, targetId, input);
    assert.equal(turn.scope, scope, input);
    assert.equal(turn.intent, intent, input);
    const proposal = createLocalStudioProposal(request(document, turn));
    assert.ok(proposal.operations.every((operation) => operation.scope === scope), input);
    const context = buildStudioAiContext(document, turn.target.target, turn.scope);
    const adapted = adaptStudioProposal(document, proposal, {
      scope: turn.scope,
      selection: context.selection,
    });
    assert.ok(
      adapted.preview.operations.every((operation) =>
        context.selection.elementIds.includes(operation.targetId) ||
        context.selection.blockIds.includes(operation.targetId) ||
        context.selection.sectionIds.includes(operation.targetId) ||
        context.selection.slideIds.includes(operation.targetId) ||
        operation.targetId === context.selection.deckId ||
        operation.targetId === `${context.selection.deckId}:qa` ||
        operation.targetId === `${context.selection.deckId}:story` ||
        operation.targetId === document.theme.id,
      ),
      input,
    );
  }
});

test("locked object proposal is reviewable but cannot mutate the document", () => {
  const { document, fallback } = fixture();
  const title = document.slides[0].elements.find(
    (element) => element.type === "text" && element.role === "slide-title",
  );
  assert.ok(title);
  title.locked = true;
  const lockedTargets = buildStudioChatTargets(document, document.slides[0].id);
  const lockedTitle = lockedTargets.find((candidate) => candidate.target.id === title.id);
  assert.ok(lockedTitle);
  const turn = resolveStudioChatTurn(
    `${createStudioChatMention(lockedTitle)} 改成董事会结论`,
    lockedTargets,
    fallback,
  );
  const proposal = createLocalStudioProposal(request(document, turn));
  const context = buildStudioAiContext(document, turn.target.target, turn.scope);
  const adapted = adaptStudioProposal(document, proposal, {
    scope: turn.scope,
    selection: context.selection,
  });
  assert.equal(adapted.operations.length, 0);
  assert.match(adapted.warnings.join(" "), /锁定|跳过/iu);
});

test("cross-page forged operation is rejected by the authoritative boundary", () => {
  const { document, targets, fallback } = fixture();
  const turn = resolveStudioChatTurn("把本页标题改得更明确", targets, fallback);
  const proposal = createLocalStudioProposal(request(document, turn));
  const crossPage = document.slides[1].elements.find((element) => element.type === "text");
  assert.ok(crossPage);
  proposal.operations[0].targetId = crossPage.id;
  proposal.affectedIds = [crossPage.id];
  proposal.diffs[0].targetId = crossPage.id;
  const context = buildStudioAiContext(document, turn.target.target, turn.scope);
  const adapted = adaptStudioProposal(document, proposal, {
    scope: turn.scope,
    selection: context.selection,
  });
  assert.equal(adapted.operations.length, 0);
  assert.match(adapted.warnings.join(" "), /越界/iu);
});

test("cancel/retry history and applied follow-up stay bounded and exclude failed state", () => {
  const { fallback } = fixture();
  const requestMeta = {
    instruction: "把标题改成结论",
    intent: "rewrite",
    scope: "slide",
    target: fallback.target,
    targetLabel: fallback.label,
  };
  let messages = [];
  messages = appendStudioChatMessage(messages, {
    id: "user-1",
    role: "user",
    content: requestMeta.instruction,
    createdAt: "2026-08-13T00:00:00.000Z",
    status: "sent",
    request: requestMeta,
  });
  messages = appendStudioChatMessage(messages, {
    id: "assistant-cancelled",
    role: "assistant",
    content: "已取消这次生成。原稿没有发生变化。",
    createdAt: "2026-08-13T00:00:01.000Z",
    status: "cancelled",
    request: requestMeta,
  });
  messages = appendStudioChatMessage(messages, {
    id: "assistant-retry",
    role: "assistant",
    content: "已生成可审阅提案",
    createdAt: "2026-08-13T00:00:02.000Z",
    status: "applied",
    request: requestMeta,
  });
  messages = appendStudioChatMessage(messages, {
    id: "user-2",
    role: "user",
    content: "应用后再改得更短",
    createdAt: "2026-08-13T00:00:03.000Z",
    status: "sent",
    request: { ...requestMeta, instruction: "应用后再改得更短", intent: "shorten" },
  });
  const context = compactStudioChatContext(messages, 900);
  assert.doesNotMatch(context, /已取消这次生成/u);
  assert.match(context, /已生成可审阅提案/u);
  assert.match(context, /应用后再改得更短/u);
  assert.ok(context.length <= 900);
});

test("local board rewrite applies concrete copy only to the referenced title", () => {
  const { document, targets, fallback } = fixture();
  const turn = resolveStudioChatTurn("把本页标题改得更像董事会结论", targets, fallback);
  const proposal = createLocalStudioProposal(request(document, turn));
  const after = proposal.operations[0].changes[0].after;
  assert.match(String(after), /^请董事会确认/u);
  assert.doesNotMatch(String(after), /重写建议|把本页标题/iu);
  const context = buildStudioAiContext(document, turn.target.target, turn.scope);
  const adapted = adaptStudioProposal(document, proposal, {
    scope: turn.scope,
    selection: context.selection,
  });
  assert.equal(adapted.operations.length, 1);
  const originalSecondTitle = document.slides[1].elements.find(
    (element) => element.type === "text" && element.role === "slide-title",
  )?.text;
  const changed = applyStudioOperations(document, adapted.operations).document;
  const changedTitle = changed.slides[0].elements.find(
    (element) => element.type === "text" && element.role === "slide-title",
  )?.text;
  assert.equal(changedTitle, after);
  assert.equal(
    changed.slides[1].elements.find(
      (element) => element.type === "text" && element.role === "slide-title",
    )?.text,
    originalSecondTitle,
  );
});
