import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { importPptxTemplate } from "../lib/pptx-import.ts";

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
</Types>`;

const PRESENTATION = `<?xml version="1.0" encoding="UTF-8"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldSz cx="12192000" cy="6858000"/>
</p:presentation>`;

const THEME = `<?xml version="1.0" encoding="UTF-8"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Fixture theme">
  <a:themeElements>
    <a:clrScheme name="Fixture">
      <a:dk1><a:srgbClr val="111827"/></a:dk1>
      <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:accent1><a:srgbClr val="5B5CF0"/></a:accent1>
      <a:accent2><a:srgbClr val="23C9B8"/></a:accent2>
    </a:clrScheme>
    <a:fontScheme name="Fixture fonts">
      <a:majorFont><a:latin typeface="Aptos Display"/></a:majorFont>
      <a:minorFont><a:latin typeface="Aptos"/></a:minorFont>
    </a:fontScheme>
  </a:themeElements>
</a:theme>`;

const LAYOUT = `<?xml version="1.0" encoding="UTF-8"?>
<p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" type="twoObj">
  <p:cSld name="Evidence split">
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="914400" y="457200"/><a:ext cx="10972800" cy="914400"/></a:xfrm></p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Content 2"/><p:nvPr><p:ph type="obj"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="4" name="Accent rail"/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="457200" y="1828800"/><a:ext cx="228600" cy="3657600"/></a:xfrm></p:spPr>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sldLayout>`;

async function fixture(extraEntries = {}) {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", CONTENT_TYPES);
  zip.file("ppt/presentation.xml", PRESENTATION);
  zip.file("ppt/slides/slide1.xml", '<p:sld xmlns:p="urn:test"/>');
  zip.file("ppt/theme/theme1.xml", THEME);
  zip.file("ppt/slideLayouts/slideLayout1.xml", LAYOUT);
  for (const [name, value] of Object.entries(extraEntries))
    zip.file(name, value);
  const bytes = await zip.generateAsync({ type: "uint8array" });
  return new File([bytes], "fixture.pptx", {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
}

test("safely infers stable editable regions from PPTX slide-layout XML", async () => {
  const first = await importPptxTemplate(await fixture());
  const second = await importPptxTemplate(await fixture());

  assert.equal(first.metadata.inferredLayouts.length, 1);
  const layout = first.metadata.inferredLayouts[0];
  assert.equal(layout.id, second.metadata.inferredLayouts[0].id);
  assert.equal(layout.name, "Evidence split");
  assert.equal(layout.category, "content");
  assert.equal(layout.regions.length, 3);

  const title = layout.regions.find((region) => region.role === "title");
  assert.deepEqual(title?.frame, { x: 1, y: 0.5, width: 12, height: 1 });
  assert.equal(title?.required, true);
  assert.deepEqual(title?.accepts, ["text"]);

  const body = layout.regions.find(
    (region) => region.placeholderType === "obj",
  );
  assert.ok(body);
  assert.ok(
    body.frame.width > 1,
    "placeholder without xfrm receives a safe semantic fallback",
  );
  assert.ok(body.accepts.includes("chart"));

  const custom = layout.regions.find((region) => region.name === "Accent rail");
  assert.deepEqual(custom?.frame, { x: 0.5, y: 2, width: 0.25, height: 4 });
  assert.equal(custom?.placeholderType, undefined);

  assert.deepEqual(
    first.template.studioDesignSystem?.layouts,
    first.metadata.inferredLayouts,
  );
  assert.equal(first.template.studioDesignSystem?.source, "pptx-inferred");
  assert.ok(
    first.warningDetails.some(
      (warning) => warning.code === "LAYOUTS_STRUCTURALLY_INFERRED",
    ),
  );
  assert.ok(
    first.warningDetails.some(
      (warning) => warning.code === "MEDIA_ANIMATIONS_IGNORED",
    ),
  );
  assert.ok(
    !first.warningDetails.some(
      (warning) => warning.code === "LAYOUTS_NOT_COPIED",
    ),
  );
});

test("rejects a layout package with a remote media relationship", async () => {
  const maliciousRelationships = `<?xml version="1.0" encoding="UTF-8"?>
  <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
    <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image"
      Target="file:///C:/sensitive.png" TargetMode="External"/>
  </Relationships>`;
  const file = await fixture({
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": maliciousRelationships,
  });
  await assert.rejects(() => importPptxTemplate(file), /危险的外部关系/);
});
