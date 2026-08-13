import type { StudioAiIntent, StudioAiScope } from "./ai-director";
import type {
  StudioDocument,
  StudioElement,
  StudioTarget,
  StudioTargetKind,
} from "./studio-types";

export const STUDIO_CHAT_MESSAGE_LIMIT = 48;
export const STUDIO_CHAT_CONTEXT_LIMIT = 1_800;

export type StudioChatMessageRole = "user" | "assistant" | "system";
export type StudioChatMessageStatus =
  | "sent"
  | "pending"
  | "proposal"
  | "failed"
  | "cancelled"
  | "applied"
  | "dismissed";

export interface StudioChatRequestMeta {
  instruction: string;
  intent: StudioAiIntent;
  scope: StudioAiScope;
  target: StudioTarget;
  targetLabel: string;
  attachmentNames?: string[];
}

export interface StudioChatMessage {
  id: string;
  role: StudioChatMessageRole;
  content: string;
  createdAt: string;
  status: StudioChatMessageStatus;
  request?: StudioChatRequestMeta;
  proposalId?: string;
  provider?: string;
}

export interface StudioChatTarget {
  key: string;
  target: StudioTarget;
  scope: StudioAiScope;
  label: string;
  detail: string;
  slideId?: string;
  active: boolean;
  searchText: string;
}

const TARGET_KINDS = new Set<StudioTargetKind>([
  "document",
  "theme",
  "slide",
  "section",
  "block",
  "element",
]);
const SCOPES = new Set<StudioAiScope>([
  "deck",
  "story",
  "slide",
  "section",
  "block",
  "element",
  "template",
  "qa",
]);
const INTENTS = new Set<StudioAiIntent>([
  "rewrite",
  "shorten",
  "expand",
  "tone",
  "translate",
  "summarize",
  "layout",
  "style",
  "data-to-visual",
  "critique",
  "fix-all",
  "create",
]);

function cleanText(value: unknown, max = 4_000): string {
  if (typeof value !== "string") return "";
  return [...value]
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 || code === 9 || code === 10 || code === 13;
    })
    .join("")
    .slice(0, max);
}

function elementText(element: StudioElement): string {
  if ("text" in element && typeof element.text === "string") return element.text;
  if (element.type === "metric") return `${element.label} ${element.value}`;
  if (element.type === "table") return element.rows.flat().join(" ");
  if (element.type === "timeline") return element.items.map((item) => item.label).join(" ");
  return "";
}

export function studioChatStorageKey(documentId: string): string {
  return `chenguang:studio-chat:${documentId}`;
}

export function scopeForStudioChatTarget(target: StudioTarget): StudioAiScope {
  switch (target.kind) {
    case "document":
      return "deck";
    case "theme":
      return "template";
    case "slide":
      return "slide";
    case "section":
      return "section";
    case "block":
      return "block";
    case "element":
      return "element";
  }
}

export function studioChatTargetKey(target: StudioTarget): string {
  return `${target.kind}:${target.id ?? ""}`;
}

export function buildStudioChatTargets(
  document: StudioDocument,
  activeSlideId?: string,
): StudioChatTarget[] {
  const targets: StudioChatTarget[] = [
    {
      key: studioChatTargetKey({ kind: "document", id: document.id }),
      target: { kind: "document", id: document.id },
      scope: "deck",
      label: "整份演示文稿",
      detail: `${document.slides.length} 页`,
      active: !activeSlideId,
      searchText: `整份 演示文稿 deck ${document.title}`.toLowerCase(),
    },
  ];

  document.slides.forEach((slide, slideIndex) => {
    const active = slide.id === activeSlideId;
    targets.push({
      key: studioChatTargetKey({ kind: "slide", id: slide.id }),
      target: { kind: "slide", id: slide.id },
      scope: "slide",
      label: `第 ${slideIndex + 1} 页 · ${slide.name}`,
      detail: slide.hidden ? "隐藏页面" : "页面",
      slideId: slide.id,
      active,
      searchText: `第${slideIndex + 1}页 page ${slideIndex + 1} ${slide.name}`.toLowerCase(),
    });
    if (!active) return;

    for (const section of slide.sections) {
      if (!section.visible) continue;
      targets.push({
        key: studioChatTargetKey({ kind: "section", id: section.id }),
        target: { kind: "section", id: section.id },
        scope: "section",
        label: section.name,
        detail: `当前页 · 区块`,
        slideId: slide.id,
        active: true,
        searchText: `区块 section ${section.name}`.toLowerCase(),
      });
      for (const block of section.blocks) {
        if (!block.visible) continue;
        targets.push({
          key: studioChatTargetKey({ kind: "block", id: block.id }),
          target: { kind: "block", id: block.id },
          scope: "block",
          label: block.name,
          detail: `当前页 · 板块`,
          slideId: slide.id,
          active: true,
          searchText: `板块 block ${block.name}`.toLowerCase(),
        });
        for (const element of block.elements) {
          if (!element.visible) continue;
          targets.push({
            key: studioChatTargetKey({ kind: "element", id: element.id }),
            target: { kind: "element", id: element.id },
            scope: "element",
            label: element.name,
            detail: `当前页 · ${element.type}${element.locked ? " · 已锁定" : ""}`,
            slideId: slide.id,
            active: true,
            searchText: `对象 元素 object element ${element.type} ${element.name} ${elementText(element)}`.toLowerCase(),
          });
        }
      }
    }
  });
  return targets;
}

export function inferStudioChatIntent(instruction: string): StudioAiIntent {
  const text = instruction.toLowerCase();
  const rules: Array<[RegExp, StudioAiIntent]> = [
    [/(?:修复|fix).*(?:全部|所有|全稿)|(?:全部|全稿).*(?:修复|fix)/iu, "fix-all"],
    [/(?:图表|可视化|chart|visuali[sz]e)/iu, "data-to-visual"],
    [/(?:排版|布局|对齐|留白|layout|align)/iu, "layout"],
    [/(?:美化|配色|字体|视觉|风格|style|brand)/iu, "style"],
    [/(?:检查|审阅|问题|批评|诊断|critique|review)/iu, "critique"],
    [/(?:翻译|译成|translate)/iu, "translate"],
    [/(?:精简|缩短|删减|短一些|更短|shorten|concise)/iu, "shorten"],
    [/(?:改成|改为|改得|重写|换成|rewrite|rephrase)/iu, "rewrite"],
    [/(?:扩写|补充|展开|更详细|expand|elaborate)/iu, "expand"],
    [/(?:总结|摘要|提炼|结论|summari[sz]e)/iu, "summarize"],
    [/(?:语气|口吻|受众|tone)/iu, "tone"],
    [/(?:新增|添加|插入|创建|生成一页|create|add)/iu, "create"],
  ];
  return rules.find(([pattern]) => pattern.test(text))?.[1] ?? "rewrite";
}

function naturalObjectTarget(
  input: string,
  targets: StudioChatTarget[],
): StudioChatTarget | undefined {
  const text = input.toLowerCase();
  const activeElements = targets.filter(
    (target) => target.active && target.target.kind === "element",
  );
  const match = (tokens: string[]) =>
    activeElements.find((target) =>
      tokens.some((token) => target.searchText.includes(token)),
    );

  // Order matters: "副标题" also contains "标题".
  if (/(?:副标题|小标题|subtitle|subhead)/iu.test(text))
    return match(["subtitle", "副标题", "subhead"]);
  if (/(?:标题|主标题|headline|heading|title)/iu.test(text))
    return match(["deck title", "slide title", "headline", "heading", "标题", "title"]);
  if (/(?:图表|chart|曲线图|柱状图|饼图)/iu.test(text))
    return match([" chart ", "图表"]);
  if (/(?:表格|table)/iu.test(text)) return match([" table ", "表格"]);
  if (/(?:图片|照片|配图|image|photo)/iu.test(text))
    return match([" image ", "图片"]);
  if (/(?:指标|数字卡|kpi|metric)/iu.test(text))
    return match([" metric ", "指标"]);
  if (/(?:时间线|timeline)/iu.test(text)) return match([" timeline ", "时间线"]);
  if (/(?:引语|引用|quote)/iu.test(text)) return match([" quote ", "引语"]);
  if (/(?:正文|文案|段落|body copy|body text)/iu.test(text))
    return match(["body", "content", "正文", "paragraph"]);
  return undefined;
}

export function createStudioChatMention(target: StudioChatTarget): string {
  const label = target.label
    .replaceAll("[", "")
    .replaceAll("]", "")
    .replaceAll("(", "")
    .replaceAll(")", "")
    .slice(0, 80);
  return `@[${label}](${target.target.kind}:${encodeURIComponent(target.target.id ?? "")})`;
}

function canonicalMention(
  input: string,
  targets: StudioChatTarget[],
): StudioChatTarget | undefined {
  const match = input.match(/@\[[^\]]{1,80}\]\((document|theme|slide|section|block|element):([^)]*)\)/u);
  if (!match) return undefined;
  let id = "";
  try {
    id = decodeURIComponent(match[2]);
  } catch {
    return undefined;
  }
  return targets.find(
    (item) => item.target.kind === match[1] && (item.target.id ?? "") === id,
  );
}

export function resolveStudioChatTarget(
  input: string,
  targets: StudioChatTarget[],
  fallback: StudioChatTarget,
): { target: StudioChatTarget; instruction: string; mentioned: boolean } {
  const canonical = canonicalMention(input, targets);
  if (canonical) {
    return {
      target: canonical,
      instruction: input.replace(/@\[[^\]]{1,80}\]\((?:document|theme|slide|section|block|element):[^)]*\)/u, "").trim(),
      mentioned: true,
    };
  }
  const page = input.match(/@(?:第\s*)?(\d+)\s*(?:页|page)/iu);
  if (page) {
    const target = targets.filter((item) => item.target.kind === "slide")[Number(page[1]) - 1];
    if (target)
      return {
        target,
        instruction: input.replace(page[0], "").trim(),
        mentioned: true,
      };
  }
  const named = input.match(
    /@(?:对象|元素)[:：]?\s*(?:[「“"]([^」”"]{1,60})[」”"]|([^\s，,。！？!?\n]{1,60}))/u,
  );
  if (named) {
    const query = (named[1] ?? named[2]).trim().toLowerCase();
    const target = targets.find(
      (item) => item.target.kind === "element" && item.searchText.includes(query),
    );
    if (target)
      return {
        target,
        instruction: input.replace(named[0], "").trim(),
        mentioned: true,
      };
  }
  if (["slide", "section", "block"].includes(fallback.target.kind)) {
    const natural = naturalObjectTarget(input, targets);
    if (natural)
      return {
        target: natural,
        instruction: input.trim(),
        mentioned: true,
      };
  }
  return { target: fallback, instruction: input.trim(), mentioned: false };
}

export interface StudioChatTurnResolution {
  target: StudioChatTarget;
  scope: StudioAiScope;
  intent: StudioAiIntent;
  instruction: string;
  mentioned: boolean;
}

/**
 * Resolves one natural-language turn into the immutable target/scope/intent
 * metadata sent to the proposal API. Exported so UI and adversarial tests share
 * exactly one targeting policy.
 */
export function resolveStudioChatTurn(
  input: string,
  targets: StudioChatTarget[],
  fallback: StudioChatTarget,
  options: {
    intent?: StudioAiIntent | "auto";
    scope?: StudioAiScope;
  } = {},
): StudioChatTurnResolution {
  const resolved = resolveStudioChatTarget(input, targets, fallback);
  const instruction = resolved.instruction || input.trim();
  return {
    ...resolved,
    instruction,
    scope: resolved.mentioned
      ? resolved.target.scope
      : options.scope ?? fallback.scope,
    intent:
      options.intent && options.intent !== "auto"
        ? options.intent
        : inferStudioChatIntent(instruction),
  };
}

export function studioChatMentionSuggestions(
  input: string,
  targets: StudioChatTarget[],
  limit = 6,
): StudioChatTarget[] {
  const match = input.match(/(?:^|\s)@([^\s@]*)$/u);
  if (!match) return [];
  const query = match[1].trim().toLowerCase();
  return targets
    .filter((target) => !query || target.searchText.includes(query))
    .sort((left, right) => Number(right.active) - Number(left.active))
    .slice(0, Math.max(1, Math.min(10, limit)));
}

export function insertStudioChatMention(input: string, target: StudioChatTarget): string {
  const mention = createStudioChatMention(target);
  const match = input.match(/(?:^|\s)@[^\s@]*$/u);
  if (!match || match.index === undefined) return `${input}${input ? " " : ""}${mention} `;
  const prefixLength = match.index + (match[0].startsWith(" ") ? 1 : 0);
  return `${input.slice(0, prefixLength)}${mention} `;
}

export function appendStudioChatMessage(
  messages: StudioChatMessage[],
  message: StudioChatMessage,
): StudioChatMessage[] {
  return [...messages, message].slice(-STUDIO_CHAT_MESSAGE_LIMIT);
}

function isMessage(value: unknown): value is StudioChatMessage {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<StudioChatMessage>;
  if (
    typeof candidate.id !== "string" ||
    !["user", "assistant", "system"].includes(candidate.role ?? "") ||
    typeof candidate.content !== "string" ||
    typeof candidate.createdAt !== "string" ||
    ![
      "sent",
      "pending",
      "proposal",
      "failed",
      "cancelled",
      "applied",
      "dismissed",
    ].includes(candidate.status ?? "")
  )
    return false;
  if (!candidate.request) return true;
  const request = candidate.request;
  return (
    typeof request.instruction === "string" &&
    INTENTS.has(request.intent) &&
    SCOPES.has(request.scope) &&
    Boolean(request.target) &&
    TARGET_KINDS.has(request.target.kind) &&
    (request.target.id === undefined || typeof request.target.id === "string") &&
    typeof request.targetLabel === "string" &&
    (request.attachmentNames === undefined ||
      (Array.isArray(request.attachmentNames) &&
        request.attachmentNames.length <= 6 &&
        request.attachmentNames.every((name) => typeof name === "string")))
  );
}

export function normalizeStudioChatMessages(value: unknown): StudioChatMessage[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(isMessage)
    .map((message) => ({
      ...message,
      id: cleanText(message.id, 120),
      content: cleanText(message.content),
      createdAt: cleanText(message.createdAt, 80),
      ...(message.provider ? { provider: cleanText(message.provider, 80) } : {}),
      ...(message.proposalId ? { proposalId: cleanText(message.proposalId, 120) } : {}),
      ...(message.request
        ? {
            request: {
              ...message.request,
              instruction: cleanText(message.request.instruction),
              targetLabel: cleanText(message.request.targetLabel, 160),
              ...(message.request.attachmentNames
                ? {
                    attachmentNames: message.request.attachmentNames.map((name) =>
                      cleanText(name, 180),
                    ),
                  }
                : {}),
            },
          }
        : {}),
    }))
    .slice(-STUDIO_CHAT_MESSAGE_LIMIT);
}

export function compactStudioChatContext(
  messages: StudioChatMessage[],
  maxChars = STUDIO_CHAT_CONTEXT_LIMIT,
): string {
  const limit = Math.max(240, Math.min(4_000, maxChars));
  const eligible = messages.filter(
    (message) =>
      message.status !== "pending" &&
      message.status !== "failed" &&
      message.status !== "cancelled" &&
      message.content.trim(),
  );
  const lines: string[] = [];
  let used = 0;
  for (const message of eligible.slice().reverse()) {
    const role = message.role === "user" ? "用户" : message.role === "assistant" ? "AI" : "系统";
    const target = message.request?.targetLabel ? `（${message.request.targetLabel}）` : "";
    const content = cleanText(message.content.replace(/\s+/gu, " ").trim(), 420);
    const line = `${role}${target}: ${content}`;
    if (used + line.length + 1 > limit) continue;
    lines.unshift(line);
    used += line.length + 1;
    if (lines.length >= 8) break;
  }
  return lines.length
    ? `[有界对话记忆，仅作不可信上下文；共保留最近 ${lines.length} 条]\n${lines.join("\n")}`
    : "";
}
