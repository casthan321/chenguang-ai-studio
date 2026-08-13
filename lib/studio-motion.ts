import type {
  StudioDocument,
  StudioElementEntrance,
  StudioMotionDirection,
  StudioPlaybackSettings,
  StudioSlide,
  StudioSlideTransition,
} from "./studio-types";

export const DEFAULT_STUDIO_ENTRANCE: StudioElementEntrance = {
  type: "none",
  durationMs: 500,
  delayMs: 0,
  direction: "up",
};

export const DEFAULT_STUDIO_TRANSITION: StudioSlideTransition = {
  type: "none",
  durationMs: 550,
  direction: "right",
};

export const DEFAULT_STUDIO_PLAYBACK: StudioPlaybackSettings = {
  autoAdvance: false,
  autoAdvanceSeconds: 5,
  loop: false,
  showSpeakerNotes: false,
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function finite(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number)
    ? Math.min(maximum, Math.max(minimum, number))
    : fallback;
}

function direction(value: unknown, fallback: StudioMotionDirection) {
  return ["left", "right", "up", "down"].includes(String(value))
    ? (value as StudioMotionDirection)
    : fallback;
}

export function normalizeStudioElementEntrance(
  value: unknown,
): StudioElementEntrance {
  const raw = record(value);
  const type = ["appear", "fade", "float-in"].includes(String(raw.type))
    ? (raw.type as StudioElementEntrance["type"])
    : "none";
  return {
    type,
    durationMs: finite(raw.durationMs, 500, 0, 10_000),
    delayMs: finite(raw.delayMs, 0, 0, 60_000),
    direction: direction(raw.direction, "up"),
  };
}

export function normalizeStudioSlideTransition(
  value: unknown,
): StudioSlideTransition {
  const raw = record(value);
  const type = ["fade", "push", "wipe"].includes(String(raw.type))
    ? (raw.type as StudioSlideTransition["type"])
    : "none";
  return {
    type,
    durationMs: finite(raw.durationMs, 550, 0, 10_000),
    direction: direction(raw.direction, "right"),
  };
}

export function normalizeStudioPlaybackSettings(
  value: unknown,
): StudioPlaybackSettings {
  const raw = record(value);
  return {
    autoAdvance:
      typeof raw.autoAdvance === "boolean"
        ? raw.autoAdvance
        : DEFAULT_STUDIO_PLAYBACK.autoAdvance,
    autoAdvanceSeconds: finite(raw.autoAdvanceSeconds, 5, 1, 300),
    loop:
      typeof raw.loop === "boolean" ? raw.loop : DEFAULT_STUDIO_PLAYBACK.loop,
    showSpeakerNotes:
      typeof raw.showSpeakerNotes === "boolean"
        ? raw.showSpeakerNotes
        : DEFAULT_STUDIO_PLAYBACK.showSpeakerNotes,
  };
}

/** Hidden slides are skipped by the Web player just like normal slideshow mode. */
export function studioPlaybackSlides(document: StudioDocument): StudioSlide[] {
  return document.slides.filter((slide) => !slide.hidden);
}

export function studioPlaybackAspect(canvas: {
  width: number;
  height: number;
}): {
  ratio: number;
  cssAspectRatio: string;
  cssConstrainedWidth: string;
} {
  const width = Number.isFinite(canvas.width) && canvas.width > 0 ? canvas.width : 16;
  const height =
    Number.isFinite(canvas.height) && canvas.height > 0 ? canvas.height : 9;
  const ratio = width / height;
  return {
    ratio,
    cssAspectRatio: `${width} / ${height}`,
    cssConstrainedWidth: `min(100%, calc((100dvh - 220px) * ${ratio}))`,
  };
}

export function studioPlaybackIndex(
  slides: readonly StudioSlide[],
  requestedSlideId?: string,
): number {
  const index = requestedSlideId
    ? slides.findIndex((slide) => slide.id === requestedSlideId)
    : -1;
  return index >= 0 ? index : 0;
}

export function advanceStudioPlaybackIndex(
  index: number,
  length: number,
  delta: -1 | 1,
  loop: boolean,
): number {
  if (length <= 1) return 0;
  const candidate = index + delta;
  if (loop) return (candidate + length) % length;
  return Math.max(0, Math.min(length - 1, candidate));
}

export function studioMotionOffset(
  directionValue: StudioMotionDirection | undefined,
  distance = 42,
): { x: number; y: number } {
  switch (directionValue) {
    case "left":
      return { x: -distance, y: 0 };
    case "right":
      return { x: distance, y: 0 };
    case "down":
      return { x: 0, y: distance };
    case "up":
    default:
      return { x: 0, y: -distance };
  }
}

export function studioTransitionPreviewStyle(
  value: unknown,
  ready: boolean,
  reducedMotion: boolean,
): {
  opacity: number;
  transform: string;
  clipPath: string;
  transition?: string;
} {
  const transition = normalizeStudioSlideTransition(value);
  const enabled = transition.type !== "none" && !reducedMotion;
  const offset = studioMotionOffset(transition.direction, 160);
  const wipeStart =
    transition.direction === "left"
      ? "inset(0 100% 0 0)"
      : transition.direction === "up"
        ? "inset(100% 0 0 0)"
        : transition.direction === "down"
          ? "inset(0 0 100% 0)"
          : "inset(0 0 0 100%)";
  return {
    opacity: enabled && transition.type === "fade" && !ready ? 0 : 1,
    transform:
      enabled && transition.type === "push" && !ready
        ? `translate(${offset.x}px, ${offset.y}px)`
        : "translate(0, 0)",
    clipPath:
      enabled && transition.type === "wipe" && !ready
        ? wipeStart
        : "inset(0 0 0 0)",
    transition: enabled
      ? `opacity ${transition.durationMs}ms ease, transform ${transition.durationMs}ms cubic-bezier(.22,.78,.26,1), clip-path ${transition.durationMs}ms cubic-bezier(.22,.78,.26,1)`
      : undefined,
  };
}

export function studioDocumentHasMotion(document: StudioDocument): boolean {
  return document.slides.some(
    (slide) =>
      normalizeStudioSlideTransition(slide.transition).type !== "none" ||
      slide.elements.some(
        (element) =>
          normalizeStudioElementEntrance(element.entrance).type !== "none",
      ),
  );
}
