import type {
  JsonValue,
  StudioDocument,
  StudioElement,
  StudioFrame,
  StudioOperation,
  StudioTextRun,
  StudioTextStyle,
} from "./studio-types";
import { resolveStudioSlideScene } from "./studio-scene";

export type StudioResizeHandle =
  | "n"
  | "ne"
  | "e"
  | "se"
  | "s"
  | "sw"
  | "w"
  | "nw";

export interface StudioGuide {
  axis: "x" | "y";
  position: number;
  kind: "edge" | "center" | "canvas";
}

const json = <T>(value: T): JsonValue => value as unknown as JsonValue;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function studioSelectionBounds(
  elements: readonly Pick<StudioElement, "frame">[],
): StudioFrame | undefined {
  if (!elements.length) return undefined;
  const left = Math.min(...elements.map((element) => element.frame.x));
  const top = Math.min(...elements.map((element) => element.frame.y));
  const right = Math.max(
    ...elements.map((element) => element.frame.x + element.frame.width),
  );
  const bottom = Math.max(
    ...elements.map((element) => element.frame.y + element.frame.height),
  );
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function translateStudioFrames(
  frames: Readonly<Record<string, StudioFrame>>,
  delta: { x: number; y: number },
  canvas?: { width: number; height: number },
): Record<string, StudioFrame> {
  const bounds = studioSelectionBounds(
    Object.values(frames).map((frame) => ({ frame })),
  );
  if (!bounds) return {};
  let x = delta.x;
  let y = delta.y;
  if (canvas) {
    x = Math.max(-bounds.x, Math.min(x, canvas.width - bounds.x - bounds.width));
    y = Math.max(-bounds.y, Math.min(y, canvas.height - bounds.y - bounds.height));
  }
  return Object.fromEntries(
    Object.entries(frames).map(([id, frame]) => [
      id,
      { ...frame, x: frame.x + x, y: frame.y + y },
    ]),
  );
}

export function resizeStudioBounds(
  start: StudioFrame,
  handle: StudioResizeHandle,
  delta: { x: number; y: number },
  options: {
    lockAspect?: boolean;
    fromCenter?: boolean;
    minWidth?: number;
    minHeight?: number;
  } = {},
): StudioFrame {
  const minWidth = options.minWidth ?? 0.12;
  const minHeight = options.minHeight ?? 0.12;
  const movesLeft = handle.includes("w");
  const movesRight = handle.includes("e");
  const movesTop = handle.includes("n");
  const movesBottom = handle.includes("s");
  let left = start.x;
  let right = start.x + start.width;
  let top = start.y;
  let bottom = start.y + start.height;
  if (movesLeft) left += delta.x;
  if (movesRight) right += delta.x;
  if (movesTop) top += delta.y;
  if (movesBottom) bottom += delta.y;
  if (options.fromCenter) {
    if (movesLeft) right -= delta.x;
    if (movesRight) left -= delta.x;
    if (movesTop) bottom -= delta.y;
    if (movesBottom) top -= delta.y;
  }
  if (right - left < minWidth) {
    if (movesLeft && !movesRight) left = right - minWidth;
    else right = left + minWidth;
  }
  if (bottom - top < minHeight) {
    if (movesTop && !movesBottom) top = bottom - minHeight;
    else bottom = top + minHeight;
  }
  if (options.lockAspect && start.width > 0 && start.height > 0) {
    const ratio = start.width / start.height;
    let width = right - left;
    let height = bottom - top;
    if (Math.abs(delta.x / start.width) >= Math.abs(delta.y / start.height))
      height = width / ratio;
    else width = height * ratio;
    const centerX = (left + right) / 2;
    const centerY = (top + bottom) / 2;
    if (movesLeft && !movesRight) left = right - width;
    else if (movesRight && !movesLeft) right = left + width;
    else {
      left = centerX - width / 2;
      right = centerX + width / 2;
    }
    if (movesTop && !movesBottom) top = bottom - height;
    else if (movesBottom && !movesTop) bottom = top + height;
    else {
      top = centerY - height / 2;
      bottom = centerY + height / 2;
    }
  }
  return {
    x: left,
    y: top,
    width: Math.max(minWidth, right - left),
    height: Math.max(minHeight, bottom - top),
  };
}

export function scaleStudioFrames(
  frames: Readonly<Record<string, StudioFrame>>,
  startBounds: StudioFrame,
  nextBounds: StudioFrame,
): Record<string, StudioFrame> {
  const scaleX = nextBounds.width / Math.max(0.0001, startBounds.width);
  const scaleY = nextBounds.height / Math.max(0.0001, startBounds.height);
  return Object.fromEntries(
    Object.entries(frames).map(([id, frame]) => [
      id,
      {
        x: nextBounds.x + (frame.x - startBounds.x) * scaleX,
        y: nextBounds.y + (frame.y - startBounds.y) * scaleY,
        width: Math.max(0.05, frame.width * scaleX),
        height: Math.max(0.05, frame.height * scaleY),
      },
    ]),
  );
}

export function rotateStudioFrames(
  frames: Readonly<Record<string, StudioFrame>>,
  bounds: StudioFrame,
  angleDegrees: number,
): Record<string, StudioFrame> {
  const radians = (angleDegrees * Math.PI) / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  return Object.fromEntries(
    Object.entries(frames).map(([id, frame]) => {
      const x = frame.x + frame.width / 2 - centerX;
      const y = frame.y + frame.height / 2 - centerY;
      const nextCenterX = centerX + x * cosine - y * sine;
      const nextCenterY = centerY + x * sine + y * cosine;
      return [
        id,
        {
          ...frame,
          x: nextCenterX - frame.width / 2,
          y: nextCenterY - frame.height / 2,
        },
      ];
    }),
  );
}

function snapCandidates(frame: StudioFrame): number[] {
  return [frame.x, frame.x + frame.width / 2, frame.x + frame.width];
}

function snapAxis(
  moving: number[],
  targets: Array<{ value: number; kind: StudioGuide["kind"] }>,
  threshold: number,
): { delta: number; guide?: { position: number; kind: StudioGuide["kind"] } } {
  let best: { delta: number; position: number; kind: StudioGuide["kind"] } | undefined;
  for (const source of moving) {
    for (const target of targets) {
      const delta = target.value - source;
      if (Math.abs(delta) > threshold) continue;
      if (!best || Math.abs(delta) < Math.abs(best.delta))
        best = { delta, position: target.value, kind: target.kind };
    }
  }
  return best
    ? { delta: best.delta, guide: { position: best.position, kind: best.kind } }
    : { delta: 0 };
}

export function snapStudioBounds(
  moving: StudioFrame,
  otherFrames: readonly StudioFrame[],
  canvas: { width: number; height: number },
  threshold: number,
): { delta: { x: number; y: number }; guides: StudioGuide[] } {
  const xTargets = [
    { value: 0, kind: "canvas" as const },
    { value: canvas.width / 2, kind: "canvas" as const },
    { value: canvas.width, kind: "canvas" as const },
    ...otherFrames.flatMap((frame) =>
      snapCandidates(frame).map((value, index) => ({
        value,
        kind: index === 1 ? ("center" as const) : ("edge" as const),
      })),
    ),
  ];
  const yTargets = [
    { value: 0, kind: "canvas" as const },
    { value: canvas.height / 2, kind: "canvas" as const },
    { value: canvas.height, kind: "canvas" as const },
    ...otherFrames.flatMap((frame) =>
      [frame.y, frame.y + frame.height / 2, frame.y + frame.height].map(
        (value, index) => ({
          value,
          kind: index === 1 ? ("center" as const) : ("edge" as const),
        }),
      ),
    ),
  ];
  const x = snapAxis(snapCandidates(moving), xTargets, threshold);
  const y = snapAxis(
    [moving.y, moving.y + moving.height / 2, moving.y + moving.height],
    yTargets,
    threshold,
  );
  return {
    delta: { x: x.delta, y: y.delta },
    guides: [
      ...(x.guide
        ? [{ axis: "x" as const, ...x.guide }]
        : []),
      ...(y.guide
        ? [{ axis: "y" as const, ...y.guide }]
        : []),
    ],
  };
}

export function studioFramesInMarquee(
  elements: readonly Pick<StudioElement, "id" | "frame">[],
  marquee: StudioFrame,
): string[] {
  const right = marquee.x + marquee.width;
  const bottom = marquee.y + marquee.height;
  return elements
    .filter((element) => {
      const elementRight = element.frame.x + element.frame.width;
      const elementBottom = element.frame.y + element.frame.height;
      return !(
        elementRight < marquee.x ||
        element.frame.x > right ||
        elementBottom < marquee.y ||
        element.frame.y > bottom
      );
    })
    .map((element) => element.id);
}

function slideElements(document: StudioDocument, slideId: string): StudioElement[] {
  const slide = document.slides.find((item) => item.id === slideId);
  return (
    slide?.sections.flatMap((section) =>
      section.blocks.flatMap((block) => block.elements),
    ) ?? []
  );
}

export function studioGroupMemberIds(
  document: StudioDocument,
  slideId: string,
  elementId: string,
): string[] {
  const elements = slideElements(document, slideId);
  const element = elements.find((item) => item.id === elementId);
  const groupId = element?.metadata?.groupId;
  if (typeof groupId !== "string" || !groupId) return element ? [element.id] : [];
  return elements
    .filter((item) => item.metadata?.groupId === groupId)
    .map((item) => item.id);
}

export function createStudioGroupOperations(
  document: StudioDocument,
  slideId: string,
  elementIds: readonly string[],
  groupId: string,
  idFactory: (prefix: string, index: number) => string,
): StudioOperation[] {
  const wanted = new Set(elementIds);
  const slide = document.slides.find((item) => item.id === slideId);
  const writableIds = new Set(
    slide
      ? resolveStudioSlideScene(document, slide).elements
          .filter(
            (entry) =>
              entry.source === "slide" && !entry.effectiveLocked,
          )
          .map((entry) => entry.element.id)
      : [],
  );
  const elements = slideElements(document, slideId).filter(
    (element) => wanted.has(element.id) && writableIds.has(element.id),
  );
  if (elements.length < 2) return [];
  return elements.map((element, index) => ({
    id: idFactory("group", index),
    type: "update" as const,
    actor: "user" as const,
    label: "组合元素",
    target: { kind: "element" as const, id: element.id },
    path: ["metadata"],
    value: json({ ...(element.metadata ?? {}), groupId }),
  }));
}

export function createStudioUngroupOperations(
  document: StudioDocument,
  slideId: string,
  elementIds: readonly string[],
  idFactory: (prefix: string, index: number) => string,
): StudioOperation[] {
  const slide = document.slides.find((item) => item.id === slideId);
  const writableIds = new Set(
    slide
      ? resolveStudioSlideScene(document, slide).elements
          .filter(
            (entry) =>
              entry.source === "slide" && !entry.effectiveLocked,
          )
          .map((entry) => entry.element.id)
      : [],
  );
  const groups = new Set(
    slideElements(document, slideId)
      .filter((element) => elementIds.includes(element.id))
      .map((element) => element.metadata?.groupId)
      .filter((value): value is string => typeof value === "string" && Boolean(value)),
  );
  if (!groups.size) return [];
  return slideElements(document, slideId)
    .filter(
      (element) =>
        writableIds.has(element.id) &&
        typeof element.metadata?.groupId === "string" &&
        groups.has(element.metadata.groupId),
    )
    .map((element, index) => {
      const metadata = { ...(element.metadata ?? {}) };
      delete metadata.groupId;
      return {
        id: idFactory("ungroup", index),
        type: "update" as const,
        actor: "user" as const,
        label: "取消组合",
        target: { kind: "element" as const, id: element.id },
        path: ["metadata"],
        value: json(metadata),
      };
    });
}

function styleKey(style: Partial<StudioTextStyle> | undefined): string {
  return JSON.stringify(style ?? {});
}

/** Applies character-level styling to the selected text without losing plain text. */
export function applyStudioTextRangeStyle(
  text: string,
  runs: readonly StudioTextRun[] | undefined,
  start: number,
  end: number,
  patch: Partial<StudioTextStyle>,
): StudioTextRun[] {
  const safeStart = Math.max(0, Math.min(text.length, Math.min(start, end)));
  const safeEnd = Math.max(safeStart, Math.min(text.length, Math.max(start, end)));
  const rangeStart = safeStart === safeEnd ? 0 : safeStart;
  const rangeEnd = safeStart === safeEnd ? text.length : safeEnd;
  const source =
    runs?.length && runs.map((run) => run.text).join("") === text
      ? runs.map(clone)
      : [{ text, style: {} }];
  const output: StudioTextRun[] = [];
  let cursor = 0;
  for (const run of source) {
    const runStart = cursor;
    const runEnd = cursor + run.text.length;
    cursor = runEnd;
    const beforeEnd = Math.max(runStart, Math.min(runEnd, rangeStart));
    const styledStart = Math.max(runStart, rangeStart);
    const styledEnd = Math.min(runEnd, rangeEnd);
    if (beforeEnd > runStart)
      output.push({
        text: run.text.slice(0, beforeEnd - runStart),
        style: clone(run.style ?? {}),
      });
    if (styledEnd > styledStart)
      output.push({
        text: run.text.slice(styledStart - runStart, styledEnd - runStart),
        style: { ...(run.style ?? {}), ...patch },
      });
    const afterStart = Math.max(runStart, Math.max(rangeEnd, runStart));
    if (runEnd > afterStart)
      output.push({
        text: run.text.slice(afterStart - runStart),
        style: clone(run.style ?? {}),
      });
  }
  return output
    .filter((run) => run.text.length > 0)
    .reduce<StudioTextRun[]>((merged, run) => {
      const previous = merged.at(-1);
      if (previous && styleKey(previous.style) === styleKey(run.style))
        previous.text += run.text;
      else merged.push(run);
      return merged;
    }, []);
}
