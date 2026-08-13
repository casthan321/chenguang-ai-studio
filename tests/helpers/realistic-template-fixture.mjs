import JSZip from "jszip";

const EMU = 914400;

function inches(value) {
  return Math.round(value * EMU);
}

function transform(x, y, width, height) {
  return `<a:xfrm><a:off x="${inches(x)}" y="${inches(y)}"/><a:ext cx="${inches(width)}" cy="${inches(height)}"/></a:xfrm>`;
}

function placeholderShape({
  id,
  name,
  type,
  index,
  frame,
  text,
}) {
  return `<p:sp>
    <p:nvSpPr>
      <p:cNvPr id="${id}" name="${name}"/>
      <p:cNvSpPr/>
      <p:nvPr><p:ph type="${type}" idx="${index}"/></p:nvPr>
    </p:nvSpPr>
    <p:spPr>${frame ? transform(...frame) : ""}</p:spPr>
    ${text ? `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody>` : ""}
  </p:sp>`;
}

function decorativeShape({ id, name, frame, color, text = "" }) {
  return `<p:sp>
    <p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
    <p:spPr>${transform(...frame)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr>
    ${text ? `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody>` : ""}
  </p:sp>`;
}

function slideXml(text) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
  <p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
    xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
    <p:cSld><p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${placeholderShape({ id: 2, name: "Source title", type: "title", index: 1, frame: [0.8, 0.6, 8.4, 0.8], text })}
    </p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
  </p:sld>`;
}

function relationships(items) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
  <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
    ${items
      .map(
        ({ id, type, target }) =>
          `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`,
      )
      .join("\n")}
  </Relationships>`;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout3.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout4.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout5.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  <Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  ${[1, 2, 3, 4]
    .map(
      (index) =>
        `<Override PartName="/ppt/slides/slide${index}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
    )
    .join("\n")}
</Types>`;

const PRESENTATION = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst>
    <p:sldMasterId id="2147483648" r:id="rId1"/>
    <p:sldMasterId id="2147483649" r:id="rId2"/>
  </p:sldMasterIdLst>
  <p:sldIdLst>
    <p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId4"/>
    <p:sldId id="258" r:id="rId5"/><p:sldId id="259" r:id="rId6"/>
  </p:sldIdLst>
  <p:sldSz cx="${inches(10)}" cy="${inches(7.5)}" type="screen4x3"/>
  <p:notesSz cx="${inches(7.5)}" cy="${inches(10)}"/>
</p:presentation>`;

function themeXml({ name, dark, light, accent1, accent2, heading, body }) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
  <a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${name}">
    <a:themeElements>
      <a:clrScheme name="${name} colors">
        <a:dk1><a:sysClr val="windowText" lastClr="${dark}"/></a:dk1>
        <a:lt1><a:sysClr val="window" lastClr="${light}"/></a:lt1>
        <a:dk2><a:srgbClr val="283447"/></a:dk2><a:lt2><a:srgbClr val="E6E9EE"/></a:lt2>
        <a:accent1><a:srgbClr val="${accent1}"/></a:accent1><a:accent2><a:srgbClr val="${accent2}"/></a:accent2>
        <a:accent3><a:srgbClr val="74A57F"/></a:accent3><a:accent4><a:srgbClr val="D59B42"/></a:accent4>
        <a:accent5><a:srgbClr val="7B61A8"/></a:accent5><a:accent6><a:srgbClr val="C96A3D"/></a:accent6>
        <a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink>
      </a:clrScheme>
      <a:fontScheme name="${name} fonts">
        <a:majorFont><a:latin typeface="${heading}"/><a:ea typeface="等线 Light"/><a:cs typeface="Arial"/></a:majorFont>
        <a:minorFont><a:latin typeface="${body}"/><a:ea typeface="等线"/><a:cs typeface="Arial"/></a:minorFont>
      </a:fontScheme>
      <a:fmtScheme name="${name} format"><a:fillStyleLst/><a:lnStyleLst/><a:effectStyleLst/><a:bgFillStyleLst/></a:fmtScheme>
    </a:themeElements>
  </a:theme>`;
}

function masterXml({ name, second = false }) {
  const shapes = second
    ? [
        decorativeShape({ id: 2, name: "Closing top bar", frame: [0, 0, 10, 0.22], color: "accent1" }),
        placeholderShape({ id: 3, name: "Closing title master", type: "title", index: 1, frame: [1.1, 2.05, 7.8, 1.2] }),
        placeholderShape({ id: 4, name: "Closing body master", type: "body", index: 2, frame: [1.6, 3.65, 6.8, 1.0] }),
      ]
    : [
        decorativeShape({ id: 2, name: "Corporate brand rail", frame: [0, 0, 0.28, 7.5], color: "accent1" }),
        placeholderShape({ id: 3, name: "Master title", type: "title", index: 1, frame: [0.8, 0.48, 8.4, 0.72] }),
        placeholderShape({ id: 4, name: "Master subtitle", type: "subTitle", index: 2, frame: [0.9, 4.5, 5.8, 0.8] }),
        placeholderShape({ id: 5, name: "Master body", type: "body", index: 3, frame: [0.85, 1.55, 4.05, 4.85] }),
        placeholderShape({ id: 6, name: "Master picture", type: "pic", index: 4, frame: [5.2, 1.55, 3.95, 4.85] }),
        placeholderShape({ id: 7, name: "Master chart", type: "chart", index: 5, frame: [3.5, 1.55, 5.65, 4.85] }),
        placeholderShape({ id: 8, name: "Master slide number", type: "sldNum", index: 6, frame: [8.7, 7.03, 0.5, 0.22] }),
      ];
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
  <p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
    xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
    <p:cSld name="${name}"><p:bg><p:bgPr><a:solidFill><a:schemeClr val="lt1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${shapes.join("\n")}
    </p:spTree></p:cSld>
    <p:clrMap accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" bg1="lt1" bg2="lt2" folHlink="folHlink" hlink="hlink" tx1="dk1" tx2="dk2"/>
    <p:sldLayoutIdLst/>
  </p:sldMaster>`;
}

function layoutXml({ type, name, shapes, accent = false }) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
  <p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
    xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="${type}" matchingName="${name}" preserve="1">
    <p:cSld name="${name}"><p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${shapes.join("\n")}
      ${accent ? decorativeShape({ id: 90, name: `${name} accent`, frame: [0.8, 1.28, 1.05, 0.08], color: "accent2" }) : ""}
    </p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
  </p:sldLayout>`;
}

/**
 * Produces an OOXML package shaped like PowerPoint desktop output rather than
 * round-tripping through this repository's exporter. Layout placeholders omit
 * xfrm and must inherit geometry from their master by idx/type.
 */
export async function createRealisticTemplateFixture() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", CONTENT_TYPES);
  zip.file("_rels/.rels", relationships([{ id: "rId1", type: "officeDocument", target: "ppt/presentation.xml" }]));
  zip.file("ppt/presentation.xml", PRESENTATION);
  zip.file(
    "ppt/_rels/presentation.xml.rels",
    relationships([
      { id: "rId1", type: "slideMaster", target: "slideMasters/slideMaster1.xml" },
      { id: "rId2", type: "slideMaster", target: "slideMasters/slideMaster2.xml" },
      ...[1, 2, 3, 4].map((index) => ({ id: `rId${index + 2}`, type: "slide", target: `slides/slide${index}.xml` })),
    ]),
  );
  zip.file("ppt/theme/theme1.xml", themeXml({ name: "Corporate Warm", dark: "1B2333", light: "F6F4EF", accent1: "C4475D", accent2: "2D7D74", heading: "Fixture Display A", body: "Fixture Body A" }));
  zip.file("ppt/theme/theme2.xml", themeXml({ name: "Closing Blue", dark: "112233", light: "EEF4FF", accent1: "315FDE", accent2: "1C9AB7", heading: "Fixture Display B", body: "Fixture Body B" }));
  zip.file("ppt/slideMasters/slideMaster1.xml", masterXml({ name: "Corporate master" }));
  zip.file("ppt/slideMasters/slideMaster2.xml", masterXml({ name: "Closing master", second: true }));
  zip.file(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    relationships([
      { id: "rId1", type: "theme", target: "../theme/theme1.xml" },
      { id: "rId2", type: "slideLayout", target: "../slideLayouts/slideLayout1.xml" },
      { id: "rId3", type: "slideLayout", target: "../slideLayouts/slideLayout2.xml" },
      { id: "rId4", type: "slideLayout", target: "../slideLayouts/slideLayout3.xml" },
      { id: "rId5", type: "slideLayout", target: "../slideLayouts/slideLayout5.xml" },
    ]),
  );
  zip.file(
    "ppt/slideMasters/_rels/slideMaster2.xml.rels",
    relationships([
      { id: "rId1", type: "theme", target: "../theme/theme2.xml" },
      { id: "rId2", type: "slideLayout", target: "../slideLayouts/slideLayout4.xml" },
    ]),
  );

  const layouts = [
    layoutXml({
      type: "title",
      name: "Board Cover",
      shapes: [
        placeholderShape({ id: 2, name: "Cover title", type: "title", index: 1 }),
        placeholderShape({ id: 3, name: "Cover subtitle", type: "subTitle", index: 2 }),
      ],
      accent: true,
    }),
    layoutXml({
      type: "obj",
      name: "Evidence Content",
      shapes: [
        placeholderShape({ id: 2, name: "Content title", type: "title", index: 1 }),
        placeholderShape({ id: 3, name: "Content body", type: "obj", index: 3 }),
        placeholderShape({ id: 4, name: "Content image", type: "pic", index: 4, frame: [5.35, 1.7, 3.7, 4.55] }),
      ],
    }),
    layoutXml({
      type: "chart",
      name: "Decision Data",
      shapes: [
        placeholderShape({ id: 2, name: "Data title", type: "title", index: 1 }),
        placeholderShape({ id: 3, name: "Data narrative", type: "body", index: 3 }),
        placeholderShape({ id: 4, name: "Native chart", type: "chart", index: 5 }),
      ],
      accent: true,
    }),
    layoutXml({
      type: "titleOnly",
      name: "Executive Closing",
      shapes: [
        placeholderShape({ id: 2, name: "Closing title", type: "title", index: 1 }),
        placeholderShape({ id: 3, name: "Closing action", type: "body", index: 2 }),
      ],
    }),
    layoutXml({
      type: "obj",
      name: "Unused Appendix",
      shapes: [
        placeholderShape({ id: 2, name: "Appendix title", type: "title", index: 1 }),
        placeholderShape({ id: 3, name: "Appendix body", type: "obj", index: 3 }),
      ],
    }),
  ];
  layouts.forEach((xml, index) => {
    const number = index + 1;
    zip.file(`ppt/slideLayouts/slideLayout${number}.xml`, xml);
    zip.file(
      `ppt/slideLayouts/_rels/slideLayout${number}.xml.rels`,
      relationships([{ id: "rId1", type: "slideMaster", target: `../slideMasters/slideMaster${number === 4 ? 2 : 1}.xml` }]),
    );
  });

  const sourceOnlyText = [
    "DO_NOT_BECOME_TEMPLATE — TOP SECRET SOURCE COVER",
    "SOURCE ONLY — Customer Alpha roadmap",
    "Revenue $9,999,999 — source content, not template content",
    "DO NOT COPY PERSONALLY IDENTIFIABLE SOURCE TEXT",
  ];
  sourceOnlyText.forEach((text, index) => {
    const number = index + 1;
    zip.file(`ppt/slides/slide${number}.xml`, slideXml(text));
    zip.file(
      `ppt/slides/_rels/slide${number}.xml.rels`,
      relationships([{ id: "rId1", type: "slideLayout", target: `../slideLayouts/slideLayout${number}.xml` }]),
    );
  });

  const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return {
    bytes,
    sourceOnlyText,
    file: new File([bytes], "external-powerpoint-template-fixture.pptx", {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    }),
  };
}

/**
 * Common hand-authored deck shape: every source slide points at one blank-ish
 * generic layout while the meaningful geometry lives on each slide. This is
 * intentionally independent of the repository exporter.
 */
export async function createSingleGenericLayoutFixture() {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
      <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
      <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
      <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
      ${[1, 2, 3, 4, 5]
        .map((index) => `<Override PartName="/ppt/slides/slide${index}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`)
        .join("\n")}
    </Types>`,
  );
  zip.file(
    "_rels/.rels",
    relationships([{ id: "rId1", type: "officeDocument", target: "ppt/presentation.xml" }]),
  );
  zip.file(
    "ppt/presentation.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
      <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
      <p:sldIdLst>${[1, 2, 3, 4, 5].map((index) => `<p:sldId id="${255 + index}" r:id="rId${index + 1}"/>`).join("")}</p:sldIdLst>
      <p:sldSz cx="${inches(13.333)}" cy="${inches(7.5)}" type="screen16x9"/>
      <p:notesSz cx="${inches(7.5)}" cy="${inches(10)}"/>
    </p:presentation>`,
  );
  zip.file(
    "ppt/_rels/presentation.xml.rels",
    relationships([
      { id: "rId1", type: "slideMaster", target: "slideMasters/slideMaster1.xml" },
      ...[1, 2, 3, 4, 5].map((index) => ({ id: `rId${index + 1}`, type: "slide", target: `slides/slide${index}.xml` })),
    ]),
  );
  zip.file(
    "ppt/theme/theme1.xml",
    themeXml({ name: "Generic Fixture", dark: "171A26", light: "FFFFFF", accent1: "6549D5", accent2: "17A39A", heading: "Generic Heading", body: "Generic Body" }),
  );
  zip.file(
    "ppt/slideMasters/slideMaster1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
      <p:cSld name="Generic master"><p:bg><p:bgPr><a:solidFill><a:schemeClr val="lt1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>
        <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
        ${decorativeShape({ id: 2, name: "Generic footer line", frame: [0.7, 7.08, 11.9, 0.04], color: "accent1" })}
      </p:spTree></p:cSld><p:clrMap accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" bg1="lt1" bg2="lt2" folHlink="folHlink" hlink="hlink" tx1="dk1" tx2="dk2"/><p:sldLayoutIdLst/>
    </p:sldMaster>`,
  );
  zip.file(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    relationships([
      { id: "rId1", type: "theme", target: "../theme/theme1.xml" },
      { id: "rId2", type: "slideLayout", target: "../slideLayouts/slideLayout1.xml" },
    ]),
  );
  zip.file(
    "ppt/slideLayouts/slideLayout1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" matchingName="Generic Canvas" preserve="1">
      <p:cSld name="Generic Canvas"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
    </p:sldLayout>`,
  );
  zip.file(
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    relationships([{ id: "rId1", type: "slideMaster", target: "../slideMasters/slideMaster1.xml" }]),
  );

  const slideOnlySentinels = [
    "DO_NOT_BECOME_TEMPLATE_GENERIC_COVER",
    "DO_NOT_BECOME_TEMPLATE_GENERIC_CONTENT_A",
    "DO_NOT_BECOME_TEMPLATE_GENERIC_CONTENT_B",
    "DO_NOT_BECOME_TEMPLATE_GENERIC_DATA",
    "DO_NOT_BECOME_TEMPLATE_GENERIC_CLOSE",
  ];
  const textShape = (id, name, frame, text) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${transform(...frame)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="2400"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const manualSlide = (shapes) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes.join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  const slides = [
    manualSlide([textShape(2, "Hero title", [1.15, 2.1, 10.8, 1.25], slideOnlySentinels[0]), textShape(3, "Hero subtitle", [1.2, 3.65, 7.2, 0.7], "Private cover subtitle")]),
    manualSlide([textShape(2, "Content title A", [0.8, 0.5, 11.7, 0.7], slideOnlySentinels[1]), textShape(3, "Content body A", [0.85, 1.55, 5.6, 4.9], "Private content A")]),
    manualSlide([textShape(2, "Content title B", [0.8, 0.5, 11.7, 0.7], slideOnlySentinels[2]), textShape(3, "Content body B", [0.85, 1.55, 5.6, 4.9], "Private content B")]),
    manualSlide([textShape(2, "Data title", [0.8, 0.5, 11.7, 0.7], slideOnlySentinels[3]), decorativeShape({ id: 3, name: "Metric panel", frame: [4.25, 1.55, 8.1, 4.9], color: "accent2" })]),
    manualSlide([textShape(2, "Closing title", [1.2, 2.2, 10.8, 1.0], slideOnlySentinels[4]), textShape(3, "Closing action", [2.0, 3.7, 9.3, 0.8], "Private call to action")]),
  ];
  slides.forEach((xml, index) => {
    const number = index + 1;
    zip.file(`ppt/slides/slide${number}.xml`, xml);
    zip.file(
      `ppt/slides/_rels/slide${number}.xml.rels`,
      relationships([{ id: "rId1", type: "slideLayout", target: "../slideLayouts/slideLayout1.xml" }]),
    );
  });
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return {
    bytes,
    slideOnlySentinels,
    file: new File([bytes], "single-generic-layout-hand-authored.pptx", {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    }),
  };
}
