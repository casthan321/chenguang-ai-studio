import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { importPptxTemplate } from "../lib/pptx-import.ts";
import {
  createImportedTemplateRepresentativeDocument,
  finalizeImportedTemplate,
} from "../lib/studio-template.ts";
import { createStudioDocument } from "../lib/studio-core.ts";
import { resolveStudioSlideScene } from "../lib/studio-scene.ts";
import { exportStudioPptxBlob } from "../lib/studio-presentation.ts";

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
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

const MASTER = `<?xml version="1.0" encoding="UTF-8"?>
<p:sldMaster xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld name="Fixture master">
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="F7F8FC"/></a:solidFill></p:bgPr></p:bg>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="8" name="Master accent"/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="304800" cy="6858000"/></a:xfrm><a:solidFill><a:srgbClr val="5B5CF0"/></a:solidFill></p:spPr>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sldMaster>`;

const INHERITANCE_MASTER = `<?xml version="1.0" encoding="UTF-8"?>
<p:sldMaster xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld name="Inheritance fixture master">
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="F4F1E8"/></a:solidFill></p:bgPr></p:bg>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="8" name="Master shape that must stay hidden"/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="0" y="0"/><a:ext cx="457200" cy="6858000"/></a:xfrm>
          <a:solidFill><a:srgbClr val="B00020"/></a:solidFill>
        </p:spPr>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sldMaster>`;

const STYLED_LAYOUT = `<?xml version="1.0" encoding="UTF-8"?>
<p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  type="twoObj" showMasterSp="0">
  <p:cSld name="Styled hidden-master layout">
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="DDEEFF"/></a:solidFill></p:bgPr></p:bg>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Styled title"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="914400" y="457200"/><a:ext cx="10972800" cy="914400"/></a:xfrm></p:spPr>
        <p:txBody>
          <a:bodyPr anchor="b"/><a:lstStyle/>
          <a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="3200" b="1" i="1"><a:latin typeface="Noto Sans CJK SC"/><a:solidFill><a:srgbClr val="123456"/></a:solidFill></a:rPr><a:t>Title placeholder</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Styled body"/><p:nvPr><p:ph type="obj"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="914400" y="1828800"/><a:ext cx="7315200" cy="3657600"/></a:xfrm></p:spPr>
        <p:txBody>
          <a:bodyPr anchor="ctr"/><a:lstStyle/>
          <a:p><a:pPr algn="r"/><a:r><a:rPr sz="2100" b="0" i="0"><a:latin typeface="Source Han Sans SC"/><a:solidFill><a:srgbClr val="654321"/></a:solidFill></a:rPr><a:t>Body placeholder</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="4" name="Rotated translucent decoration"/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm rot="5400000"><a:off x="9144000" y="2057400"/><a:ext cx="1828800" cy="914400"/></a:xfrm>
          <a:prstGeom prst="roundRect"/>
          <a:solidFill><a:schemeClr val="accent1"><a:alpha val="50000"/></a:schemeClr></a:solidFill>
          <a:ln w="38100"><a:solidFill><a:schemeClr val="accent2"><a:alpha val="25000"/></a:schemeClr></a:solidFill><a:prstDash val="dash"/></a:ln>
        </p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="5" name="Unsupported vertical copy"/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="10972800" y="1828800"/><a:ext cx="457200" cy="2743200"/></a:xfrm></p:spPr>
        <p:txBody><a:bodyPr vert="vert270"/><a:lstStyle/><a:p><a:r><a:rPr sz="1400"/><a:t>Vertical copy</a:t></a:r></a:p></p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sldLayout>`;

const MASTER_BACKGROUND_LAYOUT = `<?xml version="1.0" encoding="UTF-8"?>
<p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  type="twoObj" showMasterSp="0">
  <p:cSld name="Master-background layout">
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Inherited-background title"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="914400" y="457200"/><a:ext cx="10972800" cy="914400"/></a:xfrm></p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Inherited-background body"/><p:nvPr><p:ph type="obj"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="914400" y="1828800"/><a:ext cx="10058400" cy="3657600"/></a:xfrm></p:spPr>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sldLayout>`;

const LAYOUT_RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`;

const MASTER_WITH_LOGO = `<?xml version="1.0" encoding="UTF-8"?>
<p:sldMaster xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld name="Fixture master with logo">
    <p:spTree>
      <p:pic>
        <p:nvPicPr><p:cNvPr id="12" name="Authentic package logo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
        <p:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
        <p:spPr><a:xfrm><a:off x="9144000" y="228600"/><a:ext cx="1828800" cy="914400"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr>
      </p:pic>
    </p:spTree>
  </p:cSld>
</p:sldMaster>`;

const MASTER_LOGO_RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/logo.png"/>
</Relationships>`;

// 1x1 opaque PNG; package relationship and byte budget are what this test exercises.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=",
  "base64",
);

async function fixture(extraEntries = {}) {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", CONTENT_TYPES);
  zip.file("ppt/presentation.xml", PRESENTATION);
  zip.file("ppt/slides/slide1.xml", '<p:sld xmlns:p="urn:test"/>');
  zip.file("ppt/theme/theme1.xml", THEME);
  zip.file("ppt/slideLayouts/slideLayout1.xml", LAYOUT);
  zip.file("ppt/slideLayouts/_rels/slideLayout1.xml.rels", LAYOUT_RELS);
  zip.file("ppt/slideMasters/slideMaster1.xml", MASTER);
  for (const [name, value] of Object.entries(extraEntries))
    zip.file(name, value);
  const bytes = await zip.generateAsync({ type: "uint8array" });
  return new File([bytes], "fixture.pptx", {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
}

async function fixtureWithoutMasterOrLayout() {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
      <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
      <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
    </Types>`,
  );
  zip.file("ppt/presentation.xml", PRESENTATION);
  zip.file("ppt/slides/slide1.xml", '<p:sld xmlns:p="urn:test"/>');
  zip.file("ppt/theme/theme1.xml", THEME);
  const bytes = await zip.generateAsync({ type: "uint8array" });
  return new File([bytes], "theme-only.pptx", {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
}

async function fixtureWithLayoutButNoMaster() {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
      <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
      <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
      <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
    </Types>`,
  );
  zip.file("ppt/presentation.xml", PRESENTATION);
  zip.file("ppt/slides/slide1.xml", '<p:sld xmlns:p="urn:test"/>');
  zip.file("ppt/theme/theme1.xml", THEME);
  zip.file("ppt/slideLayouts/slideLayout1.xml", LAYOUT);
  const bytes = await zip.generateAsync({ type: "uint8array" });
  return new File([bytes], "layout-without-master.pptx", {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
}

test("safely infers stable editable regions from PPTX slide-layout XML", async () => {
  const first = await importPptxTemplate(await fixture());
  const second = await importPptxTemplate(await fixture());

  const layout = first.metadata.inferredLayouts.find(
    (candidate) => candidate.name === "Evidence split",
  );
  const secondLayout = second.metadata.inferredLayouts.find(
    (candidate) => candidate.name === "Evidence split",
  );
  assert.ok(layout);
  assert.ok(secondLayout);
  assert.equal(layout.id, secondLayout.id);
  assert.equal(layout.name, "Evidence split");
  assert.equal(layout.category, "content");
  assert.equal(layout.masterId, first.metadata.masters[0].id);
  assert.equal(layout.derivationSource, "ooxml-layout");
  assert.deepEqual(
    new Set(
      first.metadata.inferredLayouts
        .filter((candidate) => candidate.derivationSource === "semantic-fallback")
        .map((candidate) => candidate.category),
    ),
    new Set(["cover", "data", "closing"]),
  );
  assert.equal(first.metadata.masters[0].name, "Fixture master");
  assert.equal(first.metadata.masters[0].background, "F7F8FC");
  assert.equal(first.metadata.masters[0].layoutIds[0], layout.id);
  assert.ok(
    first.metadata.masters[0].previewPrimitives.some(
      (primitive) => primitive.name === "Master accent" && primitive.fill === "5B5CF0",
    ),
  );
  assert.equal(layout.regions.length, 2, "decorative shapes are not reusable slots");

  const title = layout.regions.find((region) => region.role === "title");
  assert.deepEqual(title?.frame, { x: 1, y: 0.5, width: 12, height: 1 });
  assert.equal(title?.required, true);
  assert.equal(title?.geometrySource, "observed");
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
  assert.equal(body.geometrySource, "inferred");

  const decoration = layout.previewPrimitives.find(
    (primitive) => primitive.name === "Accent rail",
  );
  assert.deepEqual(decoration?.frame, { x: 0.5, y: 2, width: 0.25, height: 4 });
  assert.equal(decoration?.placeholderType, undefined);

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
  assert.deepEqual(
    new Set(first.metadata.extractionEvidence.map((item) => item.level)),
    new Set(["observed", "inferred", "unsupported"]),
  );

  const selected = finalizeImportedTemplate(first, {
    name: "Fixture reusable system",
    layoutIds: [layout.id],
  });
  assert.equal(selected.name, "Fixture reusable system");
  assert.equal(selected.studioDesignSystem?.layouts?.length, 1);
  assert.equal(selected.studioDesignSystem?.importedMasters?.length, 1);
  assert.throws(
    () =>
      finalizeImportedTemplate(first, {
        name: "Unsafe selection",
        layoutIds: ["not-from-this-package"],
      }),
    /至少选择|不属于此 PPTX/,
  );
  const representative = createImportedTemplateRepresentativeDocument(selected);
  assert.deepEqual(
    representative.slides.map((slide) => slide.type),
    ["cover", "content", "data", "closing"],
  );
  assert.equal(representative.slides.length, 4);
  assert.equal(representative.canvas.width, first.metadata.pageSize.width);
  assert.equal(representative.canvas.height, first.metadata.pageSize.height);
  assert.equal(representative.theme.masters.length, 1);
  assert.ok(
    representative.theme.masters[0].elements.some(
      (element) => element.name === "Master accent" && element.locked,
    ),
    "safe native master shapes should survive representative application",
  );
  assert.equal(
    representative.slides[0].masterId,
    representative.theme.masters[0].id,
  );
});

test("preserves hidden-master inheritance, placeholder typography and safe decoration styling through export", async () => {
  const imported = await importPptxTemplate(
    await fixture({
      "ppt/slideLayouts/slideLayout1.xml": STYLED_LAYOUT,
      "ppt/slideLayouts/slideLayout2.xml": MASTER_BACKGROUND_LAYOUT,
      "ppt/slideLayouts/_rels/slideLayout2.xml.rels": LAYOUT_RELS,
      "ppt/slideMasters/slideMaster1.xml": INHERITANCE_MASTER,
    }),
  );
  const styled = imported.metadata.inferredLayouts.find(
    (layout) => layout.name === "Styled hidden-master layout",
  );
  const masterBackground = imported.metadata.inferredLayouts.find(
    (layout) => layout.name === "Master-background layout",
  );
  assert.ok(styled);
  assert.ok(masterBackground);
  assert.equal(styled.showMasterShapes, false);
  assert.equal(styled.background, "DDEEFF");
  assert.equal(styled.backgroundSource, "observed");
  assert.equal(masterBackground.showMasterShapes, false);
  assert.equal(masterBackground.background, "F4F1E8");
  assert.equal(masterBackground.backgroundSource, "inherited");

  const titleRegion = styled.regions.find((region) => region.role === "title");
  const bodyRegion = styled.regions.find((region) => region.role === "body");
  assert.deepEqual(titleRegion?.textStyle, {
    fontFamily: "Noto Sans CJK SC",
    fontSize: 32,
    color: "123456",
    bold: true,
    italic: true,
    align: "center",
    verticalAlign: "bottom",
  });
  assert.deepEqual(bodyRegion?.textStyle, {
    fontFamily: "Source Han Sans SC",
    fontSize: 21,
    color: "654321",
    bold: false,
    italic: false,
    align: "right",
    verticalAlign: "middle",
  });

  const decorationPrimitive = styled.previewPrimitives.find(
    (primitive) => primitive.name === "Rotated translucent decoration",
  );
  assert.equal(decorationPrimitive?.rotation, 90);
  assert.equal(decorationPrimitive?.fill, "5B5CF0");
  assert.equal(decorationPrimitive?.fillOpacity, 0.5);
  assert.equal(decorationPrimitive?.stroke, "23C9B8");
  assert.equal(decorationPrimitive?.strokeWidth, 3);
  assert.equal(decorationPrimitive?.strokeOpacity, 0.25);
  assert.equal(decorationPrimitive?.strokeDash, "dash");

  const unsupportedVertical = styled.previewPrimitives.find(
    (primitive) => primitive.name === "Unsupported vertical copy",
  );
  assert.equal(unsupportedVertical?.structuralOnly, true);
  assert.match(unsupportedVertical?.unsupportedReason || "", /vert270/);

  const saved = finalizeImportedTemplate(imported, {
    name: "Inheritance and typography fixture",
    layoutIds: [styled.id, masterBackground.id],
  });
  const document = createStudioDocument(
    {
      title: "Template fidelity",
      language: "en-US",
      slides: [
        {
          id: "styled-slide",
          type: "content",
          layoutId: styled.id,
          title: "Editable styled title",
          content: ["Editable styled body"],
        },
        {
          id: "master-background-slide",
          type: "content",
          layoutId: masterBackground.id,
          title: "Inherited background",
          content: ["Master shapes remain hidden"],
        },
      ],
    },
    saved,
  );
  const styledStudioLayout = document.theme.layouts.find(
    (layout) => layout.name === styled.name,
  );
  const masterBackgroundStudioLayout = document.theme.layouts.find(
    (layout) => layout.name === masterBackground.name,
  );
  assert.ok(styledStudioLayout);
  assert.ok(masterBackgroundStudioLayout);
  document.slides[0].layoutId = styledStudioLayout.id;
  document.slides[0].masterId = styledStudioLayout.masterId;
  document.slides[1].layoutId = masterBackgroundStudioLayout.id;
  document.slides[1].masterId = masterBackgroundStudioLayout.masterId;
  const styledScene = resolveStudioSlideScene(document, document.slides[0]);
  const inheritedScene = resolveStudioSlideScene(document, document.slides[1]);
  assert.deepEqual(styledScene.background, {
    type: "solid",
    color: "DDEEFF",
    opacity: 1,
  });
  assert.deepEqual(inheritedScene.background, {
    type: "solid",
    color: "F4F1E8",
    opacity: 1,
  });
  assert.ok(
    styledScene.elements.every(
      (entry) => entry.element.name !== "Master shape that must stay hidden",
    ),
  );
  assert.ok(
    inheritedScene.elements.every(
      (entry) => entry.element.name !== "Master shape that must stay hidden",
    ),
  );

  const editableTitle = styledScene.elements.find(
    (entry) => entry.source === "slide" && entry.element.role === "slide-title",
  )?.element;
  const editableBody = styledScene.elements.find(
    (entry) =>
      entry.source === "slide" &&
      entry.element.type === "text" &&
      entry.element.text === "Editable styled body",
  )?.element;
  assert.equal(editableTitle?.type, "text");
  assert.equal(editableBody?.type, "text");
  assert.deepEqual(
    editableTitle?.type === "text"
      ? {
          fontFamily: editableTitle.textStyle.fontFamily,
          fontSize: editableTitle.textStyle.fontSize,
          color: editableTitle.textStyle.color,
          bold: editableTitle.textStyle.bold,
          italic: editableTitle.textStyle.italic,
          align: editableTitle.textStyle.align,
          verticalAlign: editableTitle.textStyle.verticalAlign,
        }
      : undefined,
    titleRegion.textStyle,
  );
  assert.deepEqual(
    editableBody?.type === "text"
      ? {
          fontFamily: editableBody.textStyle.fontFamily,
          fontSize: editableBody.textStyle.fontSize,
          color: editableBody.textStyle.color,
          bold: editableBody.textStyle.bold,
          italic: editableBody.textStyle.italic,
          align: editableBody.textStyle.align,
          verticalAlign: editableBody.textStyle.verticalAlign,
        }
      : undefined,
    bodyRegion.textStyle,
  );

  const decoration = styledScene.elements.find(
    (entry) =>
      entry.source === "layout" &&
      entry.element.name === "Rotated translucent decoration",
  )?.element;
  assert.equal(decoration?.type, "shape");
  assert.equal(decoration?.rotation, 90);
  assert.deepEqual(
    decoration?.type === "shape" ? decoration.style.fill : undefined,
    { type: "solid", color: "5B5CF0", opacity: 0.5 },
  );
  assert.deepEqual(
    decoration?.type === "shape" ? decoration.style.stroke : undefined,
    { color: "23C9B8", width: 3, opacity: 0.25, dash: "dash" },
  );

  const blob = await exportStudioPptxBlob(document);
  const exported = await JSZip.loadAsync(await blob.arrayBuffer());
  const firstSlideXml = await exported.file("ppt/slides/slide1.xml")?.async("string");
  const secondSlideXml = await exported.file("ppt/slides/slide2.xml")?.async("string");
  assert.match(firstSlideXml || "", /rot="5400000"/);
  assert.match(firstSlideXml || "", /DDEEFF/);
  assert.doesNotMatch(firstSlideXml || "", /B00020/);
  assert.match(secondSlideXml || "", /F4F1E8/);
  assert.doesNotMatch(secondSlideXml || "", /B00020/);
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

test("retains a safe embedded master logo through extraction, template application and scene resolution", async () => {
  const imported = await importPptxTemplate(
    await fixture({
      "ppt/slideMasters/slideMaster1.xml": MASTER_WITH_LOGO,
      "ppt/slideMasters/_rels/slideMaster1.xml.rels": MASTER_LOGO_RELS,
      "ppt/media/logo.png": TINY_PNG,
    }),
  );
  const logo = imported.metadata.masters[0].previewPrimitives.find(
    (primitive) => primitive.name === "Authentic package logo",
  );
  assert.equal(logo?.kind, "media");
  assert.equal(logo?.imageMimeType, "image/png");
  assert.match(logo?.imageDataUrl || "", /^data:image\/png;base64,/);
  assert.equal(logo?.structuralOnly, false);

  const sourceLayout = imported.metadata.inferredLayouts.find(
    (layout) => layout.name === "Evidence split",
  );
  assert.ok(sourceLayout);
  const saved = finalizeImportedTemplate(imported, {
    name: "Logo-preserving template",
    layoutIds: [sourceLayout.id],
  });
  const document = createImportedTemplateRepresentativeDocument(saved);
  const scene = resolveStudioSlideScene(document, document.slides[0]);
  const inheritedLogo = scene.elements.find(
    (entry) =>
      entry.source === "master" &&
      entry.element.name === "Authentic package logo",
  );
  assert.equal(inheritedLogo?.element.type, "image");
  assert.match(
    inheritedLogo?.element.type === "image"
      ? inheritedLogo.element.source || ""
      : "",
    /^data:image\/png;base64,/,
  );
});

test("does not render an embedded image whose bytes do not match its declared format", async () => {
  const imported = await importPptxTemplate(
    await fixture({
      "ppt/slideMasters/slideMaster1.xml": MASTER_WITH_LOGO,
      "ppt/slideMasters/_rels/slideMaster1.xml.rels": MASTER_LOGO_RELS,
      "ppt/media/logo.png": Buffer.from("not-a-png", "utf8"),
    }),
  );
  const logo = imported.metadata.masters[0].previewPrimitives.find(
    (primitive) => primitive.name === "Authentic package logo",
  );
  assert.equal(logo?.kind, "media");
  assert.equal(logo?.imageDataUrl, undefined);
  assert.equal(logo?.structuralOnly, true);
  assert.match(logo?.unsupportedReason || "", /文件签名与声明格式不一致/);
});

test("theme-only PPTX remains usable through explicit inferred layouts and no invented master", async () => {
  const file = await fixtureWithoutMasterOrLayout();
  const first = await importPptxTemplate(file);
  const second = await importPptxTemplate(file);
  assert.equal(first.template.id, second.template.id, "the same package updates the same personal template");
  assert.equal(first.metadata.masters.length, 0);
  assert.deepEqual(
    first.metadata.inferredLayouts.map((layout) => layout.category),
    ["cover", "content", "data", "closing"],
  );
  assert.ok(
    first.metadata.inferredLayouts.every(
      (layout) =>
        layout.sourceEntry === "inferred:safe-fallback" &&
        layout.regions.every((region) => region.geometrySource === "inferred"),
    ),
  );
  assert.ok(
    first.warningDetails.some((warning) => warning.code === "LAYOUTS_NOT_COPIED"),
  );
  assert.ok(
    first.metadata.extractionEvidence.some(
      (item) => item.level === "inferred" && /四类安全版式/.test(item.summary),
    ),
  );
  const longName = "超长模板名称".repeat(30);
  const filteredLayoutIds = first.metadata.inferredLayouts
    .filter((layout) => layout.category === "cover" || layout.category === "data")
    .map((layout) => layout.id);
  const selected = finalizeImportedTemplate(first, {
    name: longName,
    layoutIds: filteredLayoutIds,
  });
  assert.equal(selected.name.length, 80);
  assert.equal(selected.studioDesignSystem.layouts.length, 2);
  const document = createImportedTemplateRepresentativeDocument(selected);
  assert.equal(document.slides.length, 4);
  assert.equal(document.theme.masters.length, 1, "Studio supplies an honest empty fallback master");
  assert.equal(document.theme.masters[0].elements.length, 0);
});

test("an observed layout without a master binds to an honest Studio fallback master", async () => {
  const imported = await importPptxTemplate(await fixtureWithLayoutButNoMaster());
  assert.equal(imported.metadata.masters.length, 0);
  const observed = imported.metadata.inferredLayouts.find(
    (layout) => layout.name === "Evidence split",
  );
  assert.ok(observed);
  assert.equal(observed.masterId, undefined);
  const selected = finalizeImportedTemplate(imported, {
    name: "Layout without master",
    layoutIds: [observed.id],
  });
  const document = createImportedTemplateRepresentativeDocument(selected);
  assert.equal(document.theme.masters.length, 1);
  assert.equal(document.theme.masters[0].elements.length, 0);
  assert.ok(
    document.slides.every((slide) => slide.masterId === document.theme.masters[0].id),
  );
});
