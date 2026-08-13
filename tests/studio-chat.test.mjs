import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  appendStudioChatMessage,
  buildStudioChatTargets,
  compactStudioChatContext,
  createStudioChatMention,
  inferStudioChatIntent,
  insertStudioChatMention,
  normalizeStudioChatMessages,
  resolveStudioChatTarget,
  STUDIO_CHAT_MESSAGE_LIMIT,
  studioChatMentionSuggestions,
} from "../lib/studio-chat.ts";
import { createStudioDocument } from "../lib/studio-core.ts";
import { BUILT_IN_TEMPLATES } from "../lib/templates.ts";

const deck = {
  title: "AI 对话编辑",
  language: "zh-CN",
  slides: [
    { id: "s1", type: "content", title: "增长结论", content: ["采用率提升"] },
    { id: "s2", type: "content", title: "下一步", content: ["扩大试点"] },
  ],
};

function message(index, overrides = {}) {
  return {
    id: `message-${index}`,
    role: "user",
    content: `第 ${index} 条消息`,
    createdAt: new Date(2026, 0, 1, 0, 0, index).toISOString(),
    status: "sent",
    ...overrides,
  };
}

test("chat targets include every page but only visible objects from the active page", () => {
  const document = createStudioDocument(deck, BUILT_IN_TEMPLATES[0]);
  const first = document.slides[0];
  const second = document.slides[1];
  first.sections[0].blocks[0].elements[0].visible = false;
  const targets = buildStudioChatTargets(document, first.id);

  assert.equal(targets.filter((item) => item.target.kind === "slide").length, 2);
  assert.ok(targets.some((item) => item.slideId === second.id && item.target.kind === "slide"));
  assert.ok(targets.some((item) => item.slideId === first.id && item.target.kind === "element"));
  assert.equal(
    targets.some(
      (item) => item.target.id === first.sections[0].blocks[0].elements[0].id,
    ),
    false,
  );
  assert.equal(
    targets.some((item) => item.slideId === second.id && item.target.kind === "element"),
    false,
  );
});

test("canonical and natural page mentions resolve to an authoritative target", () => {
  const document = createStudioDocument(deck, BUILT_IN_TEMPLATES[0]);
  const targets = buildStudioChatTargets(document, document.slides[0].id);
  const fallback = targets[0];
  const pageTwo = targets.find(
    (item) => item.target.kind === "slide" && item.target.id === document.slides[1].id,
  );
  assert.ok(pageTwo);

  const canonical = resolveStudioChatTarget(
    `${createStudioChatMention(pageTwo)} 把标题改成结论`,
    targets,
    fallback,
  );
  assert.equal(canonical.target.target.id, document.slides[1].id);
  assert.equal(canonical.target.scope, "slide");
  assert.equal(canonical.instruction, "把标题改成结论");

  const natural = resolveStudioChatTarget("@第2页 精简正文", targets, fallback);
  assert.equal(natural.target.target.id, document.slides[1].id);
  assert.equal(natural.instruction, "精简正文");

  const object = targets.find((item) => item.target.kind === "element");
  assert.ok(object);
  const namedObject = resolveStudioChatTarget(
    `@对象:「${object.label}」 改成一句结论`,
    targets,
    fallback,
  );
  assert.equal(namedObject.target.target.id, object.target.id);
  assert.equal(namedObject.instruction, "改成一句结论");

  const activeSlide = targets.find(
    (item) => item.target.kind === "slide" && item.target.id === document.slides[0].id,
  );
  assert.ok(activeSlide);
  const naturalTitle = resolveStudioChatTarget(
    "把这一页的标题改得更像董事会结论",
    targets,
    activeSlide,
  );
  assert.equal(naturalTitle.target.target.kind, "element");
  assert.match(naturalTitle.target.searchText, /title/iu);
  assert.equal(naturalTitle.mentioned, true);
});

test("mention suggestions favor active visible targets and insertion is stable", () => {
  const document = createStudioDocument(deck, BUILT_IN_TEMPLATES[0]);
  const targets = buildStudioChatTargets(document, document.slides[0].id);
  const suggestions = studioChatMentionSuggestions("请修改 @", targets);
  assert.ok(suggestions.length > 0);
  assert.equal(suggestions[0].active, true);
  const inserted = insertStudioChatMention("请修改 @", suggestions[0]);
  assert.match(inserted, /^请修改 @\[[^\]]+\]\([^)]+\) $/u);
});

test("natural language intent inference selects the existing safe operation contract", () => {
  assert.equal(inferStudioChatIntent("把第 2 页的数字改成图表"), "data-to-visual");
  assert.equal(inferStudioChatIntent("重新布局并增加留白"), "layout");
  assert.equal(inferStudioChatIntent("精简标题"), "shorten");
  assert.equal(inferStudioChatIntent("把标题改得更像董事会结论"), "rewrite");
  assert.equal(inferStudioChatIntent("让这句话更明确"), "rewrite");
});

test("chat history is validated, capped and compacted before entering AI context", () => {
  let messages = [];
  for (let index = 0; index < STUDIO_CHAT_MESSAGE_LIMIT + 8; index += 1)
    messages = appendStudioChatMessage(messages, message(index));
  assert.equal(messages.length, STUDIO_CHAT_MESSAGE_LIMIT);
  assert.equal(messages[0].id, "message-8");

  const normalized = normalizeStudioChatMessages([
    ...messages,
    { role: "assistant", content: "missing fields" },
  ]);
  assert.equal(normalized.length, STUDIO_CHAT_MESSAGE_LIMIT);

  const context = compactStudioChatContext(
    [
      ...normalized,
      message(100, { role: "assistant", status: "pending", content: "不要发送" }),
      message(101, { role: "assistant", status: "failed", content: "也不要发送" }),
    ],
    520,
  );
  assert.ok(context.length <= 520);
  assert.match(context, /有界对话记忆/u);
  assert.doesNotMatch(context, /不要发送/u);
  assert.doesNotMatch(context, /也不要发送/u);
});

test("structured AI failures stay in the chat and do not also open a duplicate toast", () => {
  const editor = readFileSync(
    new URL("../app/components/StudioEditor.tsx", import.meta.url),
    "utf8",
  );
  assert.match(editor, /class StudioAiResponseError extends Error/u);
  assert.match(editor, /content: `没有生成提案：\$\{message\}`/u);
  assert.match(
    editor,
    /if \(!\(error instanceof StudioAiResponseError\)\) \{[\s\S]*?AI 对话遇到意外错误/u,
  );
  assert.doesNotMatch(editor, /title: "AI 提案没有完成"/u);
});
