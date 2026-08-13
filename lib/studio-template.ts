import {
  createPublicTemplateManifest,
  type PublicTemplateManifest,
} from "./template-manifest";
import type { StudioDocument } from "./studio-types";
import { createStudioDocument, normalizeStudioDocument, STUDIO_CANVAS } from "./studio-core";
import type { ImportedTemplateResult, Template } from "./types";

function slug(value: string, fallback = "studio-template"): string {
  const normalized = value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
  return normalized || fallback;
}

export interface ImportedTemplateSelection {
  name: string;
  layoutIds: string[];
}

/**
 * Finalizes only explicitly selected, already validated OOXML-derived layouts.
 * It never reopens the package or relaxes import security checks.
 */
export function finalizeImportedTemplate(
  imported: ImportedTemplateResult,
  selection: ImportedTemplateSelection,
): Template {
  const name = selection.name.trim().replace(/\s+/g, " ").slice(0, 80);
  if (!name) throw new Error("请先为模板命名。");
  const available = imported.metadata.inferredLayouts;
  const selectedIds = new Set(selection.layoutIds);
  const layouts = available.filter((layout) => selectedIds.has(layout.id));
  if (!layouts.length) throw new Error("至少选择一个可复用版式。");
  if (layouts.length !== selectedIds.size)
    throw new Error("选择中包含不属于此 PPTX 的版式，已停止保存。");
  const referencedMasterIds = new Set(
    layouts.map((layout) => layout.masterId).filter(Boolean),
  );
  const importedMasters = imported.metadata.masters.filter(
    (master) => !referencedMasterIds.size || referencedMasterIds.has(master.id),
  );
  return {
    ...structuredClone(imported.template),
    name,
    description: `从 ${imported.metadata.fileName} 提取的个人模板，保存 ${layouts.length} 个已验证版式。`,
    tags: [
      ...new Set([
        ...imported.template.tags,
        `${layouts.length} 个版式`,
        "已试套用",
      ]),
    ],
    studioDesignSystem: {
      ...structuredClone(imported.template.studioDesignSystem),
      layouts: structuredClone(layouts),
      importedMasters: structuredClone(importedMasters),
      extractionEvidence: structuredClone(imported.metadata.extractionEvidence),
    },
  };
}

function scaleFrame(
  frame: { x: number; y: number; width: number; height: number },
  scaleX: number,
  scaleY: number,
) {
  return {
    x: frame.x * scaleX,
    y: frame.y * scaleY,
    width: frame.width * scaleX,
    height: frame.height * scaleY,
  };
}

/** Builds the four required representative slides used by the extraction gate. */
export function createImportedTemplateRepresentativeDocument(
  template: Template,
): StudioDocument {
  const deck = {
    title: "模板试套用",
    subtitle: "封面、内容、数据与结尾四类代表页",
    language: "zh-CN",
    slides: [
      {
        id: "template-preview-cover",
        type: "cover" as const,
        title: "让重要观点一眼被看见",
        subtitle: "封面代表页 · 检查标题层级与安全区",
        author: "呈光模板测试",
      },
      {
        id: "template-preview-content",
        type: "content" as const,
        title: "内容页需要稳定的阅读顺序",
        content: ["一个结论式标题", "两到三个关键论据", "清晰的内容与媒体占位"],
      },
      {
        id: "template-preview-data",
        type: "data" as const,
        title: "数据页必须让证据支持结论",
        content: ["趋势持续改善", "核心指标已达到目标"],
        chart: {
          type: "column" as const,
          categories: ["计划", "执行", "复核"],
          series: [{ name: "完成度", values: [38, 72, 94] }],
          showLegend: false,
        },
        insight: "关键证据与文字结论保持同一视觉重心。",
      },
      {
        id: "template-preview-closing",
        type: "closing" as const,
        title: "下一步：把模板用于真实内容",
        body: "结尾页检查行动号召、留白和品牌一致性。",
        callToAction: "开始创作",
      },
    ],
  };
  const document = createStudioDocument(deck, template);
  const target = template.pageSize;
  if (!target) return document;
  if (
    Math.abs(document.canvas.width - target.width) < 0.001 &&
    Math.abs(document.canvas.height - target.height) < 0.001
  )
    return document;
  const scaleX = target.width / STUDIO_CANVAS.width;
  const scaleY = target.height / STUDIO_CANVAS.height;
  if (Math.abs(scaleX - 1) < 0.001 && Math.abs(scaleY - 1) < 0.001)
    return document;
  const resized = structuredClone(document);
  resized.canvas = { ...target };
  resized.theme.layouts = resized.theme.layouts.map((layout) => ({
    ...layout,
    elements: layout.elements?.map((element) => ({
      ...element,
      frame: scaleFrame(element.frame, scaleX, scaleY),
    })),
    regions: layout.regions.map((region) => ({
      ...region,
      frame: scaleFrame(region.frame, scaleX, scaleY),
    })),
  }));
  resized.theme.masters = resized.theme.masters.map((master) => ({
    ...master,
    elements: master.elements.map((element) => ({
      ...element,
      frame: scaleFrame(element.frame, scaleX, scaleY),
    })),
  }));
  resized.slides = resized.slides.map((slide) => ({
    ...slide,
    elements: slide.elements.map((element) => ({
      ...element,
      frame: scaleFrame(element.frame, scaleX, scaleY),
    })),
    sections: slide.sections.map((section) => ({
      ...section,
      blocks: section.blocks.map((block) => ({
        ...block,
        frame: scaleFrame(block.frame, scaleX, scaleY),
        elements: block.elements.map((element) => ({
          ...element,
          frame: scaleFrame(element.frame, scaleX, scaleY),
        })),
      })),
    })),
  }));
  return normalizeStudioDocument(resized);
}

export function studioDocumentToTemplate(document: StudioDocument): Template {
  const id = slug(
    document.theme.id || document.theme.name,
    `personal-${document.id.slice(-12)}`,
  );
  const colors = document.theme.colors;
  return {
    id,
    name: document.theme.name || `${document.title} 设计系统`,
    description: `由「${document.title}」保存的个人设计系统，包含 ${document.theme.layouts.length} 套版式、${document.theme.masters.length} 个母版和 ${document.theme.components.length} 个组件。`,
    category: "个人模板",
    style: "custom",
    colors: {
      background: colors.background,
      text: colors.text,
      primary: colors.primary,
      accent: colors.accent,
    },
    palette: {
      primary: colors.primary,
      secondary: colors.secondary,
      accent: colors.accent,
      background: colors.background,
      surface: colors.surface,
      text: colors.text,
      muted: colors.muted,
      positive: colors.positive,
      negative: colors.negative,
    },
    typography: {
      headingFont: document.theme.fonts.heading,
      bodyFont: document.theme.fonts.body,
      monoFont: document.theme.fonts.mono,
    },
    pageSize: document.canvas,
    source: { kind: "personal", importedAt: new Date().toISOString() },
    author: document.author || "呈光用户",
    tags: ["个人", "Studio", "可编辑", "设计系统"],
    preview: {
      background: colors.background,
      foreground: colors.text,
      accent: colors.accent,
    },
    studioDesignSystem: {
      source: "native",
      inferenceVersion: "1.0",
      theme: structuredClone(document.theme),
      brand: structuredClone(document.brand),
      // Native Studio layouts already live losslessly in `theme`; the compact
      // OOXML-derived summary field is intentionally reserved for imports.
    },
  };
}

export interface StudioPublicTemplateManifest extends PublicTemplateManifest {
  layouts: Array<{
    id: string;
    type:
      | "cover"
      | "section"
      | "content"
      | "data"
      | "quote"
      | "closing"
      | "metrics"
      | "end";
    name: string;
    maxTitleLength?: number;
    maxContentItems?: number;
  }>;
  extensions: {
    "ai.chenguang.studio": {
      schemaVersion: "1.0";
      theme: StudioDocument["theme"];
      brand: StudioDocument["brand"];
    };
  };
}

/** Create a validator-compatible GitHub submission manifest with the full Studio design system. */
export function createStudioPublicTemplateManifest(
  document: StudioDocument,
  version = "1.0.0",
): StudioPublicTemplateManifest {
  const template = studioDocumentToTemplate(document);
  return {
    ...createPublicTemplateManifest(template, version),
    layouts: document.theme.layouts.map((layout, index) => ({
      id: slug(layout.id, `layout-${index + 1}`),
      type: layout.category.toLowerCase().includes("封面")
        ? "cover"
        : "content",
      name: layout.name.slice(0, 80),
      maxTitleLength: 120,
      maxContentItems: Math.max(0, Math.min(30, layout.maxElements ?? 8)),
    })),
    extensions: {
      "ai.chenguang.studio": {
        schemaVersion: "1.0",
        theme: document.theme,
        brand: document.brand,
      },
    },
  };
}
