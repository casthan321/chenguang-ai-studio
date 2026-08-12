import assert from "node:assert/strict";
import test from "node:test";

import {
  createLocalStudioProposal,
  studioAiIntentSchema,
  studioAiRequestSchema,
  studioAiScopeSchema,
} from "../lib/ai-director.ts";
import {
  adaptStudioProposal,
  buildStudioAiContext,
  createStudioProposalBase,
  isStudioProposalCurrent,
  studioDocumentHash,
} from "../lib/ai-studio-adapter.ts";
import {
  applyStudioOperations,
  createStudioDocument,
} from "../lib/studio-core.ts";

const template = {
  id: "adapter-template",
  name: "Adapter Editorial",
  description: "AI adapter fixture",
  category: "business",
  style: "editorial",
  colors: {
    background: "FFFFFF",
    text: "172033",
    primary: "5B5CF0",
    accent: "FF7A59",
  },
  palette: {
    primary: "5B5CF0",
    secondary: "21B8A6",
    accent: "FF7A59",
    background: "FFFFFF",
    surface: "F4F6FA",
    text: "172033",
    muted: "667085",
    positive: "0E9F6E",
    negative: "D14343",
  },
  typography: {
    headingFont: "Aptos Display",
    bodyFont: "Aptos",
    monoFont: "Consolas",
  },
  source: { kind: "built-in" },
  author: "Tests",
  tags: ["editorial", "business"],
};

function fixture() {
  const document = createStudioDocument(
    {
      title: "董事会试点决策",
      subtitle: "用可核验数据决定是否扩展",
      language: "zh-CN",
      slides: [
        {
          id: "cover",
          type: "cover",
          title: "董事会试点决策",
          subtitle: "决定是否进入规模化阶段",
        },
        {
          id: "evidence",
          type: "content",
          title: "试点已覆盖 3 个团队，转化率达到 38%",
          content: [
            "试点覆盖 3 个团队",
            "当前转化率 38%",
            "下一步需要核验成本与留存",
          ],
          notes:
            "讲述试点范围与限制。\n\n[Sources]\n内部项目简报：https://example.com/brief\n试点覆盖 3 个团队",
        },
        {
          id: "trend",
          type: "data",
          title: "采用率连续两个季度提升",
          chart: {
            type: "column",
            categories: ["Q1", "Q2"],
            series: [{ name: "采用率", values: [42, 68] }],
            showLegend: false,
          },
          metrics: [{ value: "68%", label: "采用率", change: "+26pp" }],
          notes: "[Sources] 2026 Q2 adoption report",
        },
      ],
    },
    template,
  );
  const slide = document.slides[1];
  const element = slide.elements.find(
    (item) => item.type === "text" && item.role === "body",
  );
  assert.ok(element);
  return { document, slide, section: slide.sections[0], element };
}

function localRequest(document, target, scope, intent) {
  return studioAiRequestSchema.parse({
    scope,
    intent,
    instruction: `对 ${scope} 执行 ${intent}，不编造事实`,
    ...buildStudioAiContext(document, target, scope),
    audience: {
      description: "公司董事会",
      knowledgeLevel: "expert",
      desiredDecision: "决定是否批准扩展试点",
      objections: ["成本与执行风险"],
    },
    durationMinutes: 12,
    profile: {
      language: "zh-CN",
      tone: "专业、结论先行",
      creativity: 0.35,
      density: "balanced",
      narrativeStyle: "executive",
      visualStyle: "editorial-modern",
      accessibility: "standard",
      speakerNotes: true,
      chartPreference: "auto",
    },
    provider: "local",
    providerConfig: {},
  });
}

test("scope-aware context includes real content, adjacent slides, constraints and evidence", () => {
  const { document, section, element } = fixture();
  const context = buildStudioAiContext(
    document,
    { kind: "element", id: element.id },
    "section",
  );

  assert.deepEqual(context.selection.sectionIds, [section.id]);
  assert.ok(context.selection.excerpts[0].text.includes("38%"));
  assert.ok(context.contextSummary.includes("neighboringSlides"));
  assert.ok(context.contextSummary.includes("采用率连续两个季度提升"));
  assert.ok(context.contextSummary.includes("activeLayout"));
  assert.ok(context.contextSummary.includes("accessibility"));
  assert.ok(context.evidence.facts.length >= 3);
  assert.ok(
    context.evidence.facts.some(
      (fact) => fact.sourceUrl === "https://example.com/brief",
    ),
  );
  assert.ok(
    context.evidence.facts.some((fact) => fact.claim.includes("采用率")),
  );
  assert.doesNotThrow(() =>
    studioAiRequestSchema.parse({
      scope: "section",
      intent: "rewrite",
      instruction: "重写",
      ...context,
      profile: {},
      provider: "local",
      providerConfig: {},
    }),
  );
});

test("all 12 local intents adapt and apply safely for every AI scope", () => {
  const { document, element } = fixture();
  const target = { kind: "element", id: element.id };

  for (const scope of studioAiScopeSchema.options) {
    for (const intent of studioAiIntentSchema.options) {
      const proposal = createLocalStudioProposal(
        localRequest(document, target, scope, intent),
      );
      const adapted = adaptStudioProposal(document, proposal);
      assert.ok(
        adapted.operations.length > 0,
        `${scope}/${intent}: ${adapted.warnings.join("; ")}`,
      );
      assert.doesNotThrow(
        () => applyStudioOperations(document, adapted.operations),
        `${scope}/${intent}`,
      );
    }
  }
});

test("all 8 scopes and 12 intents survive authoritative preview reconciliation", () => {
  const { document, element } = fixture();
  const target = { kind: "element", id: element.id };
  assert.equal(studioAiScopeSchema.options.length, 8);
  assert.equal(studioAiIntentSchema.options.length, 12);

  for (const scope of studioAiScopeSchema.options) {
    for (const intent of studioAiIntentSchema.options) {
      const request = localRequest(document, target, scope, intent);
      const proposal = createLocalStudioProposal(request);
      const boundary = { scope, selection: request.selection };
      const first = adaptStudioProposal(document, proposal, boundary);
      assert.ok(
        first.operations.length > 0,
        `${scope}/${intent} initial: ${first.warnings.join("; ")}`,
      );
      assert.ok(first.preview.operations.length > 0, `${scope}/${intent} preview`);
      const second = adaptStudioProposal(document, first.preview, boundary);
      assert.ok(
        second.operations.length > 0,
        `${scope}/${intent} round-trip: ${second.warnings.join("; ")}`,
      );
      assert.doesNotThrow(
        () => applyStudioOperations(document, second.operations),
        `${scope}/${intent} apply`,
      );
    }
  }
});

test("block scope binds natural context and edits only the selected block", () => {
  const { document, slide } = fixture();
  const block = slide.sections[0].blocks.find(
    (candidate) => candidate.kind === "content" && candidate.elements.length,
  );
  assert.ok(block);
  const request = localRequest(
    document,
    { kind: "block", id: block.id },
    "block",
    "shorten",
  );
  assert.deepEqual(request.selection.blockIds, [block.id]);
  const excerpt = request.selection.excerpts.find(
    (candidate) => candidate.id === block.id,
  );
  assert.ok(excerpt);
  assert.equal(excerpt.kind, "block");
  assert.doesNotMatch(excerpt.text, /^\s*\{/);
  assert.doesNotMatch(excerpt.text, /"(?:id|frame|elements)"\s*:/);

  const adapted = adaptStudioProposal(
    document,
    createLocalStudioProposal(request),
    { scope: "block", selection: request.selection },
  );
  assert.ok(adapted.operations.length > 0);
  assert.ok(
    adapted.operations.every(
      (operation) =>
        operation.type === "insert"
          ? operation.parent.id === block.id
          : "target" in operation &&
            (operation.target.id === block.id ||
              block.elements.some(
                (element) => element.id === operation.target.id,
              )),
    ),
  );
});

test("element shorten transforms only natural element content, never its serialized context", () => {
  const { document, element } = fixture();
  element.text =
    "试点已经覆盖三个团队并验证了核心使用路径，下一阶段需要重点核验规模化成本、长期留存与交付风险。";
  element.runs = [
    { text: "旧富文本不应覆盖 AI 更新", style: { bold: true } },
  ];
  const before = element.text;
  const request = localRequest(
    document,
    { kind: "element", id: element.id },
    "element",
    "shorten",
  );
  const selectedExcerpt = request.selection.excerpts.find(
    (excerpt) => excerpt.id === element.id,
  );
  assert.equal(selectedExcerpt.text, before);
  assert.doesNotMatch(selectedExcerpt.text, /^\s*\{/);
  assert.doesNotMatch(selectedExcerpt.text, /"(?:id|frame|type)"\s*:/);

  const proposal = createLocalStudioProposal(request);
  const proposedText = proposal.operations[0].changes[0].after;
  assert.equal(typeof proposedText, "string");
  assert.ok(proposedText.length < before.length);
  assert.doesNotMatch(proposedText, /^\s*\{/);
  assert.doesNotMatch(proposedText, /"(?:id|frame|type)"\s*:/);

  const adapted = adaptStudioProposal(document, proposal);
  assert.equal(adapted.operations.length, 1);
  assert.deepEqual(adapted.operations[0].path, ["text"]);
  assert.equal(adapted.operations[0].target.id, element.id);
  const applied = applyStudioOperations(document, adapted.operations).document;
  const updated = applied.slides[1].elements.find(
    (candidate) => candidate.id === element.id,
  );
  assert.equal(updated.text, proposedText);
  assert.equal(updated.runs, undefined);
});

test("create, story, section and critique proposals preserve target semantics", () => {
  const { document, slide, section, element } = fixture();

  const storyCreate = adaptStudioProposal(
    document,
    createLocalStudioProposal(
      localRequest(document, { kind: "element", id: element.id }, "story", "create"),
    ),
  );
  assert.equal(storyCreate.operations[0].type, "insert");
  assert.equal(storyCreate.operations[0].parent.kind, "document");
  const withStorySlide = applyStudioOperations(document, storyCreate.operations).document;
  assert.equal(withStorySlide.slides.length, document.slides.length + 1);

  const sectionRewrite = adaptStudioProposal(
    document,
    createLocalStudioProposal(
      localRequest(document, { kind: "element", id: element.id }, "section", "rewrite"),
    ),
  );
  assert.equal(sectionRewrite.operations[0].type, "update");
  assert.equal(sectionRewrite.operations[0].target.kind, "element");
  assert.ok(
    section.blocks.some((block) =>
      block.elements.some(
        (item) => item.id === sectionRewrite.operations[0].target.id,
      ),
    ),
  );

  const sectionCritique = adaptStudioProposal(
    document,
    createLocalStudioProposal(
      localRequest(document, { kind: "element", id: element.id }, "section", "critique"),
    ),
  );
  assert.equal(sectionCritique.operations[0].target.kind, "block");
  assert.deepEqual(sectionCritique.operations[0].path, ["metadata", "aiReview"]);

  const slideCritique = adaptStudioProposal(
    document,
    createLocalStudioProposal(
      localRequest(document, { kind: "slide", id: slide.id }, "slide", "critique"),
    ),
  );
  const reviewed = applyStudioOperations(document, slideCritique.operations).document;
  const reviewedSlide = reviewed.slides.find((item) => item.id === slide.id);
  assert.match(reviewedSlide.notes, /\[Sources\]/);
  assert.match(reviewedSlide.notes, /\[AI Review\]/);
});

test("proposal base hash detects stale edits even when timestamps collide", () => {
  const { document, element } = fixture();
  const base = createStudioProposalBase(document);
  assert.equal(isStudioProposalCurrent(document, base), true);
  assert.equal(base.baseHash, studioDocumentHash(document));

  const changed = applyStudioOperations(document, [
    {
      id: "change-after-proposal",
      type: "update",
      actor: "user",
      target: { kind: "element", id: element.id },
      path: ["text"],
      value: "用户刚刚完成的新修改",
    },
  ]).document;
  changed.updatedAt = document.updatedAt;
  assert.notEqual(studioDocumentHash(changed), base.baseHash);
  assert.equal(isStudioProposalCurrent(changed, base), false);
});

test("adapter skips every effectively locked AI target while applying the writable remainder", () => {
  const { document } = fixture();
  const sectionLockedSlide = document.slides[0];
  const blockLockedSlide = document.slides[1];
  const selfLockedSlide = document.slides[2];
  const sectionLockedElement = sectionLockedSlide.elements[0];
  const blockLockedBlock = blockLockedSlide.sections[0].blocks.find(
    (block) => block.elements.length > 0,
  );
  const blockLockedElement = blockLockedBlock.elements[0];
  const selfLockedElement = selfLockedSlide.elements.find(
    (element) => element.type === "metric",
  );
  const writableElement = selfLockedSlide.elements.find(
    (element) =>
      element.type === "text" && element.id !== selfLockedElement?.id,
  );
  assert.ok(sectionLockedElement);
  assert.ok(blockLockedBlock);
  assert.ok(blockLockedElement);
  assert.ok(selfLockedElement);
  assert.ok(writableElement);

  sectionLockedSlide.sections[0].locked = true;
  blockLockedBlock.locked = true;
  selfLockedElement.locked = true;

  const targets = [
    ["locked-section", sectionLockedElement, "Locked by section"],
    ["locked-block", blockLockedElement, "Locked by block"],
    ["locked-self", selfLockedElement, "Locked directly"],
    ["writable", writableElement, "Writable AI name"],
  ];
  const proposal = {
    id: "proposal-effective-locks",
    proposalId: "proposal-effective-locks",
    status: "proposal",
    requiresConfirmation: true,
    scope: "deck",
    intent: "rewrite",
    title: "Effective lock regression",
    summary: "Only writable targets should remain.",
    rationale: ["Respect editor locks."],
    risks: [],
    confidence: 1,
    affectedIds: targets.map(([, element]) => element.id),
    operations: targets.map(([id, element, after]) => ({
      id,
      type: "update",
      scope: "deck",
      targetId: element.id,
      description: `Update ${id}`,
      changes: [{ field: "name", before: element.name, after }],
    })),
    diffs: targets.map(([id, element, after]) => ({
      operationId: id,
      targetId: element.id,
      field: "name",
      before: element.name,
      after,
    })),
  };

  const adapted = adaptStudioProposal(document, proposal);
  assert.equal(adapted.operations.length, 1);
  assert.equal(adapted.operations[0].target.id, writableElement.id);
  assert.match(adapted.warnings.join("\n"), /区块组.*已锁定/);
  assert.match(adapted.warnings.join("\n"), /板块.*已锁定/);
  assert.match(adapted.warnings.join("\n"), /元素.*已锁定/);

  const result = applyStudioOperations(document, adapted.operations);
  const resultElements = result.document.slides.flatMap((slide) => slide.elements);
  assert.equal(
    resultElements.find((element) => element.id === writableElement.id).name,
    "Writable AI name",
  );
  assert.equal(
    resultElements.find((element) => element.id === sectionLockedElement.id).name,
    sectionLockedElement.name,
  );
  assert.equal(
    resultElements.find((element) => element.id === blockLockedElement.id).name,
    blockLockedElement.name,
  );
  assert.equal(
    resultElements.find((element) => element.id === selfLockedElement.id).name,
    selfLockedElement.name,
  );
  assert.deepEqual(result.appliedOperationIds, [adapted.operations[0].id]);
});

test("element boundary rejects an adjacent-slide target and preview ignores forged before values", () => {
  const { document, element } = fixture();
  const adjacent = document.slides[2].elements.find(
    (candidate) => candidate.type === "text",
  );
  assert.ok(adjacent);
  const request = localRequest(
    document,
    { kind: "element", id: element.id },
    "element",
    "rewrite",
  );
  const boundary = { scope: "element", selection: request.selection };
  const malicious = {
    id: "proposal-boundary-attack",
    proposalId: "proposal-boundary-attack",
    status: "proposal",
    requiresConfirmation: true,
    scope: "element",
    intent: "rewrite",
    title: "Boundary attack",
    summary: "Attempts to change another page.",
    rationale: ["Adversarial regression."],
    risks: [],
    confidence: 1,
    affectedIds: [adjacent.id],
    operations: [
      {
        id: "escape-element",
        type: "update",
        scope: "element",
        targetId: adjacent.id,
        description: "Escape the selected element",
        changes: [
          { field: "text", before: "FORGED BEFORE", after: "Compromised" },
        ],
      },
    ],
    diffs: [
      {
        operationId: "escape-element",
        targetId: adjacent.id,
        field: "text",
        before: "FORGED BEFORE",
        after: "Compromised",
      },
    ],
  };
  const rejected = adaptStudioProposal(document, malicious, boundary);
  assert.equal(rejected.operations.length, 0);
  assert.equal(rejected.preview.operations.length, 0);
  assert.match(rejected.warnings.join("\n"), /越界.*不属于本次 element/);

  const legitimate = structuredClone(malicious);
  legitimate.id = "proposal-forged-before";
  legitimate.proposalId = "proposal-forged-before";
  legitimate.affectedIds = [element.id];
  legitimate.operations[0].id = "legitimate-element";
  legitimate.operations[0].targetId = element.id;
  legitimate.diffs[0].operationId = "legitimate-element";
  legitimate.diffs[0].targetId = element.id;
  const reconciled = adaptStudioProposal(document, legitimate, boundary);
  assert.equal(reconciled.operations.length, 1);
  assert.equal(
    reconciled.preview.operations[0].changes[0].before,
    element.text,
  );
  assert.notEqual(
    reconciled.preview.operations[0].changes[0].before,
    "FORGED BEFORE",
  );
});

test("slide shorten uses natural text and cannot write serialized slide JSON into the title", () => {
  const { document, slide } = fixture();
  const request = localRequest(
    document,
    { kind: "slide", id: slide.id },
    "slide",
    "shorten",
  );
  const excerpt = request.selection.excerpts.find(
    (candidate) => candidate.id === slide.id,
  );
  assert.ok(excerpt);
  assert.doesNotMatch(excerpt.text, /^\s*\{/);
  assert.doesNotMatch(excerpt.text, /"(?:id|frame|sections)"\s*:/);
  const proposal = createLocalStudioProposal(request);
  const proposedText = proposal.operations[0].changes[0].after;
  assert.equal(typeof proposedText, "string");
  assert.doesNotMatch(proposedText, /^\s*\{/);
  const adapted = adaptStudioProposal(document, proposal, {
    scope: "slide",
    selection: request.selection,
  });
  const result = applyStudioOperations(document, adapted.operations).document;
  const updatedTitle = result.slides[1].elements.find(
    (candidate) =>
      candidate.type === "text" && candidate.role === "slide-title",
  );
  assert.equal(updatedTitle.text, proposedText);
  assert.doesNotMatch(updatedTitle.text, /"(?:id|frame|sections)"\s*:/);
});
