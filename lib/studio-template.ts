import {
  createPublicTemplateManifest,
  type PublicTemplateManifest,
} from "./template-manifest";
import type { StudioDocument } from "./studio-types";
import type { Template } from "./types";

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
      layouts: document.theme.layouts.map((layout) => ({
        ...structuredClone(layout),
        regions: layout.regions.map((region) => ({
          ...structuredClone(region),
          required: region.required ?? false,
        })),
      })),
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
