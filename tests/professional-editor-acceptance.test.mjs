import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { importPptxDocument } from "../lib/pptx-document-import.ts";
import {
  openValidatedPptxPackage,
  validatePptxPackage,
} from "../lib/pptx-package-validator.ts";
import { runStudioQa } from "../lib/studio-core.ts";
import { studioGroupMemberIds } from "../lib/studio-interactions.ts";
import { exportStudioPptxBlob } from "../lib/studio-presentation.ts";
import { hydratePremiumMedia } from "../lib/visual-composer.ts";
import { buildProfessionalEditorAcceptanceFixture } from "./helpers/professional-editor-fixture.mjs";

async function fetchBundledPremiumMedia(path) {
  const pathname = String(path);
  const bytes = await readFile(`public${pathname}`);
  return new Response(bytes, {
    status: 200,
    headers: { "content-type": "image/png" },
  });
}

function element(document, slideId, elementId) {
  return document.slides
    .find((slide) => slide.id === slideId)
    ?.elements.find((candidate) => candidate.id === elementId);
}

test(
  "professional editor acceptance: generation through editable PPTX package validation",
  { timeout: 60_000 },
  async () => {
    const fixture = buildProfessionalEditorAcceptanceFixture();
    const document = await hydratePremiumMedia(fixture.document, {
      fetcher: fetchBundledPremiumMedia,
    });
    const { generated, targetSlideId } = fixture;

    assert.equal(generated.deck.slides.length, 6);
    assert.equal(generated.pipeline.quality.passed, true);
    assert.deepEqual(
      generated.pipeline.stages.map((stage) => stage.id),
      fixture.expectedStageIds,
      "the acceptance deck must come through every public generation stage",
    );

    const targetSlide = document.slides.find(
      (slide) => slide.id === targetSlideId,
    );
    assert.ok(targetSlide);
    assert.equal(targetSlide.layoutId, fixture.acceptanceLayout.id);
    assert.ok(
      document.theme.layouts.some(
        (layout) => layout.id === fixture.acceptanceLayout.id,
      ),
    );
    for (const [elementId, regionId] of [
      [fixture.richTextId, "acceptance-region-body"],
      [fixture.imageId, "acceptance-region-media"],
      [fixture.chartId, "acceptance-region-chart"],
      [fixture.tableId, "acceptance-region-table"],
    ]) {
      const object = element(document, targetSlideId, elementId);
      const region = fixture.acceptanceLayout.regions.find(
        (candidate) => candidate.id === regionId,
      );
      assert.ok(object);
      assert.ok(region);
      assert.ok(
        object.frame.x >= region.frame.x &&
          object.frame.y >= region.frame.y &&
          object.frame.x + object.frame.width <=
            region.frame.x + region.frame.width + 0.001 &&
          object.frame.y + object.frame.height <=
            region.frame.y + region.frame.height + 0.001,
        `${elementId} should be materialized inside its semantic layout region`,
      );
    }

    const richText = element(document, targetSlideId, fixture.richTextId);
    assert.equal(richText?.type, "text");
    assert.equal(
      richText.runs.map((run) => run.text).join(""),
      richText.text,
      "character styling must not change the plain-text projection",
    );
    assert.ok(
      richText.runs.some((run) => run.style?.bold),
      "the selected first range should remain bold",
    );
    assert.ok(
      richText.runs.some(
        (run) => run.style?.italic && run.style?.underline,
      ),
      "the selected final range should retain combined emphasis",
    );

    assert.deepEqual(
      studioGroupMemberIds(
        document,
        targetSlideId,
        fixture.groupedShapeIds[0],
      ).sort(),
      [...fixture.groupedShapeIds].sort(),
    );
    for (const id of fixture.groupedShapeIds) {
      const grouped = element(document, targetSlideId, id);
      assert.equal(grouped?.metadata?.groupId, "acceptance-group");
      assert.notDeepEqual(grouped?.frame, fixture.initialFrames[id]);
      assert.deepEqual(grouped?.frame, fixture.finalFrames[id]);
      assert.ok(grouped.rotation >= 8);
    }
    assert.ok(
      fixture.snap.guides.some(
        (guide) => guide.axis === "x" && guide.kind === "canvas",
      ),
      "the transformed selection should use a real canvas smart guide",
    );

    assert.deepEqual(
      document.storySections.map((section) => section.name),
      ["Decision framing", "Evidence and next action"],
    );
    assert.equal(
      new Set(
        document.storySections.flatMap((section) => section.slideIds),
      ).size,
      document.slides.length,
      "every slide must belong to exactly one acceptance story section",
    );
    for (const section of document.storySections) {
      for (const slideId of section.slideIds) {
        assert.equal(
          document.slides.find((slide) => slide.id === slideId)
            ?.storySectionId,
          section.id,
        );
      }
    }

    const qa = runStudioQa(document);
    assert.equal(
      qa.summary.errors,
      0,
      qa.issues
        .filter((issue) => issue.severity === "error")
        .map((issue) => `${issue.code}: ${issue.message}`)
        .join("\n"),
    );
    assert.equal(qa.passed, true, JSON.stringify(qa, null, 2));
    assert.ok(
      qa.issues.some(
        (issue) =>
          issue.code === "TABLE_PREVIEW_LIMITATION" &&
          issue.elementId === fixture.tableId,
      ),
      "QA should disclose the editor/native-table preview boundary",
    );

    const embeddedImageCount = document.slides
      .flatMap((slide) => slide.elements)
      .filter(
        (candidate) =>
          candidate.type === "image" &&
          candidate.visible &&
          candidate.source?.startsWith("data:image/"),
      ).length;

    const blob = await exportStudioPptxBlob(document);
    assert.ok(blob.size > 20_000, "the export should be a real OOXML package");
    const validation = await validatePptxPackage(blob, {
      allowExternalHyperlinks: true,
      allowSafeChartWorkbooks: true,
      expectations: {
        slideCount: document.slides.length,
        notesCount: document.slides.length,
        hiddenSlideCount: 0,
        widthInches: document.canvas.width,
        heightInches: document.canvas.height,
      },
    });
    assert.equal(
      validation.valid,
      true,
      validation.errors.join("\n"),
    );
    assert.equal(validation.chartCount, 1);
    assert.equal(validation.chartWorkbookCount, 1);
    assert.equal(validation.mediaCount, embeddedImageCount);
    assert.equal(validation.externalHyperlinks.length, 0);
    assert.equal(validation.safeChartWorkbookPaths.length, 1);

    const opened = await openValidatedPptxPackage(blob, {
      allowSafeChartWorkbooks: true,
    });
    const targetSlideNumber =
      document.slides.findIndex((slide) => slide.id === targetSlideId) + 1;
    const slideXmlPath = `ppt/slides/slide${targetSlideNumber}.xml`;
    const notesXmlPath = `ppt/notesSlides/notesSlide${targetSlideNumber}.xml`;
    const slideXmlFile = opened.zip.file(slideXmlPath);
    const notesXmlFile = opened.zip.file(notesXmlPath);
    assert.ok(slideXmlFile, `missing ${slideXmlPath}`);
    assert.ok(notesXmlFile, `missing ${notesXmlPath}`);
    const [slideXml, notesXml] = await Promise.all([
      slideXmlFile.async("string"),
      notesXmlFile.async("string"),
    ]);
    assert.match(slideXml, /Reviewable/);
    assert.match(slideXml, /visual hierarchy/);
    assert.match(slideXml, /<a:rPr\b[^>]*\bb="1"/);
    assert.match(slideXml, /<a:rPr\b[^>]*\bi="1"/);
    assert.match(slideXml, /<a:tbl>/);
    assert.match(slideXml, /<p:pic>/);
    assert.match(slideXml, /<c:chart\b[^>]*\br:id="rId\d+"/);
    assert.match(notesXml, /\[Sources\]/);
    assert.doesNotMatch(
      Object.keys(opened.zip.files).join("\n"),
      /vbaProject\.bin|activeX|oleObject/iu,
    );

    const imported = await importPptxDocument(
      new File([blob], "professional-editor-acceptance.pptx", {
        type: blob.type,
      }),
    );
    assert.equal(imported.document.slides.length, document.slides.length);
    assert.ok(imported.fidelity.editableObjects.text >= 1);
    assert.equal(imported.fidelity.editableObjects.image, embeddedImageCount);
    assert.equal(imported.fidelity.editableObjects.chart, 1);
    assert.equal(imported.fidelity.editableObjects.table, 1);
    assert.ok(
      imported.document.slides[targetSlideNumber - 1].elements.some(
        (candidate) =>
          candidate.type === "text" &&
          candidate.text.includes("Reviewable changes"),
      ),
      "the exported rich text should reopen as an editable text object",
    );
  },
);
