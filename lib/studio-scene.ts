import type {
  StudioBlock,
  StudioDocument,
  StudioElement,
  StudioFill,
  StudioLayout,
  StudioMaster,
  StudioSection,
  StudioSlide,
} from "./studio-types";

export type StudioSceneSource = "master" | "slide";

/**
 * One effectively visible render item in a Studio slide scene.
 *
 * The element and hierarchy references belong to the supplied document. This
 * lets editor consumers keep stable ids while renderers can share the exact
 * same visibility, locking and z-order rules.
 */
export interface ResolvedStudioSceneElement {
  element: StudioElement;
  source: StudioSceneSource;
  sourceId: string;
  master?: StudioMaster;
  section?: StudioSection;
  block?: StudioBlock;
  effectiveLocked: boolean;
  effectiveVisible: true;
}

export interface ResolvedStudioSlideScene {
  slide: StudioSlide;
  layout?: StudioLayout;
  master?: StudioMaster;
  background?: StudioFill;
  elements: ResolvedStudioSceneElement[];
}

interface OrderedSceneElement extends ResolvedStudioSceneElement {
  traversalIndex: number;
}

function selectedMaster(
  document: StudioDocument,
  slide: StudioSlide,
  layout: StudioLayout | undefined,
): StudioMaster | undefined {
  const explicit = slide.masterId
    ? document.theme.masters.find((candidate) => candidate.id === slide.masterId)
    : undefined;
  if (explicit) return explicit;
  return layout?.masterId
    ? document.theme.masters.find((candidate) => candidate.id === layout.masterId)
    : undefined;
}

/**
 * Resolve the single scene consumed by the canvas, QA and editable PPTX
 * exporter. Hidden sections/blocks/elements are omitted. Master objects are
 * inherited and therefore effectively locked while editing an ordinary slide.
 */
export function resolveStudioSlideScene(
  document: StudioDocument,
  slide: StudioSlide,
): ResolvedStudioSlideScene {
  const layout = document.theme.layouts.find((candidate) => candidate.id === slide.layoutId);
  const master = selectedMaster(document, slide, layout);
  const ordered: OrderedSceneElement[] = [];
  let traversalIndex = 0;

  for (const element of master?.elements ?? []) {
    if (!element.visible) continue;
    ordered.push({
      element,
      source: "master",
      sourceId: master?.id ?? "master",
      master,
      effectiveLocked: true,
      effectiveVisible: true,
      traversalIndex,
    });
    traversalIndex += 1;
  }

  if (slide.sections.length) {
    for (const section of slide.sections) {
      if (!section.visible) continue;
      for (const block of section.blocks) {
        if (!block.visible) continue;
        for (const element of block.elements) {
          if (!element.visible) continue;
          ordered.push({
            element,
            source: "slide",
            sourceId: slide.id,
            section,
            block,
            effectiveLocked: section.locked || block.locked || element.locked,
            effectiveVisible: true,
            traversalIndex,
          });
          traversalIndex += 1;
        }
      }
    }
  } else {
    // Defensive support for pre-normalized/legacy documents that only expose
    // the flat slide projection.
    for (const element of slide.elements) {
      if (!element.visible) continue;
      ordered.push({
        element,
        source: "slide",
        sourceId: slide.id,
        effectiveLocked: element.locked,
        effectiveVisible: true,
        traversalIndex,
      });
      traversalIndex += 1;
    }
  }

  ordered.sort((left, right) =>
    left.element.zIndex - right.element.zIndex
    || (left.source === right.source ? 0 : left.source === "master" ? -1 : 1)
    || left.traversalIndex - right.traversalIndex,
  );

  return {
    slide,
    layout,
    master,
    background: slide.background ?? master?.background,
    elements: ordered.map((entry) => ({
      element: entry.element,
      source: entry.source,
      sourceId: entry.sourceId,
      master: entry.master,
      section: entry.section,
      block: entry.block,
      effectiveLocked: entry.effectiveLocked,
      effectiveVisible: entry.effectiveVisible,
    })),
  };
}
