import assert from "node:assert/strict";
import test from "node:test";

import JSZip from "jszip";

import { importPptxDocument } from "../lib/pptx-document-import.ts";
import {
  openValidatedPptxPackage,
  PptxPackageValidationError,
  preflightPptxZip,
  validatePptxPackage,
} from "../lib/pptx-package-validator.ts";
import { createStudioDocument } from "../lib/studio-core.ts";
import { exportStudioPptxBlob } from "../lib/studio-presentation.ts";
import { BUILT_IN_TEMPLATES } from "../lib/templates.ts";

const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function base(id, type, frame, zIndex) {
  return {
    id,
    name: id,
    type,
    frame,
    rotation: 0,
    zIndex,
    locked: false,
    visible: true,
    opacity: 1,
  };
}

function textStyle(fontSize, color = "172033") {
  return {
    fontFamily: "Aptos",
    fontSize,
    color,
    align: "left",
    verticalAlign: "top",
    lineHeight: 1.15,
    paragraphSpacing: 0,
    list: "none",
    columns: 1,
    overflow: "shrink",
  };
}

function richStudioDocument() {
  // Keep this round-trip fixture focused on the objects declared below. Built-in
  // templates intentionally add editable commercial-decoration shapes, while an
  // uploaded template preserves its own geometry and does not auto-compose them.
  const importFixtureTemplate = {
    ...BUILT_IN_TEMPLATES[0],
    source: { kind: "uploaded", fileName: "round-trip-fixture.pptx" },
  };
  const document = createStudioDocument(
    {
      title: "Editable PPTX round trip",
      language: "en-US",
      slides: [
        {
          id: "round-trip-one",
          type: "data",
          title: "Evidence opens as editable objects",
          content: [],
          chart: {
            type: "column",
            categories: ["Plan", "Build", "Review"],
            series: [{ name: "Readiness", values: [42, 71, 93] }],
          },
          notes: "ROUND_TRIP_NOTE_ONE",
        },
        {
          id: "round-trip-two",
          type: "content",
          title: "Hidden appendix",
          content: ["Source content remains editable."],
          notes: "ROUND_TRIP_NOTE_TWO",
        },
      ],
    },
    importFixtureTemplate,
  );
  document.slides[1].hidden = true;
  const title = document.slides[0].elements.find(
    (element) => element.role === "slide-title",
  );
  assert.ok(title);
  title.hyperlink = {
    url: "https://example.com/source",
    tooltip: "Open source",
  };

  const slide = document.slides[0];
  const block = slide.sections[0]?.blocks[0];
  assert.ok(block);
  const additions = [
    {
      ...base(
        "round-trip-shape",
        "shape",
        { x: 0.8, y: 5.75, width: 2.1, height: 0.65 },
        80,
      ),
      shape: "rounded-rectangle",
      text: "Editable shape",
      textStyle: {
        ...textStyle(15, "FFFFFF"),
        bold: true,
        align: "center",
        verticalAlign: "middle",
      },
      rotation: 7,
      hyperlink: {
        slideId: document.slides[1].id,
        tooltip: "Open appendix",
      },
      style: {
        fill: { type: "solid", color: "655CEB", opacity: 1 },
        stroke: { color: "4238C7", width: 1 },
        cornerRadius: 0.12,
      },
    },
    {
      ...base(
        "round-trip-image",
        "image",
        { x: 3.2, y: 5.55, width: 1.1, height: 0.9 },
        81,
      ),
      source: PNG_1X1,
      fit: "fill",
      crop: { left: 0.1, top: 0.05, right: 0.2, bottom: 0.15 },
      focalPoint: { x: 0.65, y: 0.4 },
      altText: "Imported pixel fixture",
    },
    {
      ...base(
        "round-trip-table",
        "table",
        { x: 9.35, y: 4.9, width: 3.1, height: 1.4 },
        82,
      ),
      columns: [
        { key: "stage", label: "Stage", width: 1.4 },
        { key: "owner", label: "Owner", width: 1.2 },
      ],
      rows: [
        { stage: { value: "Plan" }, owner: { value: "A" } },
        { stage: { value: "Build" }, owner: { value: "B" } },
      ],
      headerVisible: true,
      striped: true,
    },
  ];
  block.elements.push(...additions);
  slide.elements = block.elements;
  return document;
}

async function relationshipOrderedFixture() {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
      <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
      <Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
      <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
      <Override PartName="/ppt/notesSlides/notesSlide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>
    </Types>`,
  );
  zip.file(
    "ppt/presentation.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <p:sldIdLst><p:sldId r:id="rIdFirst" id="256"/><p:sldId r:id="rIdSecond" id="257"/></p:sldIdLst>
      <p:sldSz cx="9144000" cy="6858000"/>
    </p:presentation>`,
  );
  zip.file(
    "ppt/_rels/presentation.xml.rels",
    `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rIdFirst" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
      <Relationship Id="rIdSecond" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
    </Relationships>`,
  );
  const slideXml = (title, hidden = false) => `<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"${hidden ? ' show="0"' : ""}>
      <p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>
        <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr txBox="1"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="685800" y="457200"/><a:ext cx="7772400" cy="914400"/></a:xfrm><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr>
          <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="3200" b="1"/><a:t>${title}</a:t></a:r></a:p></p:txBody>
        </p:sp>
      </p:spTree></p:cSld>
    </p:sld>`;
  zip.file("ppt/slides/slide1.xml", slideXml("Second physical slide"));
  zip.file("ppt/slides/slide2.xml", slideXml("First by relationship order", true));
  const slideRels = (notes = false) => `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rIdLayout" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
      ${notes ? '<Relationship Id="rIdNotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>' : ""}
    </Relationships>`;
  zip.file("ppt/slides/_rels/slide1.xml.rels", slideRels(false));
  zip.file("ppt/slides/_rels/slide2.xml.rels", slideRels(true));
  zip.file(
    "ppt/slideLayouts/slideLayout1.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" type="titleOnly">
      <p:cSld name="Title only"><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="457200"/><a:ext cx="7772400" cy="914400"/></a:xfrm></p:spPr></p:sp></p:spTree></p:cSld>
    </p:sldLayout>`,
  );
  zip.file(
    "ppt/notesSlides/notesSlide1.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree>
      <p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes body"/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>ORDERED_NOTE</a:t></a:r></a:p></p:txBody></p:sp>
    </p:spTree></p:cSld></p:notes>`,
  );
  const bytes = await zip.generateAsync({ type: "uint8array" });
  return new File([bytes], "relationship-order.pptx", {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
}

async function unsupportedPresetShapeFixture() {
  const source = await relationshipOrderedFixture();
  const zip = await JSZip.loadAsync(await source.arrayBuffer());
  const slidePath = "ppt/slides/slide1.xml";
  const slideXml = await zip.file(slidePath).async("string");
  zip.file(
    slidePath,
    slideXml.replace(
      "</p:spTree>",
      `<p:sp><p:nvSpPr><p:cNvPr id="9" name="Decision chevron"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="914400" y="2743200"/><a:ext cx="2743200" cy="914400"/></a:xfrm><a:prstGeom prst="chevron"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="655CEB"/></a:solidFill></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="1800"/><a:t>Decision gate</a:t></a:r></a:p></p:txBody>
      </p:sp></p:spTree>`,
    ),
  );
  const bytes = await zip.generateAsync({ type: "uint8array" });
  return new File([bytes], "unsupported-preset-shape.pptx", {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
}

async function webMotionMappingFixture() {
  const blob = await exportStudioPptxBlob(richStudioDocument());
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const slidePath = "ppt/slides/slide1.xml";
  const slideXml = await zip.file(slidePath).async("string");
  const objectId = [...slideXml.matchAll(/<p:cNvPr\b[^>]*\bid="(\d+)"/gi)]
    .map((match) => match[1])
    .find((id) => id !== "1");
  assert.ok(objectId, "fixture needs a source shape id");
  const motionXml = `<p:transition spd="fast"><p:fade/></p:transition>
    <p:timing><p:tnLst><p:par><p:cTn dur="500"><p:childTnLst>
      <p:animEffect transition="in" filter="fade"><p:cBhvr>
        <p:cTn dur="420"><p:stCondLst><p:cond delay="80"/></p:stCondLst></p:cTn>
        <p:tgtEl><p:spTgt spid="${objectId}"/></p:tgtEl>
      </p:cBhvr></p:animEffect>
    </p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;
  zip.file(slidePath, slideXml.replace("</p:sld>", `${motionXml}</p:sld>`));
  const bytes = await zip.generateAsync({ type: "uint8array" });
  return new File([bytes], "motion-mapping.pptx", {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
}

test("opens a normal editable PPTX as a StudioDocument with explicit fidelity boundaries", async () => {
  const source = richStudioDocument();
  const blob = await exportStudioPptxBlob(source);
  const sourceValidation = await validatePptxPackage(blob, {
    allowExternalHyperlinks: true,
    allowSafeChartWorkbooks: true,
    expectations: {
      slideCount: 2,
      notesCount: 2,
      hiddenSlideCount: 1,
      widthInches: source.canvas.width,
      heightInches: source.canvas.height,
    },
  });
  assert.equal(sourceValidation.valid, true, sourceValidation.errors.join("\n"));
  assert.equal(sourceValidation.chartCount, 1);
  assert.equal(sourceValidation.chartWorkbookCount, 1);
  assert.equal(sourceValidation.externalHyperlinks.length, 1);

  const imported = await importPptxDocument(
    new File([blob], "editable-round-trip.pptx", { type: blob.type }),
  );
  assert.equal(imported.document.slides.length, 2);
  assert.equal(imported.document.slides[0].name, "Evidence opens as editable objects");
  assert.equal(imported.document.slides[1].hidden, true);
  assert.match(imported.document.slides[0].notes, /ROUND_TRIP_NOTE_ONE/);
  assert.match(imported.document.slides[1].notes, /ROUND_TRIP_NOTE_TWO/);
  assert.ok(Math.abs(imported.document.canvas.width - source.canvas.width) < 0.002);
  assert.ok(Math.abs(imported.document.canvas.height - source.canvas.height) < 0.002);
  assert.equal(imported.fidelity.editableObjects.chart, 1);
  assert.equal(imported.fidelity.editableObjects.image, 1);
  assert.equal(imported.fidelity.editableObjects.table, 1);
  assert.equal(imported.fidelity.editableObjects.shape, 1);
  assert.equal(imported.fidelity.hyperlinkCount, 2);
  assert.ok(imported.sourcePackage.bytes.byteLength > 20_000);

  const elements = imported.document.slides[0].elements;
  const chart = elements.find((element) => element.type === "chart");
  assert.deepEqual(chart?.categories, ["Plan", "Build", "Review"]);
  assert.deepEqual(chart?.series[0]?.values, [42, 71, 93]);
  const image = elements.find((element) => element.type === "image");
  assert.ok(image?.assetId);
  assert.deepEqual(image?.crop, {
    left: 0.1,
    top: 0.05,
    right: 0.2,
    bottom: 0.15,
  });
  assert.ok(
    imported.document.assets.some(
      (asset) => asset.id === image.assetId && asset.source.startsWith("data:image/png;base64,"),
    ),
  );
  const table = elements.find((element) => element.type === "table");
  assert.deepEqual(
    table?.rows.map((row) => row["column-1"]?.value),
    ["Plan", "Build"],
  );
  const shape = elements.find(
    (element) => element.type === "shape" && element.name === "round-trip-shape",
  );
  assert.equal(shape?.shape, "rounded-rectangle");
  assert.ok(Math.abs((shape?.rotation ?? 0) - 7) < 0.01);
  assert.equal(shape?.hyperlink?.slideId, imported.document.slides[1].id);
  assert.equal(shape?.hyperlink?.tooltip, "Open appendix");
  const linked = elements.find((element) => element.hyperlink?.url);
  assert.equal(linked?.hyperlink?.url, "https://example.com/source");
  assert.equal(linked?.hyperlink?.tooltip, "Open source");

  const reexported = await exportStudioPptxBlob(imported.document);
  const reexportValidation = await validatePptxPackage(reexported, {
    expectations: {
      slideCount: 2,
      notesCount: 2,
      hiddenSlideCount: 1,
      widthInches: imported.document.canvas.width,
      heightInches: imported.document.canvas.height,
    },
  });
  assert.equal(reexportValidation.valid, true, reexportValidation.errors.join("\n"));
  assert.equal(reexportValidation.chartCount, 1);
  assert.equal(reexportValidation.chartWorkbookCount, 1);
  assert.equal(reexportValidation.mediaCount, 1);
});

test("detects PPTX motion, maps safe effects to Web preview, and keeps re-export boundary explicit", async () => {
  const imported = await importPptxDocument(await webMotionMappingFixture());
  const firstSlide = imported.document.slides[0];
  assert.deepEqual(firstSlide.transition, {
    type: "fade",
    durationMs: 350,
    direction: "right",
  });
  const animated = firstSlide.elements.filter(
    (element) => element.entrance?.type !== "none",
  );
  assert.equal(animated.length, 1);
  assert.deepEqual(animated[0].entrance, {
    type: "fade",
    durationMs: 420,
    delayMs: 80,
    direction: "right",
  });
  const warningCodes = new Set(imported.fidelity.warnings.map((item) => item.code));
  assert.equal(warningCodes.has("TRANSITION_MAPPED_FOR_WEB"), true);
  assert.equal(warningCodes.has("ANIMATION_MAPPED_FOR_WEB"), true);
  assert.match(imported.fidelity.approximated.join(" "), /Web-preview motion/i);
  assert.match(imported.fidelity.unsupported.join(" "), /native PowerPoint animation/i);

  const reexported = await exportStudioPptxBlob(imported.document);
  const outputZip = await JSZip.loadAsync(await reexported.arrayBuffer());
  const outputSlide = await outputZip.file("ppt/slides/slide1.xml").async("string");
  assert.doesNotMatch(outputSlide, /<p:transition\b/i);
  assert.doesNotMatch(outputSlide, /<p:timing\b/i);
});

test("uses presentation relationship order, original 4:3 size, hidden state, and notes", async () => {
  const imported = await importPptxDocument(await relationshipOrderedFixture());
  assert.equal(imported.document.slides.length, 2);
  assert.equal(imported.document.slides[0].name, "First by relationship order");
  assert.equal(imported.document.slides[1].name, "Second physical slide");
  assert.equal(imported.document.slides[0].hidden, true);
  assert.equal(imported.document.slides[1].hidden, false);
  assert.equal(imported.document.slides[0].notes, "ORDERED_NOTE");
  assert.ok(Math.abs(imported.document.canvas.width - 10) < 0.001);
  assert.ok(Math.abs(imported.document.canvas.height - 7.5) < 0.001);

  const exported = await exportStudioPptxBlob(imported.document);
  const report = await validatePptxPackage(exported, {
    expectations: {
      slideCount: 2,
      hiddenSlideCount: 1,
      widthInches: 10,
      heightInches: 7.5,
    },
  });
  assert.equal(report.valid, true, report.errors.join("\n"));
});

test("unsupported preset geometry is never silently flattened to plain text", async () => {
  const imported = await importPptxDocument(
    await unsupportedPresetShapeFixture(),
  );
  const fallbackText = imported.document.slides
    .flatMap((slide) => slide.elements)
    .find((element) => element.type === "text" && element.text === "Decision gate");
  assert.ok(fallbackText, "the readable text should remain editable");
  assert.equal(imported.fidelity.opaqueObjectCount, 1);
  assert.equal(imported.fidelity.opaqueObjects[0]?.kind, "unsupported-shape");
  assert.match(imported.fidelity.opaqueObjects[0]?.reason ?? "", /chevron/);
  assert.ok(
    imported.fidelity.warnings.some(
      (warning) =>
        warning.code === "UNSUPPORTED_OBJECT_RETAINED_IN_SOURCE" &&
        /Decision chevron/.test(warning.message),
    ),
  );
});

test("central-directory preflight rejects a suspicious compression ratio before inflation", async () => {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", "A".repeat(2 * 1024 * 1024));
  const bytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 9 },
  });
  assert.throws(
    () =>
      preflightPptxZip(bytes, {
        maxInputBytes: 5 * 1024 * 1024,
        maxEntryBytes: 3 * 1024 * 1024,
        maxXmlBytes: 3 * 1024 * 1024,
        maxTotalUncompressedBytes: 3 * 1024 * 1024,
        maxCompressionRatio: 20,
      }),
    /suspicious compression ratio/i,
  );
  await assert.rejects(
    () =>
      openValidatedPptxPackage(bytes, {
        maxInputBytes: 5 * 1024 * 1024,
        maxEntryBytes: 3 * 1024 * 1024,
        maxXmlBytes: 3 * 1024 * 1024,
        maxTotalUncompressedBytes: 3 * 1024 * 1024,
        maxCompressionRatio: 20,
      }),
    (error) => {
      assert.ok(error instanceof PptxPackageValidationError);
      assert.equal(error.code, "INVALID_PPTX_PACKAGE");
      assert.match(error.report.errors.join(" "), /suspicious compression ratio/i);
      return true;
    },
  );
});

test("allows only chart-referenced inert XLSX embeddings and catches broken package relations", async () => {
  const blob = await exportStudioPptxBlob(richStudioDocument());
  const valid = await validatePptxPackage(blob);
  assert.equal(valid.valid, true, valid.errors.join("\n"));
  assert.equal(valid.chartWorkbookCount, 1);

  const archive = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  archive.file("ppt/embeddings/unreferenced.bin", new Uint8Array([1, 2, 3]));
  const withArbitraryEmbedding = await archive.generateAsync({ type: "uint8array" });
  const arbitraryReport = await validatePptxPackage(withArbitraryEmbedding);
  assert.equal(arbitraryReport.valid, false);
  assert.match(arbitraryReport.errors.join(" "), /unreferenced embedded package/i);
  await assert.rejects(
    () => openValidatedPptxPackage(withArbitraryEmbedding),
    (error) => {
      assert.ok(error instanceof PptxPackageValidationError);
      assert.equal(error.code, "INVALID_PPTX_PACKAGE");
      assert.equal(error.report.valid, false);
      assert.match(error.report.errors.join(" "), /unreferenced embedded package/i);
      return true;
    },
  );

  const disguisedArchive = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  disguisedArchive.file("ppt/custom/payload.bin", new Uint8Array([1, 2, 3]));
  disguisedArchive.file(
    "ppt/slides/_rels/slide1.xml.rels",
    `${await disguisedArchive.file("ppt/slides/_rels/slide1.xml.rels").async("string")}`.replace(
      "</Relationships>",
      '<Relationship Id="rIdArbitraryPackage" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/package" Target="../custom/payload.bin"/></Relationships>',
    ),
  );
  const disguisedReport = await validatePptxPackage(
    await disguisedArchive.generateAsync({ type: "uint8array" }),
  );
  assert.equal(disguisedReport.valid, false);
  assert.match(disguisedReport.errors.join(" "), /embedded-package relationship/i);

  const brokenArchive = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  const workbookPath = Object.keys(brokenArchive.files).find((name) =>
    /^ppt\/embeddings\/[^/]+\.xlsx$/i.test(name),
  );
  assert.ok(workbookPath);
  brokenArchive.remove(workbookPath);
  const brokenBytes = await brokenArchive.generateAsync({ type: "uint8array" });
  const brokenReport = await validatePptxPackage(brokenBytes);
  assert.equal(brokenReport.valid, false);
  assert.match(brokenReport.errors.join(" "), /missing|does not resolve/i);
});

test("can enforce a no-external-hyperlink export policy", async () => {
  const blob = await exportStudioPptxBlob(richStudioDocument());
  const report = await validatePptxPackage(blob, {
    allowExternalHyperlinks: false,
  });
  assert.equal(report.valid, false);
  assert.match(report.errors.join(" "), /unsafe external relationship/i);
});
