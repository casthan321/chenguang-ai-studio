import type { StudioRecipe } from "./studio-catalog";
import type {
  JsonValue,
  StudioAsset,
  StudioBlock,
  StudioComponent,
  StudioDocument,
  StudioElement,
  StudioFrame,
  StudioImageElement,
  StudioLayout,
  StudioOperation,
  StudioSlide,
} from "./studio-types";

export type StudioIdFactory = (prefix: string, index: number) => string;

const json = <T>(value: T): JsonValue => value as unknown as JsonValue;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function everySlideElement(document: StudioDocument): StudioElement[] {
  return document.slides.flatMap((slide) =>
    slide.sections.flatMap((section) =>
      section.blocks.flatMap((block) => block.elements),
    ),
  );
}

function findBlock(
  document: StudioDocument,
  blockId: string,
): { slide: StudioSlide; block: StudioBlock } | undefined {
  for (const slide of document.slides) {
    for (const section of slide.sections) {
      const block = section.blocks.find((item) => item.id === blockId);
      if (block) return { slide, block };
    }
  }
  return undefined;
}

function findElement(
  document: StudioDocument,
  elementId: string,
):
  | {
      slide: StudioSlide;
      block: StudioBlock;
      element: StudioElement;
      index: number;
    }
  | undefined {
  for (const slide of document.slides) {
    for (const section of slide.sections) {
      for (const block of section.blocks) {
        const index = block.elements.findIndex((item) => item.id === elementId);
        if (index >= 0)
          return { slide, block, element: block.elements[index], index };
      }
    }
  }
  return undefined;
}

function updateElement(
  elementId: string,
  path: string[],
  value: JsonValue,
  label: string,
  idFactory: StudioIdFactory,
  index: number,
): StudioOperation {
  return {
    id: idFactory("op", index),
    type: "update",
    actor: "user",
    label,
    target: { kind: "element", id: elementId },
    path,
    value,
  };
}

export interface ImageAssetInsertionInput {
  assetId: string;
  elementId: string;
  name: string;
  source: string;
  mediaType: string;
  width?: number;
  height?: number;
  frame?: StudioFrame;
  altText?: string;
  idFactory: StudioIdFactory;
}

/** Adds the asset record and its image element as one undoable operation batch. */
export function createImageAssetInsertion(
  document: StudioDocument,
  blockId: string,
  input: ImageAssetInsertionInput,
): {
  asset: StudioAsset;
  element: StudioImageElement;
  operations: StudioOperation[];
} {
  const location = findBlock(document, blockId);
  if (!location) throw new Error(`Block ${blockId} does not exist.`);
  if (!input.source.startsWith("data:image/"))
    throw new Error(
      "Only local image data URLs can be added as uploaded assets.",
    );
  if (document.assets.some((asset) => asset.id === input.assetId))
    throw new Error(`Asset ${input.assetId} already exists.`);
  if (
    everySlideElement(document).some(
      (element) => element.id === input.elementId,
    )
  )
    throw new Error(`Element ${input.elementId} already exists.`);

  const asset: StudioAsset = {
    id: input.assetId,
    kind: "image",
    name: input.name,
    source: input.source,
    mediaType: input.mediaType,
    width: input.width,
    height: input.height,
    tags: ["uploaded"],
  };
  const element: StudioImageElement = {
    id: input.elementId,
    name: input.name,
    type: "image",
    frame: input.frame ?? { x: 1, y: 1.55, width: 5.4, height: 3.2 },
    rotation: 0,
    zIndex:
      Math.max(0, ...location.block.elements.map((item) => item.zIndex)) + 10,
    locked: false,
    visible: true,
    opacity: 1,
    source: input.source,
    assetId: asset.id,
    fit: "cover",
    crop: { left: 0, top: 0, right: 0, bottom: 0 },
    focalPoint: { x: 0.5, y: 0.5 },
    altText: input.altText?.trim() || `图片：${input.name}`,
  };
  return {
    asset,
    element,
    operations: [
      {
        id: input.idFactory("asset", 0),
        type: "update",
        actor: "user",
        label: `保存素材 ${input.name}`,
        target: { kind: "document", id: document.id },
        path: ["assets"],
        value: json([...document.assets, asset]),
      },
      {
        id: input.idFactory("image", 1),
        type: "insert",
        actor: "user",
        label: `插入图片 ${input.name}`,
        parent: { kind: "block", id: blockId },
        index: location.block.elements.length,
        value: json(element),
      },
    ],
  };
}

export interface ImageAdjustments {
  fit?: StudioImageElement["fit"];
  altText?: string;
  crop?: Partial<NonNullable<StudioImageElement["crop"]>>;
  focalPoint?: Partial<NonNullable<StudioImageElement["focalPoint"]>>;
}

export function createImageAdjustmentOperations(
  element: StudioImageElement,
  adjustments: ImageAdjustments,
  idFactory: StudioIdFactory,
): StudioOperation[] {
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  const operations: StudioOperation[] = [];
  if (adjustments.fit)
    operations.push(
      updateElement(
        element.id,
        ["fit"],
        adjustments.fit,
        "调整图片填充方式",
        idFactory,
        operations.length,
      ),
    );
  if (adjustments.altText !== undefined)
    operations.push(
      updateElement(
        element.id,
        ["altText"],
        adjustments.altText.trim(),
        "更新图片替代文本",
        idFactory,
        operations.length,
      ),
    );
  if (adjustments.crop) {
    const current = element.crop ?? { left: 0, top: 0, right: 0, bottom: 0 };
    const crop = {
      left: clamp(adjustments.crop.left ?? current.left),
      top: clamp(adjustments.crop.top ?? current.top),
      right: clamp(adjustments.crop.right ?? current.right),
      bottom: clamp(adjustments.crop.bottom ?? current.bottom),
    };
    if (crop.left + crop.right >= 0.98 || crop.top + crop.bottom >= 0.98)
      throw new Error("裁切区域必须至少保留图片宽高的 2%。");
    operations.push(
      updateElement(
        element.id,
        ["crop"],
        json(crop),
        "调整图片裁切",
        idFactory,
        operations.length,
      ),
    );
  }
  if (adjustments.focalPoint) {
    const current = element.focalPoint ?? { x: 0.5, y: 0.5 };
    operations.push(
      updateElement(
        element.id,
        ["focalPoint"],
        json({
          x: clamp(adjustments.focalPoint.x ?? current.x),
          y: clamp(adjustments.focalPoint.y ?? current.y),
        }),
        "调整图片焦点",
        idFactory,
        operations.length,
      ),
    );
  }
  return operations;
}

export function createNudgeOperations(
  document: StudioDocument,
  elementIds: readonly string[],
  delta: { x: number; y: number },
  idFactory: StudioIdFactory,
): StudioOperation[] {
  const wanted = new Set(elementIds);
  return everySlideElement(document)
    .filter((element) => wanted.has(element.id) && !element.locked)
    .map((element, index) =>
      updateElement(
        element.id,
        ["frame"],
        json({
          ...element.frame,
          x: Math.max(0, element.frame.x + delta.x),
          y: Math.max(0, element.frame.y + delta.y),
        }),
        "微移元素",
        idFactory,
        index,
      ),
    );
}

export function createLayerStepOperations(
  document: StudioDocument,
  elementId: string,
  direction: "forward" | "backward" | "front" | "back",
  idFactory: StudioIdFactory,
): StudioOperation[] {
  const location = findElement(document, elementId);
  if (!location || location.element.locked) return [];
  const ordered = [...location.block.elements].sort(
    (left, right) => left.zIndex - right.zIndex,
  );
  const current = ordered.findIndex((element) => element.id === elementId);
  let next = current;
  if (direction === "forward") next = Math.min(ordered.length - 1, current + 1);
  if (direction === "backward") next = Math.max(0, current - 1);
  if (direction === "front") next = ordered.length - 1;
  if (direction === "back") next = 0;
  if (next === current) return [];
  let nextZ: number;
  if (direction === "front") {
    nextZ = Math.max(...ordered.map((element) => element.zIndex)) + 10;
  } else if (direction === "back") {
    nextZ = Math.min(...ordered.map((element) => element.zIndex)) - 10;
  } else if (direction === "forward") {
    const crossed = ordered[current + 1];
    const after = ordered[current + 2];
    nextZ = after
      ? crossed.zIndex + Math.max(0.001, (after.zIndex - crossed.zIndex) / 2)
      : crossed.zIndex + 10;
  } else {
    const crossed = ordered[current - 1];
    const before = ordered[current - 2];
    nextZ = before
      ? before.zIndex + Math.max(0.001, (crossed.zIndex - before.zIndex) / 2)
      : crossed.zIndex - 10;
  }
  return [
    updateElement(
      location.element.id,
      ["zIndex"],
      nextZ,
      "调整图层顺序",
      idFactory,
      0,
    ),
  ];
}

/**
 * Creates the single atomic operation used by both the page inspector and AI
 * layout proposals. The core materializes region mapping and master changes
 * when this operation is applied, so callers cannot accidentally change only
 * the layout label while leaving the slide untouched.
 */
export function createApplySlideLayoutOperations(
  document: StudioDocument,
  slideId: string,
  layoutId: string,
  idFactory: StudioIdFactory,
): StudioOperation[] {
  if (!document.slides.some((slide) => slide.id === slideId))
    throw new Error(`Slide ${slideId} does not exist.`);
  if (!document.theme.layouts.some((layout) => layout.id === layoutId))
    throw new Error(`Layout ${layoutId} does not exist.`);
  return [
    {
      id: idFactory("apply-layout", 0),
      type: "update",
      actor: "user",
      label: "应用页面版式",
      target: { kind: "slide", id: slideId },
      path: ["layoutId"],
      value: layoutId,
    },
  ];
}

export interface StudioClipboardPayload {
  schema: "chenguang/studio-elements@1";
  elements: StudioElement[];
}

export function createStudioClipboardPayload(
  document: StudioDocument,
  elementIds: readonly string[],
): StudioClipboardPayload {
  const wanted = new Set(elementIds);
  return {
    schema: "chenguang/studio-elements@1",
    elements: everySlideElement(document)
      .filter((element) => wanted.has(element.id))
      .sort(
        (left, right) =>
          left.zIndex - right.zIndex || left.id.localeCompare(right.id),
      )
      .map(clone),
  };
}

function remapNestedIds(value: unknown, idFactory: StudioIdFactory): unknown {
  let index = 0;
  const visit = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(visit);
    if (!item || typeof item !== "object") return item;
    const output: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(item))
      output[key] =
        key === "id" && typeof child === "string"
          ? idFactory("copy", index++)
          : visit(child);
    return output;
  };
  return visit(value);
}

export function createPasteOperations(
  document: StudioDocument,
  blockId: string,
  payload: StudioClipboardPayload,
  idFactory: StudioIdFactory,
  offset = { x: 0.2, y: 0.2 },
): { operations: StudioOperation[]; elementIds: string[] } {
  const location = findBlock(document, blockId);
  if (!location) throw new Error(`Block ${blockId} does not exist.`);
  if (payload.schema !== "chenguang/studio-elements@1")
    throw new Error("Unsupported Studio clipboard payload.");
  const elementIds: string[] = [];
  const operations = payload.elements.slice(0, 100).map((source, index) => {
    const element = remapNestedIds(source, idFactory) as StudioElement;
    element.frame = {
      ...element.frame,
      x: Math.max(0, element.frame.x + offset.x),
      y: Math.max(0, element.frame.y + offset.y),
    };
    element.zIndex =
      Math.max(0, ...location.block.elements.map((item) => item.zIndex)) +
      (index + 1) * 10;
    element.locked = false;
    elementIds.push(element.id);
    return {
      id: idFactory("paste-op", index),
      type: "insert" as const,
      actor: "user" as const,
      label: "粘贴元素",
      parent: { kind: "block" as const, id: blockId },
      index: location.block.elements.length + index,
      value: json(element),
    };
  });
  return { operations, elementIds };
}

function replaceText(
  value: string,
  search: string,
  replacement: string,
  matchCase: boolean,
): string {
  if (!search) return value;
  const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return value.replace(
    new RegExp(escaped, matchCase ? "g" : "gi"),
    replacement,
  );
}

export function createFindReplaceOperations(
  document: StudioDocument,
  search: string,
  replacement: string,
  matchCase: boolean,
  idFactory: StudioIdFactory,
): StudioOperation[] {
  const operations: StudioOperation[] = [];
  const add = (element: StudioElement, path: string[], before: string) => {
    const after = replaceText(before, search, replacement, matchCase);
    if (after !== before)
      operations.push(
        updateElement(
          element.id,
          path,
          after,
          "全稿查找替换",
          idFactory,
          operations.length,
        ),
      );
  };
  for (const element of everySlideElement(document)) {
    if (element.type === "text") add(element, ["text"], element.text);
    if (element.type === "shape" && element.text !== undefined)
      add(element, ["text"], element.text);
    if (element.type === "metric") {
      add(element, ["value"], element.value);
      add(element, ["label"], element.label);
      if (element.change) add(element, ["change"], element.change);
    }
    if (element.type === "quote") {
      add(element, ["quote"], element.quote);
      if (element.attribution)
        add(element, ["attribution"], element.attribution);
    }
    if (element.type === "chart") {
      const categories = element.categories.map((value) =>
        replaceText(value, search, replacement, matchCase),
      );
      if (
        categories.some((value, index) => value !== element.categories[index])
      )
        operations.push(
          updateElement(
            element.id,
            ["categories"],
            json(categories),
            "全稿查找替换",
            idFactory,
            operations.length,
          ),
        );
      const series = element.series.map((item) => ({
        ...item,
        name: replaceText(item.name, search, replacement, matchCase),
      }));
      if (
        series.some((item, index) => item.name !== element.series[index].name)
      )
        operations.push(
          updateElement(
            element.id,
            ["series"],
            json(series),
            "全稿查找替换",
            idFactory,
            operations.length,
          ),
        );
    }
    if (element.type === "timeline") {
      const items = element.items.map((item) => ({
        ...item,
        label: replaceText(item.label, search, replacement, matchCase),
        date: item.date
          ? replaceText(item.date, search, replacement, matchCase)
          : item.date,
        description: item.description
          ? replaceText(item.description, search, replacement, matchCase)
          : item.description,
      }));
      if (JSON.stringify(items) !== JSON.stringify(element.items))
        operations.push(
          updateElement(
            element.id,
            ["items"],
            json(items),
            "全稿查找替换",
            idFactory,
            operations.length,
          ),
        );
    }
    if (element.type === "table") {
      const columns = element.columns.map((column) => ({
        ...column,
        label: replaceText(column.label, search, replacement, matchCase),
      }));
      if (JSON.stringify(columns) !== JSON.stringify(element.columns))
        operations.push(
          updateElement(
            element.id,
            ["columns"],
            json(columns),
            "全稿查找替换",
            idFactory,
            operations.length,
          ),
        );
      const rows = element.rows.map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([key, cell]) => [
            key,
            {
              ...cell,
              value:
                typeof cell.value === "string"
                  ? replaceText(cell.value, search, replacement, matchCase)
                  : cell.value,
            },
          ]),
        ),
      );
      if (JSON.stringify(rows) !== JSON.stringify(element.rows))
        operations.push(
          updateElement(
            element.id,
            ["rows"],
            json(rows),
            "全稿查找替换",
            idFactory,
            operations.length,
          ),
        );
    }
  }
  return operations;
}

function componentBounds(elements: readonly StudioElement[]): StudioFrame {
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

export function createComponentInstantiationOperations(
  document: StudioDocument,
  blockId: string,
  component: StudioComponent,
  idFactory: StudioIdFactory,
): { operations: StudioOperation[]; elementIds: string[] } {
  const location = findBlock(document, blockId);
  if (!location) throw new Error(`Block ${blockId} does not exist.`);
  if (!component.elements.length) return { operations: [], elementIds: [] };
  const bounds = componentBounds(component.elements);
  const scale = Math.min(
    1,
    location.block.frame.width / Math.max(bounds.width, 0.01),
    location.block.frame.height / Math.max(bounds.height, 0.01),
  );
  const elementIds: string[] = [];
  const operations = component.elements.map((source, index) => {
    const element = remapNestedIds(source, idFactory) as StudioElement;
    element.frame = {
      x: location.block.frame.x + (source.frame.x - bounds.x) * scale,
      y: location.block.frame.y + (source.frame.y - bounds.y) * scale,
      width: source.frame.width * scale,
      height: source.frame.height * scale,
    };
    element.zIndex =
      Math.max(0, ...location.block.elements.map((item) => item.zIndex)) +
      (index + 1) * 10;
    element.metadata = {
      ...(element.metadata ?? {}),
      componentSourceId: component.id,
      componentInstance: true,
    };
    elementIds.push(element.id);
    return {
      id: idFactory("component-op", index),
      type: "insert" as const,
      actor: "user" as const,
      label: `实例化组件 ${component.name}`,
      parent: { kind: "block" as const, id: blockId },
      index: location.block.elements.length + index,
      value: json(element),
    };
  });
  return { operations, elementIds };
}

function recipeElement(
  document: StudioDocument,
  type: string,
  role: string,
  id: string,
  frame: StudioFrame,
): StudioElement {
  const base = {
    id,
    name: role,
    frame,
    rotation: 0,
    zIndex: 20,
    locked: false,
    visible: true,
    opacity: 1,
    metadata: { recipeRole: role },
  };
  const textStyle = {
    fontFamily: document.theme.fonts.body,
    fontSize: role.includes("title") ? 28 : 18,
    color: document.theme.colors.text,
    lineHeight: 1.2,
    overflow: "shrink" as const,
  };
  if (type === "image")
    return {
      ...base,
      type: "image",
      fit: "cover",
      altText: `待补充：${role}`,
      style: { fill: { type: "solid", color: document.theme.colors.surface } },
    };
  if (type === "chart")
    return {
      ...base,
      type: "chart",
      chartType: "column",
      categories: ["A", "B", "C"],
      series: [{ name: "指标", values: [40, 65, 82] }],
      showLegend: false,
      showLabels: true,
    };
  if (type === "table")
    return {
      ...base,
      type: "table",
      columns: [
        { key: "item", label: "项目" },
        { key: "value", label: "内容" },
      ],
      rows: [{ item: { value: "示例" }, value: { value: "待完善" } }],
      headerVisible: true,
    };
  if (type === "metric")
    return {
      ...base,
      type: "metric",
      value: "38%",
      label: role,
      trend: "neutral",
      valueStyle: {
        ...textStyle,
        fontFamily: document.theme.fonts.heading,
        fontSize: 34,
      },
      labelStyle: textStyle,
    };
  if (type === "shape" || type === "connector" || type === "group")
    return {
      ...base,
      type: "shape",
      shape: "rounded-rectangle",
      text: role,
      textStyle,
      style: { fill: { type: "solid", color: document.theme.colors.surface } },
    };
  return {
    ...base,
    type: "text",
    role: role === "title" ? "slide-title" : "body",
    text: role === "title" ? "结论式标题" : `待完善：${role}`,
    textStyle,
  };
}

/** Materializes a real theme layout and inserts every missing required role. */
export function createLayoutRecipeOperations(
  document: StudioDocument,
  slideId: string,
  blockId: string,
  recipe: StudioRecipe,
  idFactory: StudioIdFactory,
): StudioOperation[] {
  const slide = document.slides.find((item) => item.id === slideId);
  const location = findBlock(document, blockId);
  if (!slide || !location || location.slide.id !== slideId)
    throw new Error("Recipe target is not a valid slide block.");
  if (recipe.recipeKind !== "layout")
    throw new Error("Only layout recipes can create Studio layouts.");
  const layoutId = `layout.${recipe.slug}`;
  const skeleton = recipe.skeleton.slice(
    0,
    recipe.constraints.maxPrimaryElements,
  );
  const width = document.canvas.width - 1.6;
  const body = skeleton.filter((item) => item.role !== "title");
  const columns =
    body.length > 1 && recipe.constraints.gridColumns >= 8 ? 2 : 1;
  const rows = Math.max(1, Math.ceil(body.length / columns));
  const bodyHeight = Math.max(0.6, (5.05 - (rows - 1) * 0.28) / rows);
  const frames = new Map<string, StudioFrame>();
  skeleton.forEach((item) => {
    if (item.role === "title") {
      frames.set(item.role, { x: 0.8, y: 0.55, width, height: 0.85 });
      return;
    }
    const bodyIndex = body.findIndex((candidate) => candidate === item);
    frames.set(item.role, {
      x: 0.8 + (bodyIndex % columns) * (columns === 2 ? 5.95 : 0),
      y: 1.65 + Math.floor(bodyIndex / columns) * (bodyHeight + 0.28),
      width: columns === 2 ? 5.55 : width,
      height: bodyHeight,
    });
  });
  const layout: StudioLayout = {
    id: layoutId,
    name: recipe.name,
    category: recipe.family,
    masterId: slide.masterId,
    regions: skeleton.map((item, index) => ({
      id: `${layoutId}.region.${index + 1}`,
      name: item.role,
      role:
        item.role === "title"
          ? "title"
          : item.type === "image"
            ? "media"
            : ["chart", "table", "metric"].includes(item.type)
              ? "data"
              : "body",
      frame: frames.get(item.role)!,
      accepts: [
        item.type === "connector" || item.type === "group"
          ? "shape"
          : item.type,
      ] as StudioElement["type"][],
      required: item.required,
    })),
    minElements: recipe.constraints.requiredRoles.length,
    maxElements: recipe.constraints.maxPrimaryElements,
  };
  const layouts = document.theme.layouts.some((item) => item.id === layoutId)
    ? document.theme.layouts.map((item) =>
        item.id === layoutId ? layout : item,
      )
    : [...document.theme.layouts, layout];
  const operations: StudioOperation[] = [
    {
      id: idFactory("layout-theme", 0),
      type: "update",
      actor: "user",
      label: `创建版式 ${recipe.name}`,
      target: { kind: "theme", id: document.theme.id },
      path: ["layouts"],
      value: json(layouts),
    },
    {
      id: idFactory("layout-slide", 1),
      type: "update",
      actor: "user",
      label: `应用版式 ${recipe.name}`,
      target: { kind: "slide", id: slideId },
      path: ["layoutId"],
      value: layoutId,
    },
  ];
  const used = new Set<string>();
  const slideElements = slide.sections.flatMap((section) =>
    section.blocks.flatMap((block) => block.elements),
  );
  for (const element of slideElements) {
    const role =
      typeof element.metadata?.recipeRole === "string"
        ? element.metadata.recipeRole
        : element.role === "slide-title" || element.role === "deck-title"
          ? "title"
          : undefined;
    if (!role || !frames.has(role) || used.has(role)) continue;
    used.add(role);
    operations.push(
      updateElement(
        element.id,
        ["frame"],
        json(frames.get(role)!),
        `映射版式区域 ${role}`,
        idFactory,
        operations.length,
      ),
    );
  }
  for (const role of recipe.constraints.requiredRoles) {
    if (used.has(role)) continue;
    const skeletonItem = skeleton.find((item) => item.role === role);
    if (!skeletonItem) continue;
    const element = recipeElement(
      document,
      skeletonItem.type,
      role,
      idFactory("recipe-element", operations.length),
      frames.get(role)!,
    );
    operations.push({
      id: idFactory("recipe-insert", operations.length),
      type: "insert",
      actor: "user",
      label: `补齐必需区域 ${role}`,
      parent: { kind: "block", id: blockId },
      index: location.block.elements.length + operations.length,
      value: json(element),
    });
  }
  return operations;
}
