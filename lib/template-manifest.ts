import type { Template } from "./types";

export interface PublicTemplateManifest extends Omit<Template, "source"> {
  schemaVersion: "1.0.0";
  version: string;
  license: "CC-BY-4.0";
  source: {
    kind: "github";
    repository: ".";
  };
  capabilities: {
    slideTypes: readonly string[];
    editableCharts: true;
    speakerNotes: true;
  };
}

/**
 * Convert any built-in, uploaded or remote template into a portable public
 * manifest. The result is accepted by schemas/template.schema.json and is
 * ready to place under templates/<id>/<version>/manifest.json in a PR.
 */
export function createPublicTemplateManifest(
  template: Template,
  version = "1.0.0",
): PublicTemplateManifest {
  return {
    schemaVersion: "1.0.0",
    version,
    id: template.id,
    name: template.name,
    description: template.description,
    category: template.category,
    style: template.style,
    colors: template.colors,
    palette: template.palette,
    typography: template.typography,
    ...(template.pageSize ? { pageSize: template.pageSize } : {}),
    source: { kind: "github", repository: "." },
    author: template.author,
    tags: template.tags,
    ...(template.preview ? { preview: template.preview } : {}),
    license: "CC-BY-4.0",
    capabilities: {
      slideTypes: ["cover", "section", "content", "data", "quote", "closing", "metrics", "end"],
      editableCharts: true,
      speakerNotes: true,
    },
  };
}
