import assert from "node:assert/strict";
import test from "node:test";

import { createStudioDocument } from "../lib/studio-core";
import {
  createStudioPublicTemplateManifest,
  studioDocumentToTemplate,
} from "../lib/studio-template";
import {
  bindDefaultStudioTokens,
  resolveStudioElementTokens,
} from "../lib/studio-tokens";
import { BUILT_IN_TEMPLATES } from "../lib/templates";

function fixture() {
  const template = BUILT_IN_TEMPLATES[0];
  assert.ok(template);
  return createStudioDocument(
    {
      title: "Reusable Studio system",
      language: "zh-CN",
      slides: [
        {
          id: "slide-1",
          type: "content",
          title: "Token-bound title",
          content: ["A reusable body paragraph"],
        },
      ],
    },
    template,
  );
}

test("semantic token bindings resolve from the current theme without mutating source objects", () => {
  const bound = bindDefaultStudioTokens(fixture());
  const title = bound.slides[0].elements.find(
    (element) => element.role === "slide-title",
  );
  assert.ok(title?.tokenBindings);
  const source = structuredClone(title);
  bound.theme.colors.text = "112233";
  bound.theme.fonts.heading = "Test Heading";
  const resolved = resolveStudioElementTokens(title, bound.theme);
  assert.equal(resolved.type, "text");
  if (resolved.type === "text") {
    assert.equal(resolved.textStyle.color, "112233");
    assert.equal(resolved.textStyle.fontFamily, "Test Heading");
  }
  assert.deepEqual(title, source);
});

test("a Studio design system saves as a personal template and GitHub submission manifest", () => {
  const document = bindDefaultStudioTokens(fixture());
  const template = studioDocumentToTemplate(document);
  assert.equal(template.source.kind, "personal");
  assert.equal(template.style, "custom");
  assert.equal(template.pageSize?.width, document.canvas.width);
  assert.equal(
    template.studioDesignSystem?.theme?.layouts.length,
    document.theme.layouts.length,
  );
  const reused = createStudioDocument(
    {
      title: "Reused personal template",
      slides: [
        { id: "reuse-1", type: "content", title: "Reuse", content: ["Body"] },
      ],
    },
    template,
  );
  assert.equal(reused.theme.layouts.length, document.theme.layouts.length);
  assert.deepEqual(reused.brand.rules, document.brand.rules);
  const manifest = createStudioPublicTemplateManifest(document);
  assert.equal(manifest.schemaVersion, "1.0.0");
  assert.equal(manifest.version, "1.0.0");
  assert.equal(manifest.source.kind, "github");
  assert.ok(manifest.layouts.length >= 1);
  assert.equal(
    manifest.extensions["ai.chenguang.studio"].theme.layouts.length,
    document.theme.layouts.length,
  );
  for (const layout of manifest.layouts) {
    assert.match(layout.id, /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/);
    assert.ok(["cover", "content"].includes(layout.type));
    assert.ok(layout.maxContentItems >= 0 && layout.maxContentItems <= 30);
  }
});
