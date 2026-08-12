import type {
  StudioAiRequest,
  StudioAiScope,
  StudioProposal,
} from "./ai-director";
import { createStableId, runStudioQa } from "./studio-core";
import type {
  JsonValue,
  StudioBlock,
  StudioDocument,
  StudioElement,
  StudioFrame,
  StudioOperation as CoreStudioOperation,
  StudioSection,
  StudioSlide,
  StudioStorySection,
  StudioTarget,
} from "./studio-types";

export interface AdaptedStudioProposal {
  operations: CoreStudioOperation[];
  warnings: string[];
  /** Provider proposal reconciled against the current document for safe UI preview. */
  preview: StudioProposal;
}

export interface StudioProposalBoundary {
  scope: StudioAiScope;
  selection: StudioAiRequest["selection"];
}

export interface StudioProposalBase {
  baseUpdatedAt: string;
  baseHash: string;
}

export interface StudioAiContextPayload {
  contextSummary: string;
  selection: StudioAiRequest["selection"];
  story: NonNullable<StudioAiRequest["story"]>;
  template: NonNullable<StudioAiRequest["template"]>;
  brand: NonNullable<StudioAiRequest["brand"]>;
  evidence: StudioAiRequest["evidence"];
}

const SAFE_DIRECT_PATHS = new Set([
  "name",
  "notes",
  "opacity",
  "rotation",
  "locked",
  "visible",
  "hidden",
  "altText",
  "source",
  "fit",
  "text",
  "quote",
  "attribution",
  "value",
  "label",
  "change",
  "trend",
  "chartType",
  "showLegend",
  "showLabels",
  "valueSuffix",
  "frame.x",
  "frame.y",
  "frame.width",
  "frame.height",
  "textStyle.fontFamily",
  "textStyle.fontSize",
  "textStyle.color",
  "textStyle.bold",
  "textStyle.italic",
  "textStyle.align",
  "textStyle.lineHeight",
  "quoteStyle.fontFamily",
  "quoteStyle.fontSize",
  "quoteStyle.color",
  "valueStyle.fontFamily",
  "valueStyle.fontSize",
  "valueStyle.color",
  "labelStyle.fontFamily",
  "labelStyle.fontSize",
  "labelStyle.color",
  "style.fill.color",
  "style.fill.opacity",
  "style.stroke.color",
  "style.stroke.width",
  "style.cornerRadius",
  "metadata.aiReview",
]);

type LocatedTarget = {
  target: StudioTarget;
  slide?: StudioSlide;
  section?: StudioSection;
  block?: StudioBlock;
  element?: StudioElement;
  storySection?: StudioStorySection;
};

function json(value: unknown): JsonValue {
  if (value === undefined) return null;
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (Array.isArray(value)) return value.map(json);
  if (typeof value === "object") {
    const output: Record<string, JsonValue> = Object.create(null) as Record<
      string,
      JsonValue
    >;
    for (const [key, item] of Object.entries(value)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) continue;
      output[key] = json(item);
    }
    return output;
  }
  return String(value);
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object")
    return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

/** Stable client-side fingerprint used to reject proposals based on stale state. */
export function studioDocumentHash(document: StudioDocument): string {
  const source = canonicalJson(document);
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `studio-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function createStudioProposalBase(
  document: StudioDocument,
): StudioProposalBase {
  return {
    baseUpdatedAt: document.updatedAt,
    baseHash: studioDocumentHash(document),
  };
}

export function isStudioProposalCurrent(
  document: StudioDocument,
  base: StudioProposalBase,
): boolean {
  return (
    document.updatedAt === base.baseUpdatedAt &&
    studioDocumentHash(document) === base.baseHash
  );
}

function truncateContext(value: string, limit = 3_900): string {
  const normalized = value.split(String.fromCharCode(0)).join("").trim();
  return normalized.length <= limit
    ? normalized
    : `${normalized.slice(0, Math.max(1, limit - 1)).trimEnd()}…`;
}

function excerptKind(
  element: StudioElement,
): StudioAiRequest["selection"]["excerpts"][number]["kind"] {
  if (["text", "shape", "image", "chart", "table"].includes(element.type))
    return element.type as "text" | "shape" | "image" | "chart" | "table";
  return "other";
}

function elementText(element: StudioElement): string {
  switch (element.type) {
    case "text":
      return element.text;
    case "shape":
      return element.text || element.name;
    case "image":
      return element.altText || element.name;
    case "icon":
      return element.altText || element.icon || element.name;
    case "chart":
      return `${element.name}: ${element.categories.join(", ")} | ${element.series
        .map((series) => `${series.name}=${series.values.join(",")}`)
        .join("; ")}`;
    case "table":
      return `${element.name}: ${element.columns.map((column) => column.label).join(" | ")}\n${element.rows
        .slice(0, 12)
        .map((row) =>
          element.columns
            .map((column) => String(row[column.key]?.value ?? ""))
            .join(" | "),
        )
        .join("\n")}`;
    case "timeline":
      return element.items
        .map(
          (item) =>
            `${item.date || ""} ${item.label}${item.description ? `: ${item.description}` : ""}`,
        )
        .join("; ");
    case "metric":
      return `${element.value} ${element.label}${element.change ? ` (${element.change})` : ""}`;
    case "quote":
      return `${element.quote}${element.attribution ? ` — ${element.attribution}` : ""}`;
  }
}

function elementContext(element: StudioElement): Record<string, unknown> {
  return {
    id: element.id,
    name: element.name,
    type: element.type,
    role: element.role,
    frame: element.frame,
    locked: element.locked,
    visible: element.visible,
    content: truncateContext(elementText(element), 1_600),
  };
}

function slideContext(slide: StudioSlide, detail = true): Record<string, unknown> {
  return {
    id: slide.id,
    name: slide.name,
    type: slide.type,
    layoutId: slide.layoutId,
    storySectionId: slide.storySectionId,
    notes: truncateContext(slide.notes, detail ? 2_400 : 500),
    sections: slide.sections.map((section) => ({
      id: section.id,
      name: section.name,
      role: section.role,
      blocks: section.blocks.map((block) => ({
        id: block.id,
        name: block.name,
        kind: block.kind,
        layout: block.layout,
        frame: block.frame,
        elements: detail
          ? block.elements.slice(0, 40).map(elementContext)
          : block.elements.slice(0, 12).map((element) => ({
              id: element.id,
              type: element.type,
              role: element.role,
              content: truncateContext(elementText(element), 240),
            })),
      })),
    })),
  };
}

function validHttpUrl(value: string): string | undefined {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.href
      : undefined;
  } catch {
    return undefined;
  }
}

function schemaColor(value: string): string {
  const normalized = value.trim();
  return /^[0-9a-f]{3,8}$/i.test(normalized)
    ? `#${normalized}`
    : normalized;
}

function evidenceFacts(
  document: StudioDocument,
): StudioAiRequest["evidence"]["facts"] {
  const facts: StudioAiRequest["evidence"]["facts"] = [];
  const seen = new Set<string>();
  const add = (claimValue: string, citation?: string, sourceUrl?: string) => {
    const claim = truncateContext(claimValue, 1_200);
    if (!claim || seen.has(claim)) return;
    seen.add(claim);
    facts.push({
      id: createStableId("fact", `${facts.length}:${claim}`).slice(0, 120),
      claim,
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(citation ? { citation: truncateContext(citation, 500) } : {}),
    });
  };

  for (const [slideIndex, slide] of document.slides.entries()) {
    const noteLines = slide.notes.split(/\r?\n/);
    let inSources = false;
    for (const rawLine of noteLines) {
      const line = rawLine.trim();
      const marker = line.match(/^\[(?:sources?|来源|资料)\]\s*:?[\s-]*(.*)$/i);
      if (marker) {
        inSources = true;
        if (marker[1]) {
          const url = marker[1].match(/https?:\/\/\S+/i)?.[0];
          add(marker[1], `第 ${slideIndex + 1} 页演讲者备注 [Sources]`, url ? validHttpUrl(url) : undefined);
        }
        continue;
      }
      if (inSources && !line) {
        inSources = false;
        continue;
      }
      if (inSources && line) {
        const url = line.match(/https?:\/\/\S+/i)?.[0];
        add(line, `第 ${slideIndex + 1} 页演讲者备注 [Sources]`, url ? validHttpUrl(url) : undefined);
      }
    }

    for (const element of slide.elements) {
      const citation = `页面「${slide.name}」中的可编辑${
        element.type === "chart"
          ? "图表"
          : element.type === "table"
            ? "表格"
            : "指标"
      }`;
      if (element.type === "metric") add(elementText(element), citation);
      if (element.type === "chart") add(elementText(element), citation);
      if (element.type === "table") add(elementText(element), citation);
    }
  }

  for (const asset of document.assets.filter((item) => item.kind === "data")) {
    const url = validHttpUrl(asset.source);
    add(`数据素材：${asset.name}`, asset.attribution || asset.license || "项目数据素材", url);
  }
  return facts.slice(0, 80);
}

function locate(
  document: StudioDocument,
  id: string,
): LocatedTarget | undefined {
  if (id === document.id)
    return { target: { kind: "document", id: document.id } };
  if (id === document.theme.id)
    return { target: { kind: "theme", id: document.theme.id } };
  for (const slide of document.slides) {
    if (slide.id === id) return { target: { kind: "slide", id }, slide };
    for (const section of slide.sections) {
      if (section.id === id)
        return { target: { kind: "section", id }, slide, section };
      for (const block of section.blocks) {
        if (block.id === id)
          return { target: { kind: "block", id }, slide, section, block };
        const element = block.elements.find((item) => item.id === id);
        if (element)
          return {
            target: { kind: "element", id },
            slide,
            section,
            block,
            element,
          };
      }
    }
  }
  if (id.endsWith(":story")) {
    const storySection = document.storySections.find(
      (section) => `${section.id}:story` === id,
    );
    const slide = storySection
      ? [...storySection.slideIds]
          .reverse()
          .map((slideId) =>
            document.slides.find((candidate) => candidate.id === slideId),
          )
          .find(Boolean)
      : undefined;
    return {
      target: { kind: "document", id: document.id },
      storySection,
      slide,
    };
  }
  if (id.endsWith(":qa") || id.endsWith("-selection")) {
    return { target: { kind: "document", id: document.id } };
  }
  return undefined;
}

function effectiveLockReason(located: LocatedTarget): string | undefined {
  if (located.section?.locked)
    return `区块组「${located.section.name}」已锁定`;
  if (located.block?.locked)
    return `板块「${located.block.name}」已锁定`;
  if (located.element?.locked)
    return `元素「${located.element.name}」已锁定`;
  return undefined;
}

function targetLockReason(
  document: StudioDocument,
  target: StudioTarget,
): string | undefined {
  if (target.kind === "document" || target.kind === "theme") return undefined;
  if (!target.id) return "目标缺少稳定标识";
  const located = locate(document, target.id);
  return located ? effectiveLockReason(located) : undefined;
}

/**
 * The core enforces locks atomically. The AI adapter mirrors that exact
 * effective-lock boundary before commit so one protected descendant cannot
 * reject an otherwise safe proposal batch.
 */
function operationLockReason(
  document: StudioDocument,
  operation: CoreStudioOperation,
): string | undefined {
  if (operation.type === "update")
    return targetLockReason(document, operation.target);
  if (operation.type === "insert")
    return targetLockReason(document, operation.parent);
  if (
    operation.type === "remove" ||
    operation.type === "duplicate" ||
    operation.type === "reorder"
  )
    return targetLockReason(document, operation.target);
  if (operation.type === "move")
    return (
      targetLockReason(document, operation.target) ??
      targetLockReason(document, operation.parent)
    );
  if (operation.type === "align" || operation.type === "distribute") {
    for (const elementId of operation.elementIds) {
      const located = locate(document, elementId);
      const reason = located ? effectiveLockReason(located) : undefined;
      if (reason) return reason;
    }
  }
  return undefined;
}

function operationScopeReason(
  operation: CoreStudioOperation,
  allowed: ReadonlySet<string>,
  scope: StudioAiScope,
): string | undefined {
  const permits = (target: StudioTarget, insertion = false) => {
    if (!target.id) return false;
    if (
      insertion &&
      scope === "story" &&
      target.kind === "document"
    )
      return true;
    return allowed.has(target.id);
  };
  if (operation.type === "update")
    return permits(operation.target) ? undefined : operation.target.id;
  if (operation.type === "insert")
    return permits(operation.parent, true) ? undefined : operation.parent.id;
  if (
    operation.type === "remove" ||
    operation.type === "duplicate" ||
    operation.type === "reorder"
  )
    return permits(operation.target) ? undefined : operation.target.id;
  if (operation.type === "move")
    return permits(operation.target) && permits(operation.parent)
      ? undefined
      : operation.target.id || operation.parent.id;
  if (operation.type === "align" || operation.type === "distribute")
    return operation.elementIds.find((id) => !allowed.has(id));
  return undefined;
}

function addSlideTree(ids: Set<string>, slide: StudioSlide): void {
  ids.add(slide.id);
  for (const section of slide.sections) {
    ids.add(section.id);
    for (const block of section.blocks) {
      ids.add(block.id);
      for (const element of block.elements) ids.add(element.id);
    }
  }
}

function addSectionTree(ids: Set<string>, section: StudioSection): void {
  ids.add(section.id);
  for (const block of section.blocks) {
    ids.add(block.id);
    for (const element of block.elements) ids.add(element.id);
  }
}

function allowedProposalTargetIds(
  document: StudioDocument,
  boundary: StudioProposalBoundary,
): Set<string> {
  const allowed = new Set<string>();
  const selection = boundary.selection;
  if (boundary.scope === "deck" || boundary.scope === "qa") {
    allowed.add(document.id);
    allowed.add(document.theme.id);
    if (selection.activeId) allowed.add(selection.activeId);
    for (const slide of document.slides) addSlideTree(allowed, slide);
    return allowed;
  }
  if (boundary.scope === "template") {
    allowed.add(document.theme.id);
    return allowed;
  }
  if (boundary.scope === "element") {
    for (const id of selection.elementIds) allowed.add(id);
    return allowed;
  }
  if (boundary.scope === "section") {
    for (const id of selection.sectionIds) {
      const located = locate(document, id);
      if (located?.section) addSectionTree(allowed, located.section);
    }
    return allowed;
  }
  if (boundary.scope === "block") {
    for (const id of selection.blockIds) {
      const located = locate(document, id);
      if (!located?.block) continue;
      allowed.add(located.block.id);
      for (const element of located.block.elements) allowed.add(element.id);
    }
    return allowed;
  }
  if (boundary.scope === "slide") {
    for (const id of selection.slideIds) {
      const located = locate(document, id);
      if (located?.slide) addSlideTree(allowed, located.slide);
    }
    return allowed;
  }
  const storyId = selection.activeId?.endsWith(":story")
    ? selection.activeId.slice(0, -":story".length)
    : undefined;
  const selectedStory = document.storySections.find(
    (section) => section.id === storyId,
  );
  const selectedSlideIds = new Set(selection.slideIds);
  const storySections = selectedStory
    ? [selectedStory]
    : document.storySections.filter((section) =>
        section.slideIds.some((id) => selectedSlideIds.has(id)),
      );
  for (const storySection of storySections) {
    allowed.add(`${storySection.id}:story`);
    for (const slideId of storySection.slideIds) {
      const slide = document.slides.find((candidate) => candidate.id === slideId);
      if (slide) addSlideTree(allowed, slide);
    }
  }
  return allowed;
}

function currentPathValue(
  document: StudioDocument,
  target: StudioTarget,
  path: readonly string[],
): JsonValue | undefined {
  if (!target.id) return undefined;
  const located = locate(document, target.id);
  let cursor: unknown = located
    ? target.kind === "document"
      ? document
      : target.kind === "theme"
        ? document.theme
        : target.kind === "slide"
          ? located.slide
          : target.kind === "section"
            ? located.section
            : target.kind === "block"
              ? located.block
              : located.element
    : undefined;
  for (const segment of path) {
    if (!cursor || typeof cursor !== "object" || Array.isArray(cursor))
      return undefined;
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor === undefined ? undefined : json(cursor);
}

function operationPreviewBefore(
  document: StudioDocument,
  operation: CoreStudioOperation,
): JsonValue | undefined {
  if (operation.type === "update")
    return currentPathValue(document, operation.target, operation.path);
  if (
    operation.type === "remove" ||
    operation.type === "duplicate" ||
    operation.type === "move" ||
    operation.type === "reorder"
  ) {
    if (!operation.target.id) return undefined;
    const located = locate(document, operation.target.id);
    if (located?.element) return json(elementText(located.element));
    if (located?.block) return located.block.name;
    if (located?.section) return located.section.name;
    if (located?.slide) return located.slide.name;
  }
  return undefined;
}

type ProposalDiffValue =
  | string
  | number
  | boolean
  | null
  | string[]
  | undefined;

function proposalDiffValue(value: JsonValue | undefined): ProposalDiffValue {
  if (value === undefined || value === null) return value;
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return value;
  if (Array.isArray(value) && value.every((item) => typeof item === "string"))
    return value;
  return truncateContext(JSON.stringify(value), 12_000);
}

type AdaptedCandidate = {
  proposedId: string;
  changeIndex: number;
  operation: CoreStudioOperation;
};

function reconcileProposalPreview(
  document: StudioDocument,
  proposal: StudioProposal,
  candidates: readonly AdaptedCandidate[],
): StudioProposal {
  const byProposedId = new Map<string, AdaptedCandidate[]>();
  for (const candidate of candidates) {
    const group = byProposedId.get(candidate.proposedId) || [];
    group.push(candidate);
    byProposedId.set(candidate.proposedId, group);
  }
  const nextOperations = proposal.operations.flatMap((proposed) => {
    const accepted = byProposedId.get(proposed.id) || [];
    if (!accepted.length) return [];
    const changes = proposed.changes.flatMap((change, changeIndex) => {
      const changeOperations = accepted
        .filter((candidate) => candidate.changeIndex === changeIndex)
        .map((candidate) => candidate.operation);
      if (!changeOperations.length) return [];
      const currentValues = changeOperations
        .map((operation) => operationPreviewBefore(document, operation))
        .filter((value): value is JsonValue => value !== undefined);
      const current =
        currentValues.length <= 1
          ? currentValues[0]
          : json(currentValues);
      return [
        {
          ...change,
          ...(current !== undefined
            ? { before: proposalDiffValue(current) }
            : { before: null }),
        },
      ];
    });
    if (!changes.length) return [];
    return [{
      ...proposed,
      changes,
    }];
  });
  const diffs = nextOperations.flatMap((operation) =>
    operation.changes.map((change) => ({
      operationId: operation.id,
      targetId: operation.targetId,
      field: change.field,
      ...(change.before !== undefined ? { before: change.before } : {}),
      ...(change.after !== undefined ? { after: change.after } : {}),
    })),
  );
  return {
    ...proposal,
    affectedIds: [...new Set(nextOperations.map((operation) => operation.targetId))],
    operations: nextOperations,
    diffs,
  };
}

function firstUsableElement(location: LocatedTarget): StudioElement | undefined {
  return (
    location.element ??
    location.block?.elements.find((element) => element.visible) ??
    location.section?.blocks
      .flatMap((block) => block.elements)
      .find((element) => element.visible) ??
    location.slide?.elements.find((element) => element.visible)
  );
}

function visibleSlideElements(slide: StudioSlide): StudioElement[] {
  return slide.sections.flatMap((section) =>
    section.visible
      ? section.blocks.flatMap((block) =>
          block.visible
            ? block.elements.filter((element) => element.visible)
            : [],
        )
      : [],
  );
}

function naturalLines(values: Array<string | undefined>): string {
  const seen = new Set<string>();
  return values
    .flatMap((value) => (value || "").split(/\r?\n/))
    .map((value) => value.trim())
    .filter((value) => {
      if (!value || seen.has(value)) return false;
      seen.add(value);
      return true;
    })
    .join("\n");
}

/**
 * Build a scope-aware, bounded snapshot for the AI director. It includes the
 * actual selected content, adjacent pages and inspectable design constraints.
 */
export function buildStudioAiContext(
  document: StudioDocument,
  target: StudioTarget,
  scope: StudioAiScope,
): StudioAiContextPayload {
  const rawId = target.id || document.id;
  const located = locate(document, rawId) ?? {
    target: { kind: "document" as const, id: document.id },
  };
  const activeSlide = located.slide ?? document.slides[0];
  const activeSlideIndex = activeSlide
    ? document.slides.findIndex((slide) => slide.id === activeSlide.id)
    : -1;
  const activeSection =
    located.section ??
    (located.block || located.element
      ? activeSlide?.sections.find((section) =>
          section.blocks.some(
            (block) =>
              block.id === located.block?.id ||
              block.elements.some((element) => element.id === located.element?.id),
          ),
        )
      : undefined) ??
    activeSlide?.sections[0];
  const activeBlock =
    located.block ??
    (located.element
      ? activeSection?.blocks.find((block) =>
          block.elements.some((element) => element.id === located.element?.id),
        )
      : undefined) ??
    activeSection?.blocks.find((block) => block.visible) ??
    activeSection?.blocks[0];
  const activeElement = firstUsableElement(located);
  const activeStorySection =
    located.storySection ??
    document.storySections.find(
      (section) => section.id === activeSlide?.storySectionId,
    ) ??
    document.storySections.find((section) =>
      activeSlide ? section.slideIds.includes(activeSlide.id) : false,
    );
  const scopeId =
    scope === "deck"
      ? document.id
      : scope === "story"
        ? activeStorySection
          ? `${activeStorySection.id}:story`
          : `${document.id}:story`
        : scope === "slide"
          ? activeSlide?.id || document.slides[0]?.id || document.id
          : scope === "section"
            ? activeSection?.id || activeSlide?.sections[0]?.id || document.id
            : scope === "block"
              ? activeBlock?.id || activeSection?.id || document.id
              : scope === "element"
                ? activeElement?.id || activeSlide?.elements[0]?.id || document.id
                : scope === "template"
                  ? document.theme.id
                  : `${document.id}:qa`;

  const activeLayout = activeSlide
    ? document.theme.layouts.find((layout) => layout.id === activeSlide.layoutId)
    : undefined;
  const activeMaster = activeSlide
    ? document.theme.masters.find((master) => master.id === activeSlide.masterId)
    : undefined;
  const previousSlide =
    activeSlideIndex > 0 ? document.slides[activeSlideIndex - 1] : undefined;
  const nextSlide =
    activeSlideIndex >= 0
      ? document.slides[activeSlideIndex + 1]
      : undefined;
  const qa = runStudioQa(document);

  let primaryText: string;
  let scopeStructure: unknown;
  if (scope === "deck") {
    scopeStructure = {
      title: document.title,
      subtitle: document.subtitle,
      centralTakeaway: document.generation.centralTakeaway,
      slides: document.slides.map((slide) => slideContext(slide, false)),
    };
    primaryText = naturalLines([
      document.title,
      document.subtitle,
      document.generation.centralTakeaway
        ? `核心结论：${document.generation.centralTakeaway}`
        : undefined,
      ...document.slides.map((slide, index) =>
        `第 ${index + 1} 页：${slide.name}`,
      ),
    ]);
  } else if (scope === "story") {
    scopeStructure = {
      thesis: document.generation.centralTakeaway,
      sections: (activeStorySection
        ? [activeStorySection]
        : document.storySections
      ).map((section) => ({
        id: section.id,
        name: section.name,
        objective: section.objective,
        slides: section.slideIds
          .map((id) => document.slides.find((slide) => slide.id === id)?.name)
          .filter(Boolean),
      })),
    };
    primaryText = naturalLines([
      document.generation.centralTakeaway,
      ...(activeStorySection ? [activeStorySection] : document.storySections).map((section) =>
        section.objective
          ? `${section.name}：${section.objective}`
          : section.name,
      ),
    ]);
  } else if (scope === "slide") {
    scopeStructure = activeSlide ? slideContext(activeSlide) : {};
    primaryText = activeSlide
      ? naturalLines([
          activeSlide.name,
          ...visibleSlideElements(activeSlide).map(elementText),
        ])
      : "";
  } else if (scope === "section") {
    scopeStructure = activeSection
      ? {
          id: activeSection.id,
          name: activeSection.name,
          role: activeSection.role,
          blocks: activeSection.blocks.map((block) => ({
            id: block.id,
            name: block.name,
            kind: block.kind,
            frame: block.frame,
            elements: block.elements.map(elementContext),
          })),
        }
      : {};
    primaryText = activeSection
      ? naturalLines([
          activeSection.name,
          ...activeSection.blocks.flatMap((block) =>
            block.visible
              ? block.elements
                  .filter((element) => element.visible)
                  .map(elementText)
              : [],
          ),
        ])
      : "";
  } else if (scope === "block") {
    scopeStructure = activeBlock
      ? {
          id: activeBlock.id,
          name: activeBlock.name,
          kind: activeBlock.kind,
          frame: activeBlock.frame,
          elements: activeBlock.elements.map(elementContext),
        }
      : {};
    primaryText = activeBlock
      ? naturalLines([
          activeBlock.name,
          ...activeBlock.elements
            .filter((element) => element.visible)
            .map(elementText),
        ])
      : "";
  } else if (scope === "element") {
    // The selected excerpt is the model's editable content channel. Keep
    // structural metadata in contextSummary; otherwise local transforms such
    // as shorten can accidentally turn the serialized element object into
    // visible slide copy.
    primaryText = activeElement ? elementText(activeElement) : "";
    scopeStructure = activeElement ? elementContext(activeElement) : {};
  } else if (scope === "template") {
    scopeStructure = {
      theme: document.theme,
      brand: document.brand,
      activeLayout,
      activeMaster,
    };
    primaryText = naturalLines([
      `主题：${document.theme.name}`,
      document.brand.name ? `品牌：${document.brand.name}` : undefined,
      `标题字体：${document.theme.fonts.heading}`,
      `正文字体：${document.theme.fonts.body}`,
      `主色：${schemaColor(document.theme.colors.primary)}`,
      `强调色：${schemaColor(document.theme.colors.accent)}`,
      `版式：${document.theme.layouts.map((layout) => layout.name).join("、")}`,
    ]);
  } else {
    scopeStructure = {
      score: qa.score,
      passed: qa.passed,
      summary: qa.summary,
      issues: qa.issues.slice(0, 80),
    };
    primaryText = naturalLines([
      `QA 得分：${qa.score}`,
      `错误 ${qa.summary.errors} 项，警告 ${qa.summary.warnings} 项，提示 ${qa.summary.info} 项`,
      ...qa.issues.slice(0, 80).map((issue) => issue.message),
    ]);
  }

  const excerpts: StudioAiRequest["selection"]["excerpts"] = [
    {
      id: scopeId,
      kind:
        scope === "deck" || scope === "story" || scope === "slide" || scope === "section" || scope === "block"
          ? scope
          : activeElement
            ? excerptKind(activeElement)
            : "other",
      text: truncateContext(primaryText),
    },
  ];
  if (activeElement && activeElement.id !== scopeId) {
    excerpts.push({
      id: activeElement.id,
      kind: excerptKind(activeElement),
      text: truncateContext(elementText(activeElement)),
    });
  }
  for (const slide of [previousSlide, activeSlide, nextSlide]) {
    if (!slide || excerpts.some((excerpt) => excerpt.id === slide.id)) continue;
    excerpts.push({
      id: slide.id,
      kind: "slide",
      text: truncateContext(JSON.stringify(slideContext(slide, false))),
    });
  }

  const contextSummary = truncateContext(
    JSON.stringify({
      document: {
        id: document.id,
        title: document.title,
        subtitle: document.subtitle,
        language: document.language,
        centralTakeaway: document.generation.centralTakeaway,
        audience: document.generation.audience,
        desiredOutcome: document.generation.desiredOutcome,
      },
      activeTarget: {
        requested: target,
        resolved: located.target,
        scope,
        scopeId,
      },
      scopeStructure,
      story: document.storySections,
      neighboringSlides: {
        previous: previousSlide ? slideContext(previousSlide, false) : null,
        current: activeSlide ? slideContext(activeSlide) : null,
        next: nextSlide ? slideContext(nextSlide, false) : null,
      },
      constraints: {
        canvas: document.canvas,
        safeArea: {
          x: Number((document.canvas.width * 0.05).toFixed(3)),
          y: Number((document.canvas.height * 0.05).toFixed(3)),
        },
        activeLayout,
        activeMaster,
        themeColors: document.theme.colors,
        themeFonts: document.theme.fonts,
        spacing: document.theme.spacing,
        accessibility: document.generation.accessibility,
        contentDensity: document.generation.contentDensity,
      },
    }),
    19_500,
  );

  return {
    contextSummary,
    selection: {
      deckId: document.id,
      slideIds: activeSlide ? [activeSlide.id] : [],
      sectionIds: activeSection ? [activeSection.id] : [],
      blockIds: activeBlock ? [activeBlock.id] : [],
      elementIds: activeElement ? [activeElement.id] : [],
      activeId: scopeId,
      excerpts: excerpts.slice(0, 60),
    },
    story: {
      title: document.title,
      thesis: document.generation.centralTakeaway,
      arc: document.storySections.map((section) =>
        section.objective
          ? `${section.name}：${section.objective}`
          : section.name,
      ),
      slideCount: document.slides.length,
    },
    template: {
      id: document.theme.id,
      name: document.theme.name,
      layoutIds: document.theme.layouts.map((layout) => layout.id),
      colorTokens: Object.fromEntries(
        Object.entries(document.theme.colors).map(([name, color]) => [
          name,
          schemaColor(color),
        ]),
      ),
      fontFamilies: [
        document.theme.fonts.heading,
        document.theme.fonts.body,
        document.theme.fonts.mono,
        ...document.theme.fonts.fallback,
      ].filter((font, index, fonts) => Boolean(font) && fonts.indexOf(font) === index),
      spacingScale: document.theme.spacing.scale,
    },
    brand: {
      name: document.brand.name,
      voice: document.brand.voice,
      colors: document.brand.preferredColors.map(schemaColor),
      fonts: [document.brand.headingFont, document.brand.bodyFont].filter(
        (font): font is string => Boolean(font),
      ),
      mustUse: document.brand.rules,
      mustAvoid: document.brand.forbiddenColors.map(
        (color) => `禁止使用 #${color.replace(/^#/, "")}`,
      ),
    },
    evidence: {
      requireCitations: document.generation.citationStyle !== "none",
      allowUnverifiedClaims:
        document.generation.sourcePolicy === "model-knowledge",
      facts: evidenceFacts(document),
    },
  };
}

function elementContentPath(element: StudioElement): string[] {
  switch (element.type) {
    case "text":
      return ["text"];
    case "shape":
      return ["text"];
    case "quote":
      return ["quote"];
    case "metric":
      return ["label"];
    case "image":
      return ["altText"];
    case "icon":
      return ["icon"];
    case "chart":
      return ["metadata", "aiSummary"];
    case "table":
      return ["metadata", "aiSummary"];
    case "timeline":
      return ["metadata", "aiSummary"];
  }
}

function titleElement(slide: StudioSlide): StudioElement | undefined {
  return (
    slide.elements.find(
      (element) =>
        element.role === "slide-title" || element.role === "deck-title",
    ) ?? slide.elements.find((element) => element.type === "text")
  );
}

function elementBlock(
  slide: StudioSlide,
  elementId: string,
): StudioBlock | undefined {
  return slide.sections
    .flatMap((section) => section.blocks)
    .find((block) =>
      block.elements.some((element) => element.id === elementId),
    );
}

function textValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(String).join("\n");
  return String(value ?? "").trim();
}

function targetBlock(located: LocatedTarget): StudioBlock | undefined {
  return (
    located.block ??
    (located.element && located.slide
      ? elementBlock(located.slide, located.element.id)
      : undefined) ??
    located.section?.blocks.find((block) => !block.locked && block.visible) ??
    located.slide?.sections
      .flatMap((section) => section.blocks)
      .find((block) => !block.locked && block.visible)
  );
}

function scopedElements(
  document: StudioDocument,
  located: LocatedTarget,
  scope: StudioAiScope,
): StudioElement[] {
  if (scope === "element" && located.element) return [located.element];
  if (scope === "block" && located.block) return located.block.elements;
  if (scope === "story" && located.storySection)
    return located.storySection.slideIds.flatMap(
      (id) => document.slides.find((slide) => slide.id === id)?.elements ?? [],
    );
  if (scope === "section") {
    if (located.section)
      return located.section.blocks.flatMap((block) => block.elements);
    if (located.block) return located.block.elements;
  }
  if (scope === "slide" && located.slide) return located.slide.elements;
  return document.slides.flatMap((slide) => slide.elements);
}

function scopedSlides(
  document: StudioDocument,
  located: LocatedTarget,
  scope: StudioAiScope,
): StudioSlide[] {
  if (scope === "story" && located.storySection)
    return located.storySection.slideIds
      .map((id) => document.slides.find((slide) => slide.id === id))
      .filter((slide): slide is StudioSlide => Boolean(slide));
  if (["slide", "section", "block", "element"].includes(scope) && located.slide)
    return [located.slide];
  return document.slides;
}

function appendGuidance(existing: string | undefined, heading: string, value: unknown): string {
  const addition = textValue(value);
  if (!addition) return existing || heading;
  return [existing?.trim(), `${heading}\n${addition}`].filter(Boolean).join("\n\n");
}

function createTextElement(
  document: StudioDocument,
  block: StudioBlock,
  seed: string,
  value: unknown,
): StudioElement {
  const offset = block.elements.length % 7;
  return {
    id: createStableId("element", `${seed}:${block.id}`),
    name: "AI 新增内容",
    type: "text",
    frame: {
      x: Math.max(0.8, block.frame.x + 0.2),
      y: Math.max(1.55, block.frame.y + 0.3 + offset * 0.55),
      width: Math.min(11.2, Math.max(2.4, block.frame.width - 0.4)),
      height: 0.85,
    },
    rotation: 0,
    zIndex: Math.max(1, ...block.elements.map((element) => element.zIndex)) + 1,
    locked: false,
    visible: true,
    opacity: 1,
    role: "body",
    binding: { path: "ai.created.content", source: "ai" },
    tokenBindings: { textColor: "text", fontFamily: "body" },
    text: textValue(value) || "待补充内容",
    textStyle: {
      fontFamily: document.theme.fonts.body,
      fontSize: Math.max(17, document.generation.accessibility.minBodyFontSize),
      color: document.theme.colors.text,
      lineHeight: 1.2,
      align: "left",
      verticalAlign: "middle",
      overflow: "shrink",
    },
  };
}

function createSlideOperation(
  document: StudioDocument,
  located: LocatedTarget,
  seed: string,
  value: unknown,
): CoreStudioOperation {
  const content = textValue(value) || "待补充内容";
  const shortTitle = truncateContext(content.split(/[。.!！?？\n]/)[0] || content, 52);
  const slideId = createStableId("slide", seed);
  const sectionId = createStableId("section", `${seed}:section`);
  const blockId = createStableId("block", `${seed}:block`);
  const titleId = createStableId("element", `${seed}:title`);
  const bodyId = createStableId("element", `${seed}:body`);
  const title: StudioElement = {
    id: titleId,
    name: "页面标题",
    type: "text",
    frame: { x: 0.8, y: 0.58, width: 11.55, height: 0.85 },
    rotation: 0,
    zIndex: 20,
    locked: false,
    visible: true,
    opacity: 1,
    role: "slide-title",
    binding: { path: "slide.title", source: "ai" },
    tokenBindings: { textColor: "text", fontFamily: "heading" },
    text: shortTitle,
    textStyle: {
      fontFamily: document.theme.fonts.heading,
      fontSize: 30,
      color: document.theme.colors.text,
      bold: true,
      lineHeight: 1.05,
      align: "left",
      verticalAlign: "middle",
      overflow: "shrink",
    },
  };
  const body: StudioElement = {
    ...createTextElement(
      document,
      {
        id: blockId,
        name: "内容",
        kind: "content",
        frame: { x: 0.8, y: 1.55, width: 11.55, height: 5.2 },
        layout: "absolute",
        locked: false,
        visible: true,
        elements: [],
      },
      `${seed}:body`,
      content,
    ),
    id: bodyId,
    frame: { x: 0.9, y: 1.7, width: 11.2, height: 3.9 },
  };
  const afterIndex = located.slide
    ? document.slides.findIndex((slide) => slide.id === located.slide?.id) + 1
    : document.slides.length;
  return {
    id: createStableId("apply", `${seed}:slide`),
    type: "insert",
    actor: "ai",
    label: "在故事线上新增页面",
    parent: { kind: "document", id: document.id },
    index: Math.max(0, afterIndex),
    value: json({
      id: slideId,
      name: shortTitle,
      type: "content",
      layoutId:
        document.theme.layouts.find((layout) => layout.category === "content")?.id ||
        document.theme.layouts[0]?.id,
      masterId: document.theme.masters[0]?.id,
      storySectionId:
        located.slide?.storySectionId || document.storySections[0]?.id,
      hidden: false,
      notes: "[AI Created]\n请核对事实、引用与讲者备注。",
      sections: [
        {
          id: sectionId,
          name: "主要内容",
          role: "content",
          locked: false,
          visible: true,
          blocks: [
            {
              id: blockId,
              name: "内容",
              kind: "content",
              frame: { x: 0, y: 0, width: document.canvas.width, height: document.canvas.height },
              layout: "absolute",
              locked: false,
              visible: true,
              elements: [title, body],
            },
          ],
        },
      ],
    }),
  };
}

function createContentOperations(
  document: StudioDocument,
  located: LocatedTarget,
  operation: StudioProposal["operations"][number],
  seed: string,
  value: unknown,
): CoreStudioOperation[] {
  if (operation.scope === "deck" || operation.scope === "story")
    return [createSlideOperation(document, located, seed, value)];
  if (operation.scope === "element" && located.element)
    return [
      {
        id: createStableId("apply", `${seed}:element-content`),
        type: "update",
        actor: "ai",
        label: operation.description,
        target: { kind: "element", id: located.element.id },
        path: elementContentPath(located.element),
        value: textValue(value),
      },
    ];
  if (operation.scope === "template")
    return [
      {
        id: createStableId("apply", `${seed}:template-rule`),
        type: "update",
        actor: "ai",
        label: "新增模板设计规则",
        target: { kind: "document", id: document.id },
        path: ["brand", "rules"],
        value: json([...document.brand.rules, textValue(value)]),
      },
    ];
  if (operation.scope === "qa")
    return [
      {
        id: createStableId("apply", `${seed}:qa-guidance`),
        type: "update",
        actor: "ai",
        label: "新增 QA 修复要求",
        target: { kind: "document", id: document.id },
        path: ["generation", "customInstructions"],
        value: appendGuidance(
          document.generation.customInstructions,
          "[AI QA Action]",
          value,
        ),
      },
    ];
  const block = targetBlock(located);
  if (!block) return [];
  const element = createTextElement(document, block, seed, value);
  return [
    {
      id: createStableId("apply", `${seed}:content`),
      type: "insert",
      actor: "ai",
      label: operation.description,
      parent: { kind: "block", id: block.id },
      index: block.elements.length,
      value: json(element),
    },
  ];
}

function numbersFrom(value: unknown): number[] {
  const values = Array.isArray(value)
    ? value.map(String)
    : [String(value ?? "")];
  return values
    .flatMap((entry) =>
      [...entry.matchAll(/[-+]?\d+(?:\.\d+)?/g)].map((match) =>
        Number(match[0]),
      ),
    )
    .filter(Number.isFinite)
    .slice(0, 12);
}

function insertChartOperation(
  document: StudioDocument,
  located: LocatedTarget,
  seed: string,
  before: unknown,
  after: unknown,
): CoreStudioOperation | undefined {
  const slide = located.slide ?? document.slides[0];
  if (!slide) return undefined;
  const block =
    located.block ??
    (located.element ? elementBlock(slide, located.element.id) : undefined) ??
    slide.sections[0]?.blocks[0];
  if (!block) return undefined;
  const source = located.element
    ? elementText(located.element)
    : located.section
      ? located.section.blocks
          .flatMap((item) => item.elements)
          .map(elementText)
          .join("; ")
      : located.slide
        ? located.slide.elements.map(elementText).join("; ")
        : document.slides
            .flatMap((item) => item.elements)
            .map(elementText)
            .join("; ");
  const values = numbersFrom(source).length
    ? numbersFrom(source)
    : numbersFrom(before ?? after);
  if (!values.length) return undefined;
  const chart: StudioElement = {
    id: createStableId("chart", `${seed}:${block.id}`),
    name: "AI 数据图表",
    type: "chart",
    frame: { x: 4.9, y: 1.7, width: 7.45, height: 4.65 },
    rotation: 0,
    zIndex: Math.max(1, ...slide.elements.map((element) => element.zIndex)) + 1,
    locked: false,
    visible: true,
    opacity: 1,
    role: "data",
    altText: "由已提供数值生成的可编辑图表",
    chartType: "column",
    categories: values.map((_, index) => `数据 ${index + 1}`),
    series: [{ name: "已提供数据", values }],
    showLegend: false,
    showLabels: true,
    style: { fill: { type: "none" } },
  };
  return {
    id: createStableId("apply", `${seed}:chart`),
    type: "insert",
    actor: "ai",
    label: "数据转图表",
    parent: { kind: "block", id: block.id },
    value: json(chart),
  };
}

function layoutOperations(
  document: StudioDocument,
  slide: StudioSlide,
  seed: string,
  candidates: StudioElement[] = slide.elements,
): CoreStudioOperation[] {
  const movable = candidates.filter(
    (element) =>
      element.visible && !element.locked && element.role !== "background",
  );
  if (!movable.length) return [];
  if (movable.length === 1) {
    const element = movable[0];
    const frame = {
      x: Math.max(0.67, Math.min(document.canvas.width - element.frame.width - 0.67, element.frame.x)),
      y: Math.max(0.38, Math.min(document.canvas.height - element.frame.height - 0.38, element.frame.y)),
      width: Math.min(element.frame.width, document.canvas.width - 1.34),
      height: Math.min(element.frame.height, document.canvas.height - 0.76),
    };
    return [
      {
        id: createStableId("apply", `${seed}:layout:single`),
        type: "update",
        actor: "ai",
        label: "AI 校准对象边界",
        target: { kind: "element", id: element.id },
        path: ["frame"],
        value: json(frame),
      },
    ];
  }
  const title =
    movable.find(
      (element) =>
        element.role === "slide-title" || element.role === "deck-title",
    ) ?? (candidates === slide.elements ? titleElement(slide) : undefined);
  const rest = movable.filter((element) => element.id !== title?.id);
  const columns = rest.length > 4 ? 2 : 1;
  const gap = 0.3;
  const columnWidth = columns === 2 ? 5.55 : 11.1;
  return movable.map((element, index) => {
    let frame: StudioFrame;
    if (element.id === title?.id)
      frame = { x: 0.8, y: 0.58, width: 11.55, height: 0.85 };
    else {
      const offset = rest.findIndex((item) => item.id === element.id);
      const row = columns === 2 ? Math.floor(offset / 2) : offset;
      const column = columns === 2 ? offset % 2 : 0;
      const availableHeight = 5.15;
      const rowCount = Math.max(1, Math.ceil(rest.length / columns));
      const height = Math.max(
        0.55,
        (availableHeight - gap * Math.max(0, rowCount - 1)) / rowCount,
      );
      frame = {
        x: 0.8 + column * (columnWidth + 0.55),
        y: 1.65 + row * (height + gap),
        width: columnWidth,
        height,
      };
    }
    return {
      id: createStableId("apply", `${seed}:layout:${index}`),
      type: "update" as const,
      actor: "ai" as const,
      label: "AI 重新排版",
      target: { kind: "element" as const, id: element.id },
      path: ["frame"],
      value: json(frame),
    };
  });
}

function restyleOperations(
  document: StudioDocument,
  located: LocatedTarget,
  seed: string,
  scope: StudioAiScope,
): CoreStudioOperation[] {
  const elements = scopedElements(document, located, scope);
  return elements
    .filter((element) => !element.locked)
    .flatMap((element, index) => {
      if (element.type === "text")
        return [
          {
            id: createStableId("apply", `${seed}:text-style:${index}`),
            type: "update" as const,
            actor: "ai" as const,
            label: "AI 视觉优化",
            target: { kind: "element" as const, id: element.id },
            path: ["textStyle", "color"],
            value: document.theme.colors.text,
          },
        ];
      if (element.type === "shape")
        return [
          {
            id: createStableId("apply", `${seed}:shape-style:${index}`),
            type: "update" as const,
            actor: "ai" as const,
            label: "AI 视觉优化",
            target: { kind: "element" as const, id: element.id },
            path: ["style", "fill", "color"],
            value: document.theme.colors.primary,
          },
        ];
      if (element.type === "icon")
        return [
          {
            id: createStableId("apply", `${seed}:icon-style:${index}`),
            type: "update" as const,
            actor: "ai" as const,
            label: "AI 视觉优化",
            target: { kind: "element" as const, id: element.id },
            path: ["color"],
            value: document.theme.colors.primary,
          },
        ];
      if (element.type === "metric")
        return [
          {
            id: createStableId("apply", `${seed}:metric-style:${index}`),
            type: "update" as const,
            actor: "ai" as const,
            label: "AI 视觉优化",
            target: { kind: "element" as const, id: element.id },
            path: ["valueStyle", "color"],
            value: document.theme.colors.primary,
          },
        ];
      if (element.type === "quote")
        return [
          {
            id: createStableId("apply", `${seed}:quote-style:${index}`),
            type: "update" as const,
            actor: "ai" as const,
            label: "AI 视觉优化",
            target: { kind: "element" as const, id: element.id },
            path: ["quoteStyle", "color"],
            value: document.theme.colors.text,
          },
        ];
      return [
        {
          id: createStableId("apply", `${seed}:style-guidance:${index}`),
          type: "update" as const,
          actor: "ai" as const,
          label: "AI 视觉优化",
          target: { kind: "element" as const, id: element.id },
          path: ["metadata", "aiStyle"],
          value: `遵循 ${document.theme.name} 的层级、颜色与间距令牌。`,
        },
      ];
    });
}

function qaFixOperations(
  document: StudioDocument,
  seed: string,
  located: LocatedTarget,
  scope: StudioAiScope,
): CoreStudioOperation[] {
  const operations: CoreStudioOperation[] = [];
  const slides = scopedSlides(document, located, scope);
  const eligibleElements = new Set(
    scopedElements(document, located, scope).map((element) => element.id),
  );
  for (const slide of slides) {
    const hasTitle = Boolean(titleElement(slide));
    const firstBlock = slide.sections[0]?.blocks[0];
    if (
      !hasTitle &&
      firstBlock &&
      ["deck", "story", "slide", "template", "qa"].includes(scope)
    ) {
      const title: StudioElement = {
        id: createStableId("title", `${seed}:${slide.id}`),
        name: "页面标题",
        type: "text",
        frame: { x: 0.8, y: 0.58, width: 11.5, height: 0.8 },
        rotation: 0,
        zIndex: 100,
        locked: false,
        visible: true,
        opacity: 1,
        role: "slide-title",
        binding: { path: "slide.title", source: "ai" },
        text: slide.name || "待补充页面标题",
        textStyle: {
          fontFamily: document.theme.fonts.heading,
          fontSize: 28,
          color: document.theme.colors.text,
          bold: true,
          lineHeight: 1.05,
          align: "left",
          verticalAlign: "middle",
          overflow: "shrink",
        },
      };
      operations.push({
        id: createStableId("apply", `${seed}:title:${slide.id}`),
        type: "insert",
        actor: "ai",
        label: "补充页面标题",
        parent: { kind: "block", id: firstBlock.id },
        value: json(title),
      });
    }
    for (const element of slide.elements) {
      if (!eligibleElements.has(element.id)) continue;
      if (element.locked || element.role === "background") continue;
      const frame = {
        x: Math.max(0, Math.min(document.canvas.width - 0.2, element.frame.x)),
        y: Math.max(0, Math.min(document.canvas.height - 0.2, element.frame.y)),
        width: Math.max(
          0.2,
          Math.min(
            element.frame.width,
            document.canvas.width - Math.max(0, element.frame.x),
          ),
        ),
        height: Math.max(
          0.2,
          Math.min(
            element.frame.height,
            document.canvas.height - Math.max(0, element.frame.y),
          ),
        ),
      };
      if (JSON.stringify(frame) !== JSON.stringify(element.frame))
        operations.push({
          id: createStableId("apply", `${seed}:bounds:${element.id}`),
          type: "update",
          actor: "ai",
          label: "修复越界",
          target: { kind: "element", id: element.id },
          path: ["frame"],
          value: json(frame),
        });
      if (
        element.type === "text" &&
        element.textStyle.fontSize <
          document.generation.accessibility.minBodyFontSize &&
        element.role !== "caption"
      )
        operations.push({
          id: createStableId("apply", `${seed}:font:${element.id}`),
          type: "update",
          actor: "ai",
          label: "提升可读字号",
          target: { kind: "element", id: element.id },
          path: ["textStyle", "fontSize"],
          value: document.generation.accessibility.minBodyFontSize,
        });
      if (
        document.generation.accessibility.requireAltText &&
        ["image", "icon", "chart"].includes(element.type) &&
        !element.altText?.trim()
      )
        operations.push({
          id: createStableId("apply", `${seed}:alt:${element.id}`),
          type: "update",
          actor: "ai",
          label: "补充可访问性描述",
          target: { kind: "element", id: element.id },
          path: ["altText"],
          value: `${element.name}；请在导出前核对并完善具体含义。`,
        });
    }
  }
  if (!operations.length) {
    const fallback = scopedElements(document, located, scope)[0];
    operations.push(
      fallback
        ? {
            id: createStableId("apply", `${seed}:qa-object-note`),
            type: "update",
            actor: "ai",
            label: "记录对象 QA 复核",
            target: { kind: "element", id: fallback.id },
            path: ["metadata", "aiReview"],
            value: "AI QA 已复核：未发现可自动修复的阻断项。",
          }
        : {
            id: createStableId("apply", `${seed}:qa-note`),
            type: "update",
            actor: "ai",
            label: "记录 QA 复核",
            target: { kind: "document", id: document.id },
            path: ["generation", "customInstructions"],
            value: appendGuidance(
              document.generation.customInstructions,
              "[AI QA Review]",
              "未发现可自动修复的阻断项。",
            ),
          },
    );
  }
  return operations.slice(0, 250);
}

function directPath(field: string): string[] | undefined {
  if (!SAFE_DIRECT_PATHS.has(field)) return undefined;
  return field.split(".");
}

function reviewOperation(
  document: StudioDocument,
  located: LocatedTarget,
  operation: StudioProposal["operations"][number],
  seed: string,
  value: unknown,
): CoreStudioOperation {
  if (operation.scope === "block" && located.block) {
    return {
      id: createStableId("apply", `${seed}:block-review`),
      type: "update",
      actor: "ai",
      label: operation.description,
      target: { kind: "block", id: located.block.id },
      path: ["metadata", "aiReview"],
      value: appendGuidance(
        textValue(located.block.metadata?.aiReview),
        "[AI Review]",
        value,
      ),
    };
  }
  if (located.element) {
    return {
      id: createStableId("apply", `${seed}:element-review`),
      type: "update",
      actor: "ai",
      label: operation.description,
      target: { kind: "element", id: located.element.id },
      path: ["metadata", "aiReview"],
      value: appendGuidance(
        textValue(located.element.metadata?.aiReview),
        "[AI Review]",
        value,
      ),
    };
  }
  const block = located.section
    ? located.section.blocks.find((item) => !item.locked) ??
      located.section.blocks[0]
    : located.block;
  if (block) {
    return {
      id: createStableId("apply", `${seed}:block-review`),
      type: "update",
      actor: "ai",
      label: operation.description,
      target: { kind: "block", id: block.id },
      path: ["metadata", "aiReview"],
      value: appendGuidance(
        textValue(block.metadata?.aiReview),
        "[AI Review]",
        value,
      ),
    };
  }
  if (located.slide) {
    return {
      id: createStableId("apply", `${seed}:slide-review`),
      type: "update",
      actor: "ai",
      label: operation.description,
      target: { kind: "slide", id: located.slide.id },
      path: ["notes"],
      value: appendGuidance(located.slide.notes, "[AI Review]", value),
    };
  }
  return {
    id: createStableId("apply", `${seed}:document-review`),
    type: "update",
    actor: "ai",
    label: operation.description,
    target: { kind: "document", id: document.id },
    path: ["generation", "customInstructions"],
    value: appendGuidance(
      document.generation.customInstructions,
      "[AI Review]",
      value,
    ),
  };
}

function storyOperations(
  document: StudioDocument,
  located: LocatedTarget,
  operation: StudioProposal["operations"][number],
  seed: string,
  value: unknown,
): CoreStudioOperation[] {
  const storySlides = located.storySection
    ? located.storySection.slideIds
        .map((id) => document.slides.find((slide) => slide.id === id))
        .filter((slide): slide is StudioSlide => Boolean(slide))
    : located.slide
      ? [located.slide]
      : [];
  if (Array.isArray(value) && value.length) {
    return value.slice(0, storySlides.length).flatMap((item, index) => {
      const slide = storySlides[index];
      if (!slide) return [];
      const nextName = truncateContext(String(item), 160);
      const title = titleElement(slide);
      return [
        {
          id: createStableId("apply", `${seed}:slide-name:${index}`),
          type: "update" as const,
          actor: "ai" as const,
          label: operation.description,
          target: { kind: "slide" as const, id: slide.id },
          path: ["name"],
          value: nextName,
        },
        ...(title
          ? [
              {
                id: createStableId("apply", `${seed}:headline:${index}`),
                type: "update" as const,
                actor: "ai" as const,
                label: "同步故事线结论标题",
                target: { kind: "element" as const, id: title.id },
                path: elementContentPath(title),
                value: nextName,
              },
            ]
          : []),
      ];
    });
  }
  const title = storySlides[0] ? titleElement(storySlides[0]) : undefined;
  return title
    ? [
        {
          id: createStableId("apply", `${seed}:story-title`),
          type: "update",
          actor: "ai",
          label: operation.description,
          target: { kind: "element", id: title.id },
          path: elementContentPath(title),
          value: textValue(value),
        },
      ]
    : [];
}

function contentOperations(
  document: StudioDocument,
  located: LocatedTarget,
  operation: StudioProposal["operations"][number],
  seed: string,
  value: unknown,
): CoreStudioOperation[] {
  const nextText = textValue(value);
  if (operation.scope === "deck") {
    return [
      {
        id: createStableId("apply", `${seed}:thesis`),
        type: "update",
        actor: "ai",
        label: operation.description,
        target: { kind: "document", id: document.id },
        path: ["generation", "centralTakeaway"],
        value: nextText,
      },
    ];
  }
  if (operation.scope === "story") {
    const storySlide = located.storySection
      ? located.storySection.slideIds
          .map((id) => document.slides.find((slide) => slide.id === id))
          .find((slide): slide is StudioSlide => Boolean(slide))
      : located.slide;
    const storyTitle = storySlide ? titleElement(storySlide) : undefined;
    if (!storyTitle) return [];
    return [
      {
        id: createStableId("apply", `${seed}:story-content`),
        type: "update",
        actor: "ai",
        label: operation.description,
        target: { kind: "element", id: storyTitle.id },
        path: elementContentPath(storyTitle),
        value: nextText,
      },
    ];
  }
  if (operation.scope === "template" || operation.scope === "qa") {
    return [
      {
        id: createStableId("apply", `${seed}:guidance`),
        type: "update",
        actor: "ai",
        label: operation.description,
        target: { kind: "document", id: document.id },
        path: ["generation", "customInstructions"],
        value: appendGuidance(
          document.generation.customInstructions,
          operation.scope === "template"
            ? "[AI Template Guidance]"
            : "[AI QA Guidance]",
          nextText,
        ),
      },
    ];
  }
  const contentElement =
    located.element ??
    (located.block
      ? located.block.elements.find(
          (element) =>
            element.type === "text" &&
            element.role !== "deck-title" &&
            element.role !== "slide-title",
        ) ?? located.block.elements.find((element) => element.type === "text")
      : undefined) ??
    (located.section
      ? located.section.blocks
          .flatMap((block) => block.elements)
          .find(
            (element) =>
              element.type === "text" &&
              element.role !== "deck-title" &&
              element.role !== "slide-title",
          )
      : undefined) ??
    (located.slide ? titleElement(located.slide) : undefined);
  if (!contentElement) {
    return createContentOperations(document, located, operation, seed, nextText);
  }
  return [
    {
      id: createStableId("apply", `${seed}:content`),
      type: "update",
      actor: "ai",
      label: operation.description,
      target: { kind: "element", id: contentElement.id },
      path: elementContentPath(contentElement),
      value: nextText,
    },
  ];
}

function templateGuidanceOperation(
  document: StudioDocument,
  operation: StudioProposal["operations"][number],
  seed: string,
  field: string,
  value: unknown,
): CoreStudioOperation {
  const key =
    field === "layout.strategy"
      ? "aiLayout"
      : field === "style.tokens"
        ? "aiStyle"
        : field === "visual.encoding"
          ? "aiVisual"
          : field === "qa.autofix"
            ? "aiQa"
            : field === "review"
              ? "aiReview"
              : "aiGuidance";
  return {
    id: createStableId("apply", `${seed}:template:${key}`),
    type: "update",
    actor: "ai",
    label: operation.description,
    target: { kind: "theme", id: document.theme.id },
    path: ["metadata", key],
    value: appendGuidance(
      textValue(document.theme.metadata?.[key]),
      `[AI ${key}]`,
      value,
    ),
  };
}

function adaptChange(
  document: StudioDocument,
  located: LocatedTarget,
  operation: StudioProposal["operations"][number],
  field: string,
  before: unknown,
  after: unknown,
  index: number,
): CoreStudioOperation[] {
  const seed = `${operation.id}:${field}:${index}`;
  if (operation.scope === "template")
    return [
      templateGuidanceOperation(document, operation, seed, field, after),
    ];
  if (operation.type === "insert")
    return createContentOperations(document, located, operation, seed, after);
  if (field === "qa.autofix")
    return qaFixOperations(document, seed, located, operation.scope);
  if (field === "layout.strategy" || operation.type === "relayout") {
    return scopedSlides(document, located, operation.scope)
      .flatMap((slide) =>
        layoutOperations(
          document,
          slide,
          `${seed}:${slide.id}`,
          ["section", "block", "element"].includes(operation.scope)
            ? scopedElements(document, located, operation.scope)
            : slide.elements,
        ),
      )
      .slice(0, 250);
  }
  if (field === "style.tokens" || operation.type === "restyle")
    return restyleOperations(document, located, seed, operation.scope);
  if (field === "visual.encoding" || operation.type === "replace-data") {
    if (operation.scope === "element" && located.element)
      return [
        {
          id: createStableId("apply", `${seed}:element-visual`),
          type: "update",
          actor: "ai",
          label: operation.description,
          target: { kind: "element", id: located.element.id },
          path: ["metadata", "aiVisual"],
          value: textValue(after),
        },
      ];
    const inserted = insertChartOperation(document, located, seed, before, after);
    return inserted
      ? [inserted]
      : [
          reviewOperation(
            document,
            located,
            operation,
            `${seed}:missing-data`,
            "未检测到可核验的数值，未生成图表。请先提供数字及其来源。",
          ),
        ];
  }
  if (field === "review" || operation.type === "add-comment")
    return [reviewOperation(document, located, operation, seed, after)];
  if (field === "story.arc")
    return storyOperations(document, located, operation, seed, after);
  if (field === "content" || field === "summary")
    return contentOperations(document, located, operation, seed, after);
  const path = directPath(field);
  if (path)
    return [
      {
        id: createStableId("apply", `${seed}:direct`),
        type: "update",
        actor: "ai",
        label: operation.description,
        target: located.target,
        path,
        value: json(after),
      },
    ];
  return [];
}

/**
 * Converts provider-neutral AI proposal operations into the editor's strict,
 * serializable operation protocol. Unknown fields remain reviewable but are
 * not executed, preventing a model from escaping the allowed object surface.
 */
export function adaptStudioProposal(
  document: StudioDocument,
  proposal: StudioProposal,
  boundary?: StudioProposalBoundary,
): AdaptedStudioProposal {
  const candidates: AdaptedCandidate[] = [];
  const warnings: string[] = [];
  const allowedTargets = boundary
    ? allowedProposalTargetIds(document, boundary)
    : undefined;
  for (const proposed of proposal.operations) {
    if (boundary && proposed.scope !== boundary.scope) {
      warnings.push(
        `已跳过 AI 提案 ${proposed.id}：操作范围 ${proposed.scope} 与本次 ${boundary.scope} 请求不一致。`,
      );
      continue;
    }
    if (allowedTargets && !allowedTargets.has(proposed.targetId)) {
      warnings.push(
        `已跳过越界 AI 提案 ${proposed.id}：目标 ${proposed.targetId} 不属于本次 ${boundary?.scope} 选择范围。`,
      );
      continue;
    }
    const located = locate(document, proposed.targetId);
    if (!located) {
      warnings.push(`未找到 AI 提案目标：${proposed.targetId}`);
      continue;
    }
    if (proposed.type === "remove") {
      if (
        located.target.kind === "document" ||
        located.target.kind === "theme"
      ) {
        warnings.push(`提案 ${proposed.id} 不能删除文档或主题根对象。`);
      } else {
        candidates.push({
          proposedId: proposed.id,
          changeIndex: 0,
          operation: {
            id: createStableId("apply", `${proposed.id}:remove`),
            type: "remove",
            actor: "ai",
            label: proposed.description,
            target: located.target,
          },
        });
      }
      continue;
    }
    for (const [index, change] of proposed.changes.entries()) {
      if (change.after === undefined) {
        warnings.push(`提案 ${proposed.id} 的 ${change.field} 没有应用值。`);
        continue;
      }
      const adapted = adaptChange(
        document,
        located,
        proposed,
        change.field,
        change.before,
        change.after,
        index,
      );
      if (!adapted.length)
        warnings.push(`字段 ${change.field} 仅供审阅，当前未自动应用。`);
      candidates.push(
        ...adapted.map((operation) => ({
          proposedId: proposed.id,
          changeIndex: index,
          operation,
        })),
      );
    }
  }
  const acceptedCandidates = candidates.filter((candidate) => {
    if (allowedTargets && boundary) {
      const escapedTarget = operationScopeReason(
        candidate.operation,
        allowedTargets,
        boundary.scope,
      );
      if (escapedTarget) {
        warnings.push(
          `已跳过越界 AI 对象操作「${candidate.operation.label || candidate.operation.id}」：目标 ${escapedTarget} 不属于本次 ${boundary.scope} 范围。`,
        );
        return false;
      }
    }
    const reason = operationLockReason(document, candidate.operation);
    if (!reason) return true;
    warnings.push(
      `已跳过受保护的 AI 操作「${candidate.operation.label || candidate.operation.id}」：${reason}。`,
    );
    return false;
  });
  const operations = acceptedCandidates.map((candidate) => candidate.operation);
  return {
    operations,
    warnings,
    preview: reconcileProposalPreview(document, proposal, acceptedCandidates),
  };
}
