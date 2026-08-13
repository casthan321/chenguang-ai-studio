import assert from "node:assert/strict";
import test from "node:test";

import JSZip from "jszip";

import {
  applyStudioOperations,
  createStudioDocument,
} from "../lib/studio-core";
import {
  buildStudioPresentation,
  exportStudioPptxBlob,
} from "../lib/studio-presentation";
import { BUILT_IN_TEMPLATES } from "../lib/templates";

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

function studioFixture() {
  const template = BUILT_IN_TEMPLATES[0];
  assert.ok(
    template,
    "A built-in template is required for the Studio PPTX fixture.",
  );
  const document = createStudioDocument(
    {
      title: "Studio editable export",
      subtitle: "Native objects",
      author: "呈光 AI",
      company: "Chenguang",
      subject: "Studio PPTX smoke test",
      language: "zh-CN",
      slides: [
        {
          id: "slide-one",
          type: "content",
          title: "Studio export",
          content: ["Editable objects"],
          notes: "Studio export note: keep evidence and delivery guidance.",
        },
      ],
    },
    template,
  );

  const slide = document.slides[0];
  assert.ok(slide, "createStudioDocument should produce one slide.");
  const elements = [
    {
      ...base(
        "background-shape",
        "shape",
        { x: 0, y: 0, width: 13.333, height: 7.5 },
        0,
      ),
      role: "background",
      shape: "rectangle",
      style: { fill: { type: "solid", color: "F7F8FC", opacity: 1 } },
    },
    {
      ...base(
        "title-text",
        "text",
        { x: 0.7, y: 0.4, width: 6.3, height: 0.6 },
        1,
      ),
      role: "slide-title",
      text: "All Studio objects stay editable",
      textStyle: { ...textStyle(28), bold: true },
    },
    {
      ...base(
        "native-shape",
        "shape",
        { x: 0.7, y: 1.25, width: 2.3, height: 0.7 },
        2,
      ),
      shape: "rounded-rectangle",
      text: "Native shape",
      textStyle: {
        ...textStyle(16, "FFFFFF"),
        bold: true,
        align: "center",
        verticalAlign: "middle",
      },
      style: {
        fill: { type: "solid", color: "655CEB", opacity: 1 },
        cornerRadius: 0.12,
      },
    },
    {
      ...base(
        "metric-object",
        "metric",
        { x: 0.7, y: 2.15, width: 2.3, height: 1.15 },
        3,
      ),
      value: "+38%",
      label: "Conversion lift",
      change: "vs. baseline",
      trend: "up",
      valueStyle: { ...textStyle(25), bold: true },
      labelStyle: textStyle(12, "667085"),
    },
    {
      ...base(
        "quote-object",
        "quote",
        { x: 0.7, y: 3.55, width: 4.1, height: 1.35 },
        4,
      ),
      quote: "Design turns evidence into decisions.",
      attribution: "Chenguang Studio",
      quoteStyle: { ...textStyle(18), italic: true },
      attributionStyle: {
        ...textStyle(10, "667085"),
        align: "right",
        verticalAlign: "bottom",
      },
    },
    {
      ...base(
        "native-chart",
        "chart",
        { x: 5.1, y: 1.25, width: 3.6, height: 2.25 },
        5,
      ),
      altText: "Quarterly growth chart",
      chartType: "column",
      categories: ["Q1", "Q2", "Q3", "Q4"],
      series: [{ name: "Growth", values: [12, 18, 27, 38], color: "655CEB" }],
      showLegend: false,
      showLabels: true,
      valueSuffix: "%",
    },
    {
      ...base(
        "native-table",
        "table",
        { x: 5.1, y: 3.75, width: 3.6, height: 1.5 },
        6,
      ),
      columns: [
        { key: "stage", label: "Stage", width: 1 },
        { key: "owner", label: "Owner", width: 1 },
      ],
      rows: [
        { stage: { value: "Discover" }, owner: { value: "Team A" } },
        { stage: { value: "Deliver" }, owner: { value: "Team B" } },
      ],
      headerVisible: true,
      striped: true,
    },
    {
      ...base(
        "native-timeline",
        "timeline",
        { x: 0.7, y: 5.35, width: 8, height: 1.35 },
        7,
      ),
      direction: "horizontal",
      items: [
        {
          id: "timeline-one",
          label: "Research",
          date: "Week 1",
          description: "Evidence",
          status: "past",
        },
        {
          id: "timeline-two",
          label: "Decide",
          date: "Week 2",
          description: "Alignment",
          status: "current",
        },
        {
          id: "timeline-three",
          label: "Launch",
          date: "Week 3",
          description: "Delivery",
          status: "future",
        },
      ],
    },
    {
      ...base(
        "native-icon",
        "icon",
        { x: 9.1, y: 0.45, width: 0.55, height: 0.55 },
        8,
      ),
      icon: "✦",
      color: "19B8AA",
    },
    {
      ...base(
        "inline-image",
        "image",
        { x: 9.1, y: 1.25, width: 1.35, height: 1.35 },
        9,
      ),
      source: PNG_1X1,
      fit: "fill",
      crop: { left: 0.1, top: 0.05, right: 0.2, bottom: 0.15 },
      focalPoint: { x: 0.8, y: 0.35 },
      altText: "Embedded one-pixel fixture",
    },
    {
      ...base(
        "unsafe-external-image",
        "image",
        { x: 10.75, y: 1.25, width: 1.75, height: 1.35 },
        10,
      ),
      source: "https://example.com/untrusted.png",
      fit: "cover",
      altText: "External image held as a safe placeholder",
    },
    {
      ...base(
        "hidden-element",
        "text",
        { x: 9.1, y: 3, width: 2, height: 0.5 },
        11,
      ),
      visible: false,
      text: "SHOULD_NOT_EXPORT",
      textStyle: textStyle(18),
    },
  ];

  slide.name = "All objects";
  slide.notes = "Studio export note: keep evidence and delivery guidance.";
  slide.sections = [
    {
      id: "section-main",
      name: "Main",
      role: "content",
      locked: false,
      visible: true,
      blocks: [
        {
          id: "block-main",
          name: "Objects",
          kind: "content",
          frame: { x: 0, y: 0, width: 13.333, height: 7.5 },
          layout: "absolute",
          locked: false,
          visible: true,
          elements,
        },
        {
          id: "block-hidden",
          name: "Hidden block",
          kind: "content",
          frame: { x: 0, y: 0, width: 1, height: 1 },
          layout: "absolute",
          locked: false,
          visible: false,
          elements: [
            {
              ...base(
                "hidden-block-text",
                "text",
                { x: 0, y: 0, width: 1, height: 1 },
                0,
              ),
              text: "HIDDEN_BLOCK_SHOULD_NOT_EXPORT",
              textStyle: textStyle(10),
            },
          ],
        },
      ],
    },
  ];
  slide.elements = elements;

  const master =
    document.theme.masters.find(
      (candidate) => candidate.id === slide.masterId,
    ) ?? document.theme.masters[0];
  if (master) {
    slide.masterId = master.id;
    master.elements.push({
      ...base(
        "master-object",
        "text",
        { x: 11.8, y: 7.05, width: 0.8, height: 0.2 },
        -1,
      ),
      role: "decorative",
      text: "MASTER",
      textStyle: textStyle(7, "98A2B3"),
    });
  }
  return document;
}

test("Studio PPTX builds through the public editable-export API", () => {
  const pptx = buildStudioPresentation(studioFixture());
  assert.equal(typeof pptx.write, "function");
  assert.equal(typeof pptx.writeFile, "function");
});

test("Studio PPTX preserves native objects, notes, layering and safe inline media", async () => {
  const blob = await exportStudioPptxBlob(studioFixture());
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.ok(
    bytes.byteLength > 20_000,
    `Unexpectedly small PPTX package: ${bytes.byteLength} bytes.`,
  );

  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const names = Object.keys(zip.files);
  const slidePath = names.find((name) =>
    /^ppt\/slides\/slide1\.xml$/.test(name),
  );
  const notePath = names.find((name) =>
    /^ppt\/notesSlides\/notesSlide1\.xml$/.test(name),
  );
  const chartPaths = names.filter((name) =>
    /^ppt\/charts\/chart\d+\.xml$/.test(name),
  );
  const workbookPaths = names.filter((name) =>
    /^ppt\/embeddings\/[^/]+\.xlsx$/.test(name),
  );
  const mediaPaths = names.filter(
    (name) => /^ppt\/media\//.test(name) && !zip.files[name]?.dir,
  );
  assert.ok(slidePath, "The package should contain slide1.xml.");
  assert.ok(notePath, "The package should contain speaker notes.");
  assert.equal(
    chartPaths.length,
    1,
    "The Studio chart should be a native chart object.",
  );
  assert.equal(
    workbookPaths.length,
    1,
    "The native chart should retain an editable workbook.",
  );
  assert.equal(
    mediaPaths.length,
    1,
    "Only the validated inline data image should be embedded.",
  );

  const presentationXml = await requiredText(zip, "ppt/presentation.xml");
  const slideXml = await requiredText(zip, slidePath);
  const noteXml = await requiredText(zip, notePath);
  const chartXml = await requiredText(zip, chartPaths[0]);
  const size = presentationXml.match(
    /<p:sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/,
  );
  assert.ok(size, "presentation.xml should declare a page size.");
  assert.ok(
    Math.abs(Number(size[1]) / Number(size[2]) - 16 / 9) < 0.001,
    "Studio output should be 16:9.",
  );

  assert.match(
    slideXml,
    /<p:sp>/,
    "Native text and shape nodes should be present.",
  );
  assert.match(
    chartXml,
    /formatCode="#,##0&quot;%&quot;"/,
    "A percent suffix should stay literal so 31 exports as 31%, not 3100%.",
  );
  assert.match(
    slideXml,
    /<a:tbl>/,
    "The Studio table should remain a native PowerPoint table.",
  );
  assert.match(
    slideXml,
    /<p:pic>/,
    "The validated data image should be an embedded picture.",
  );
  assert.match(
    slideXml,
    /<a:srcRect l="10000" r="20000" t="5000" b="15000"\/>/,
    "Studio crop percentages should become editable native PowerPoint image cropping.",
  );
  assert.match(
    slideXml,
    /native-chart/,
    "The native chart should retain its stable Studio object id.",
  );
  assert.match(
    slideXml,
    /native-table/,
    "The native table should retain its stable Studio object id.",
  );
  assert.match(
    slideXml,
    /master-object/,
    "The selected master should render before slide content.",
  );
  assert.match(
    slideXml,
    /Design turns evidence into decisions/,
    "Quote content should remain editable text.",
  );
  assert.match(
    slideXml,
    /Conversion lift/,
    "Metric content should remain editable text.",
  );
  assert.match(
    slideXml,
    /Week 2/,
    "Timeline content should remain editable text and shapes.",
  );
  assert.doesNotMatch(
    slideXml,
    /SHOULD_NOT_EXPORT/,
    "Invisible elements should not be exported.",
  );
  assert.doesNotMatch(
    slideXml,
    /HIDDEN_BLOCK_SHOULD_NOT_EXPORT/,
    "Invisible blocks should not be exported.",
  );
  assert.ok(
    slideXml.indexOf("background-shape") < slideXml.indexOf("title-text"),
    "Studio z-index order should determine native PowerPoint object order.",
  );
  assert.match(
    noteXml,
    /Studio export note/,
    "Speaker notes should survive export.",
  );

  const relationFiles = names.filter((name) => name.endsWith(".rels"));
  const relationXml = await Promise.all(
    relationFiles.map((name) => requiredText(zip, name)),
  );
  assert.ok(
    relationXml.every((xml) => !/TargetMode="External"/i.test(xml)),
    "Untrusted URLs must not create external PowerPoint relationships.",
  );
  const forbidden = names.filter((name) =>
    /(?:^|\/)(?:vbaProject\.bin|activeX|oleObjects?|customXml)(?:\/|$)/i.test(
      name,
    ),
  );
  assert.deepEqual(
    forbidden,
    [],
    "Studio export should not contain macros, ActiveX, OLE or custom XML payloads.",
  );
});

test("Studio PPTX can omit speaker notes when export settings disable them", async () => {
  const blob = await exportStudioPptxBlob(studioFixture(), {
    includeSpeakerNotes: false,
  });
  const zip = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  const names = Object.keys(zip.files);
  const notePaths = names.filter((name) =>
    /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(name),
  );
  const notesXml = await Promise.all(
    notePaths.map((path) => requiredText(zip, path)),
  );
  assert.ok(
    notesXml.every((xml) => !xml.includes("Studio export note")),
    "Disabled notes must not write the Studio speaker-note content.",
  );
});

test("narrow vertical timelines export dates and labels as separate readable objects", async () => {
  const document = studioFixture();
  const timeline = document.slides[0].elements.find(
    (element) => element.id === "native-timeline",
  );
  assert.ok(timeline);
  timeline.direction = "vertical";
  timeline.frame = { x: 9.1, y: 3.1, width: 3.35, height: 3.4 };
  timeline.items = [
    {
      id: "timeline-one",
      label: "批准试点并确认落地路线",
      date: "01",
      status: "current",
    },
    {
      id: "timeline-two",
      label: "完成最小可用版本并快速验证",
      date: "02",
      status: "future",
    },
    {
      id: "timeline-three",
      label: "围绕高价值场景集中投入",
      date: "03",
      status: "future",
    },
  ];
  const blockTimeline = document.slides[0].sections[0].blocks[0].elements.find(
    (element) => element.id === "native-timeline",
  );
  Object.assign(blockTimeline, timeline);

  const blob = await exportStudioPptxBlob(document);
  const zip = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()), {
    checkCRC32: true,
  });
  const slideXml = await zip.file("ppt/slides/slide1.xml").async("string");
  assert.match(slideXml, /native-timeline-timeline-one-date/u);
  assert.match(slideXml, /native-timeline-timeline-one-detail/u);
  assert.match(slideXml, /<a:t>01<\/a:t>/u);
  assert.match(slideXml, /<a:t>批准试点并确认落地路线<\/a:t>/u);
  assert.doesNotMatch(
    slideXml,
    /<a:t>01\s*[·•]\s*批准试点并确认落地路线<\/a:t>/u,
  );
});

test("plain text edits cannot leak stale rich runs into PPTX export", async () => {
  const document = studioFixture();
  const title = document.slides[0].elements.find(
    (element) => element.id === "title-text",
  );
  assert.ok(title);
  title.runs = [
    { text: "STALE_RICH_EXPORT", style: { bold: true, color: "FF0000" } },
  ];
  const edited = applyStudioOperations(document, [
    {
      id: "edit-title-as-plain-text",
      type: "update",
      target: { kind: "element", id: title.id },
      path: ["text"],
      value: "Fresh canvas and export text",
    },
  ]).document;
  const editedTitle = edited.slides[0].elements.find(
    (element) => element.id === title.id,
  );
  assert.equal(editedTitle.runs, undefined);

  const blob = await exportStudioPptxBlob(edited);
  const zip = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  const slideXml = await requiredText(zip, "ppt/slides/slide1.xml");
  assert.match(slideXml, /Fresh canvas and export text/);
  assert.doesNotMatch(slideXml, /STALE_RICH_EXPORT/);
});

test("Studio PPTX preserves document page size and safe external/internal hyperlinks", async () => {
  let document = studioFixture();
  document = applyStudioOperations(document, [
    {
      id: "duplicate-for-internal-link",
      type: "duplicate",
      target: { kind: "slide", id: document.slides[0].id },
      newId: "slide-two-link-target",
    },
  ]).document;
  document.canvas = { width: 10, height: 7.5, unit: "inches" };
  const sourceSlide = document.slides[0];
  const title = sourceSlide.elements.find((element) => element.id === "title-text");
  const shape = sourceSlide.elements.find((element) => element.id === "native-shape");
  document = applyStudioOperations(document, [
    {
      id: "link-title-to-slide",
      type: "update",
      target: { kind: "element", id: title.id },
      path: ["hyperlink"],
      value: { slideId: "slide-two-link-target", tooltip: "Next slide" },
    },
    {
      id: "link-shape-to-web",
      type: "update",
      target: { kind: "element", id: shape.id },
      path: ["hyperlink"],
      value: {
        url: "https://example.com/presentation",
        tooltip: "Open evidence",
      },
    },
  ]).document;

  const blob = await exportStudioPptxBlob(document);
  const zip = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  const presentationXml = await requiredText(zip, "ppt/presentation.xml");
  const slideRels = await requiredText(zip, "ppt/slides/_rels/slide1.xml.rels");
  const size = presentationXml.match(
    /<p:sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/,
  );
  assert.ok(size);
  assert.ok(
    Math.abs(Number(size[1]) / Number(size[2]) - 4 / 3) < 0.001,
    "The exported page should keep the document's 4:3 canvas.",
  );
  assert.match(slideRels, /https:\/\/example\.com\/presentation/);
  assert.match(slideRels, /Target="slide2\.xml"/);
});

test("native chart series preserve Studio opacity in PowerPoint units", async () => {
  const document = studioFixture();
  const chartSlide = document.slides.find((slide) =>
    slide.elements.some((element) => element.type === "chart"),
  );
  assert.ok(chartSlide, "fixture should include a native chart");
  const chart = chartSlide.elements.find((element) => element.type === "chart");
  assert.ok(chart);
  chart.opacity = 1;

  const blob = await exportStudioPptxBlob(document);
  const zip = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  const chartEntry = Object.keys(zip.files).find((name) =>
    /^ppt\/charts\/chart\d+\.xml$/u.test(name),
  );
  assert.ok(chartEntry, "export should include native chart XML");
  const chartXml = await requiredText(zip, chartEntry);
  assert.match(
    chartXml,
    /<a:alpha val="100000"\/>/u,
    "100% Studio opacity must not be exported as an almost invisible 1% chart series",
  );
});

async function requiredText(zip, path) {
  const file = zip.file(path);
  assert.ok(file, `Missing OOXML part: ${path}`);
  return file.async("string");
}
