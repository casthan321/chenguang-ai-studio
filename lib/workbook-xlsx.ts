import JSZip from "jszip";

import { auditWorkbook, columnIndex, columnName, splitCellAddress } from "@/lib/workbook-core";
import {
  workbookDocumentSchema,
  type WorkbookCell,
  type WorkbookCellStyle,
  type WorkbookChart,
  type WorkbookDocument,
  type WorkbookSheet,
  type WorkbookTable,
} from "@/lib/workbook-types";

const CONTENT_TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const RELATIONSHIPS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE_DOCUMENT_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const SPREADSHEET_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const DRAWING_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
const CHART_NS = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const XDR_NS = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";

export interface WorkbookXlsxOptions {
  strictQa?: boolean;
}

export class WorkbookXlsxError extends Error {
  constructor(
    readonly code: "QA_FAILED" | "INVALID_DOCUMENT",
    message: string,
  ) {
    super(message);
    this.name = "WorkbookXlsxError";
  }
}

function xml(value: unknown): string {
  return String(value ?? "")
    .split("")
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code === 9 || code === 10 || code === 13 || code >= 32;
    })
    .join("")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function rgb(color: string | undefined, fallback = "000000"): string {
  return `FF${(color ?? `#${fallback}`).slice(1).toUpperCase()}`;
}

function isoToExcelSerial(value: string): number {
  const timestamp = Date.parse(`${value.slice(0, 10)}T00:00:00.000Z`);
  if (!Number.isFinite(timestamp)) throw new WorkbookXlsxError("INVALID_DOCUMENT", `Invalid ISO date: ${value}`);
  return timestamp / 86_400_000 + 25_569;
}

function formulaCachedXml(cell: WorkbookCell): { typeAttribute: string; valueXml: string } {
  const value = cell.cachedValue;
  if (value === undefined || value === null) return { typeAttribute: "", valueXml: "<v/>" };
  if (cell.type === "date" && typeof value === "string") return { typeAttribute: "", valueXml: `<v>${isoToExcelSerial(value)}</v>` };
  if (typeof value === "number") return { typeAttribute: "", valueXml: `<v>${value}</v>` };
  if (typeof value === "boolean") return { typeAttribute: ' t="b"', valueXml: `<v>${value ? 1 : 0}</v>` };
  return { typeAttribute: ' t="str"', valueXml: `<v>${xml(value)}</v>` };
}

interface StyleParts {
  fontId: number;
  fillId: number;
  borderId: number;
  numFmtId: number;
  horizontalAlign?: string;
  verticalAlign?: string;
  wrapText?: boolean;
  locked?: boolean;
}

class StyleRegistry {
  private readonly fonts: string[] = [
    '<font><sz val="11"/><color theme="1"/><name val="Aptos"/><family val="2"/><scheme val="minor"/></font>',
  ];
  private readonly fills: string[] = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
  ];
  private readonly borders: string[] = [
    "<border><left/><right/><top/><bottom/><diagonal/></border>",
  ];
  private readonly customNumberFormats = new Map<string, number>();
  private readonly cellFormats: StyleParts[] = [
    { fontId: 0, fillId: 0, borderId: 0, numFmtId: 0 },
  ];
  private readonly styleMap = new Map<string, number>([["{}", 0]]);

  styleFor(cell: WorkbookCell): number {
    const style = { ...(cell.style ?? {}) };
    if (cell.type === "date" && !style.numberFormat) style.numberFormat = "yyyy-mm-dd";
    const key = JSON.stringify(style, Object.keys(style).sort());
    const existing = this.styleMap.get(key);
    if (existing !== undefined) return existing;
    const parts: StyleParts = {
      fontId: this.font(style),
      fillId: this.fill(style),
      borderId: this.border(style),
      numFmtId: this.numberFormat(style.numberFormat),
      horizontalAlign: style.horizontalAlign,
      verticalAlign: style.verticalAlign,
      wrapText: style.wrapText,
      locked: style.locked,
    };
    const index = this.cellFormats.length;
    this.cellFormats.push(parts);
    this.styleMap.set(key, index);
    return index;
  }

  private font(style: WorkbookCellStyle): number {
    if (!style.fontFamily && !style.fontSize && !style.bold && !style.italic && !style.fontColor) return 0;
    const markup = [
      "<font>",
      style.bold ? "<b/>" : "",
      style.italic ? "<i/>" : "",
      `<sz val="${style.fontSize ?? 11}"/>`,
      `<color rgb="${rgb(style.fontColor)}"/>`,
      `<name val="${xml(style.fontFamily ?? "Aptos")}"/>`,
      '<family val="2"/>',
      "</font>",
    ].join("");
    const existing = this.fonts.indexOf(markup);
    if (existing >= 0) return existing;
    this.fonts.push(markup);
    return this.fonts.length - 1;
  }

  private fill(style: WorkbookCellStyle): number {
    if (!style.fillColor) return 0;
    const markup = `<fill><patternFill patternType="solid"><fgColor rgb="${rgb(style.fillColor)}"/><bgColor indexed="64"/></patternFill></fill>`;
    const existing = this.fills.indexOf(markup);
    if (existing >= 0) return existing;
    this.fills.push(markup);
    return this.fills.length - 1;
  }

  private border(style: WorkbookCellStyle): number {
    if (!style.borderBottom || style.borderBottom === "none") return 0;
    const markup = `<border><left/><right/><top/><bottom style="${style.borderBottom}"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>`;
    const existing = this.borders.indexOf(markup);
    if (existing >= 0) return existing;
    this.borders.push(markup);
    return this.borders.length - 1;
  }

  private numberFormat(format: string | undefined): number {
    if (!format) return 0;
    const builtIn = new Map<string, number>([
      ["0", 1],
      ["0.00", 2],
      ["0%", 9],
      ["0.00%", 10],
      ["yyyy-mm-dd", 14],
    ]);
    const known = builtIn.get(format);
    if (known !== undefined) return known;
    const existing = this.customNumberFormats.get(format);
    if (existing !== undefined) return existing;
    const id = 164 + this.customNumberFormats.size;
    this.customNumberFormats.set(format, id);
    return id;
  }

  toXml(): string {
    const numberFormats = [...this.customNumberFormats.entries()]
      .map(([formatCode, numFmtId]) => `<numFmt numFmtId="${numFmtId}" formatCode="${xml(formatCode)}"/>`)
      .join("");
    const xfs = this.cellFormats.map((format) => {
      const alignment = format.horizontalAlign || format.verticalAlign || format.wrapText
        ? `<alignment${format.horizontalAlign ? ` horizontal="${format.horizontalAlign}"` : ""}${format.verticalAlign ? ` vertical="${format.verticalAlign}"` : ""}${format.wrapText ? ' wrapText="1"' : ""}/>`
        : "";
      const protection = format.locked === undefined ? "" : `<protection locked="${format.locked ? 1 : 0}"/>`;
      return `<xf numFmtId="${format.numFmtId}" fontId="${format.fontId}" fillId="${format.fillId}" borderId="${format.borderId}" xfId="0"${format.numFmtId ? ' applyNumberFormat="1"' : ""}${format.fontId ? ' applyFont="1"' : ""}${format.fillId ? ' applyFill="1"' : ""}${format.borderId ? ' applyBorder="1"' : ""}${alignment ? ' applyAlignment="1"' : ""}${protection ? ' applyProtection="1"' : ""}>${alignment}${protection}</xf>`;
    }).join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="${SPREADSHEET_NS}">
  ${numberFormats ? `<numFmts count="${this.customNumberFormats.size}">${numberFormats}</numFmts>` : ""}
  <fonts count="${this.fonts.length}">${this.fonts.join("")}</fonts>
  <fills count="${this.fills.length}">${this.fills.join("")}</fills>
  <borders count="${this.borders.length}">${this.borders.join("")}</borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="${this.cellFormats.length}">${xfs}</cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  <dxfs count="0"/>
  <tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>
</styleSheet>`;
  }
}

function cellXml(cell: WorkbookCell, styles: StyleRegistry): string {
  const styleId = styles.styleFor(cell);
  const styleAttribute = styleId === 0 ? "" : ` s="${styleId}"`;
  if (cell.formula) {
    const cached = formulaCachedXml(cell);
    return `<c r="${cell.address}"${styleAttribute}${cached.typeAttribute}><f>${xml(cell.formula.slice(1))}</f>${cached.valueXml}</c>`;
  }
  const value = cell.value;
  if (cell.type === "blank" || value === null || value === undefined) return `<c r="${cell.address}"${styleAttribute}/>`;
  if (cell.type === "number") return `<c r="${cell.address}"${styleAttribute}><v>${value}</v></c>`;
  if (cell.type === "boolean") return `<c r="${cell.address}"${styleAttribute} t="b"><v>${value ? 1 : 0}</v></c>`;
  if (cell.type === "date") return `<c r="${cell.address}"${styleAttribute}><v>${isoToExcelSerial(String(value))}</v></c>`;
  const text = String(value);
  const preserve = /^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : "";
  return `<c r="${cell.address}"${styleAttribute} t="inlineStr"><is><t${preserve}>${xml(text)}</t></is></c>`;
}

function sheetDimension(sheet: WorkbookSheet): string {
  if (sheet.cells.length === 0) return "A1";
  let maxColumn = 1;
  let maxRow = 1;
  for (const cell of sheet.cells) {
    const { column, row } = splitCellAddress(cell.address);
    maxColumn = Math.max(maxColumn, columnIndex(column));
    maxRow = Math.max(maxRow, row);
  }
  return `A1:${columnName(maxColumn)}${maxRow}`;
}

function paneXml(sheet: WorkbookSheet): string {
  const { rows, columns } = sheet.freeze;
  if (rows === 0 && columns === 0) return "";
  const topLeftCell = `${columnName(columns + 1)}${rows + 1}`;
  const activePane = rows > 0 && columns > 0 ? "bottomRight" : rows > 0 ? "bottomLeft" : "topRight";
  return `<pane${columns ? ` xSplit="${columns}"` : ""}${rows ? ` ySplit="${rows}"` : ""} topLeftCell="${topLeftCell}" activePane="${activePane}" state="frozen"/><selection pane="${activePane}" activeCell="${topLeftCell}" sqref="${topLeftCell}"/>`;
}

interface SheetRelationship {
  id: string;
  type: string;
  target: string;
}

interface TablePartRecord {
  table: WorkbookTable;
  sheet: WorkbookSheet;
  partNumber: number;
  relationshipId: string;
}

interface DrawingPartRecord {
  sheet: WorkbookSheet;
  partNumber: number;
  relationshipId: string;
  charts: Array<{ chart: WorkbookChart; chartPartNumber: number; relationshipId: string }>;
}

function columnsXml(sheet: WorkbookSheet): string {
  const entries = Object.entries(sheet.columnWidths).sort(([a], [b]) => columnIndex(a) - columnIndex(b));
  if (entries.length === 0) return "";
  return `<cols>${entries.map(([column, width]) => {
    const index = columnIndex(column);
    return `<col min="${index}" max="${index}" width="${width}" customWidth="1"/>`;
  }).join("")}</cols>`;
}

function worksheetXml(
  sheet: WorkbookSheet,
  styles: StyleRegistry,
  tableParts: TablePartRecord[],
  drawingPart: DrawingPartRecord | undefined,
): string {
  const rows = new Map<number, WorkbookCell[]>();
  for (const cell of sheet.cells) {
    const { row } = splitCellAddress(cell.address);
    const rowCells = rows.get(row) ?? [];
    rowCells.push(cell);
    rows.set(row, rowCells);
  }
  const rowXml = [...rows.entries()].sort(([a], [b]) => a - b).map(([row, cells]) => {
    cells.sort((a, b) => columnIndex(splitCellAddress(a.address).column) - columnIndex(splitCellAddress(b.address).column));
    const height = sheet.rowHeights[String(row)];
    return `<row r="${row}"${height ? ` ht="${height}" customHeight="1"` : ""}>${cells.map((cell) => cellXml(cell, styles)).join("")}</row>`;
  }).join("");
  const tablePartsXml = tableParts.length > 0
    ? `<tableParts count="${tableParts.length}">${tableParts.map((table) => `<tablePart r:id="${table.relationshipId}"/>`).join("")}</tableParts>`
    : "";
  const drawingXml = drawingPart ? `<drawing r:id="${drawingPart.relationshipId}"/>` : "";
  const autoFilter = tableParts.length === 0 ? "" : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="${SPREADSHEET_NS}" xmlns:r="${OFFICE_DOCUMENT_NS}">
  <dimension ref="${sheetDimension(sheet)}"/>
  <sheetViews><sheetView workbookViewId="0" showGridLines="${sheet.hideGridLines ? 0 : 1}">${paneXml(sheet)}</sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="15"/>
  ${columnsXml(sheet)}
  <sheetData>${rowXml}</sheetData>
  ${autoFilter}
  ${drawingXml}
  ${tablePartsXml}
  <pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
</worksheet>`;
}

function sheetRelationshipsXml(relationships: SheetRelationship[]): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${RELATIONSHIPS_NS}">${relationships.map((relationship) => `<Relationship Id="${relationship.id}" Type="${relationship.type}" Target="${relationship.target}"/>`).join("")}</Relationships>`;
}

function rangeParts(range: string): { startColumn: number; startRow: number; endColumn: number; endRow: number } {
  const [start, end] = range.split(":");
  const startCell = splitCellAddress(start);
  const endCell = splitCellAddress(end);
  return {
    startColumn: columnIndex(startCell.column),
    startRow: startCell.row,
    endColumn: columnIndex(endCell.column),
    endRow: endCell.row,
  };
}

function tableXml(record: TablePartRecord): string {
  const { table, sheet, partNumber } = record;
  const { startColumn, startRow, endColumn } = rangeParts(table.range);
  const cellMap = new Map(sheet.cells.map((cell) => [cell.address, cell]));
  const usedNames = new Set<string>();
  const headers: string[] = [];
  for (let column = startColumn; column <= endColumn; column += 1) {
    const cell = cellMap.get(`${columnName(column)}${startRow}`);
    const base = String(cell?.value ?? cell?.cachedValue ?? `Column${column - startColumn + 1}`).trim() || `Column${column - startColumn + 1}`;
    let candidate = base.slice(0, 255);
    let suffix = 2;
    while (usedNames.has(candidate.toLocaleLowerCase())) candidate = `${base.slice(0, 245)} ${suffix++}`;
    usedNames.add(candidate.toLocaleLowerCase());
    headers.push(candidate);
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<table xmlns="${SPREADSHEET_NS}" id="${partNumber}" name="${xml(table.name)}" displayName="${xml(table.name)}" ref="${table.range}" headerRowCount="1" totalsRowShown="0">
  ${table.showFilters ? `<autoFilter ref="${table.range}"/>` : ""}
  <tableColumns count="${headers.length}">${headers.map((header, index) => `<tableColumn id="${index + 1}" name="${xml(header)}"/>`).join("")}</tableColumns>
  <tableStyleInfo name="${xml(table.styleName)}" showFirstColumn="0" showLastColumn="0" showRowStripes="${table.showBandedRows ? 1 : 0}" showColumnStripes="0"/>
</table>`;
}

function chartTitleXml(title: string): string {
  return `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="1200" b="1"/><a:t>${xml(title)}</a:t></a:r><a:endParaRPr lang="zh-CN"/></a:p></c:rich></c:tx><c:layout/><c:overlay val="0"/></c:title>`;
}

function seriesXml(chart: WorkbookChart, index: number): string {
  const series = chart.series[index];
  const color = (series.color ?? "#4F46E5").slice(1).toUpperCase();
  const marker = chart.type === "line" ? '<c:marker><c:symbol val="circle"/><c:size val="5"/></c:marker>' : "";
  return `<c:ser>
    <c:idx val="${index}"/><c:order val="${index}"/>
    <c:tx><c:v>${xml(series.name)}</c:v></c:tx>
    <c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:ln></c:spPr>
    ${marker}
    <c:cat><c:strRef><c:f>${xml(chart.categoryRange)}</c:f></c:strRef></c:cat>
    <c:val><c:numRef><c:f>${xml(series.valuesRange)}</c:f></c:numRef></c:val>
    ${chart.type === "line" ? '<c:smooth val="0"/>' : ""}
  </c:ser>`;
}

function chartXml(chart: WorkbookChart, chartPartNumber: number): string {
  const axisBase = 100_000 + chartPartNumber * 10;
  const categoryAxisId = axisBase + 1;
  const valueAxisId = axisBase + 2;
  const series = chart.series.map((_, index) => seriesXml(chart, index)).join("");
  let plot: string;
  if (chart.type === "pie" || chart.type === "doughnut") {
    const tag = chart.type === "pie" ? "pieChart" : "doughnutChart";
    plot = `<c:${tag}><c:varyColors val="1"/>${series}${chart.type === "doughnut" ? '<c:holeSize val="55"/>' : ""}</c:${tag}>`;
  } else {
    const graph = chart.type === "line"
      ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/><c:axId val="${categoryAxisId}"/><c:axId val="${valueAxisId}"/></c:lineChart>`
      : `<c:barChart><c:barDir val="${chart.type === "bar" ? "bar" : "col"}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="70"/><c:axId val="${categoryAxisId}"/><c:axId val="${valueAxisId}"/></c:barChart>`;
    plot = `${graph}
      <c:catAx><c:axId val="${categoryAxisId}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:tickLblPos val="nextTo"/><c:crossAx val="${valueAxisId}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx>
      <c:valAx><c:axId val="${valueAxisId}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:numFmt formatCode="${xml(chart.yAxisNumberFormat ?? "General")}" sourceLinked="0"/><c:majorGridlines/><c:tickLblPos val="nextTo"/><c:crossAx val="${categoryAxisId}"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="${CHART_NS}" xmlns:a="${DRAWING_NS}" xmlns:r="${OFFICE_DOCUMENT_NS}">
  <c:date1904 val="0"/><c:lang val="zh-CN"/><c:roundedCorners val="0"/>
  <c:chart>${chartTitleXml(chart.title)}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${plot}</c:plotArea>
    ${chart.showLegend ? '<c:legend><c:legendPos val="b"/><c:layout/><c:overlay val="0"/></c:legend>' : ""}
    <c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/><c:showDLblsOverMax val="0"/>
  </c:chart>
  <c:printSettings><c:headerFooter/><c:pageMargins b="0.75" l="0.7" r="0.7" t="0.75" header="0.3" footer="0.3"/><c:pageSetup/></c:printSettings>
</c:chartSpace>`;
}

function markerXml(column: number, row: number): string {
  return `<xdr:col>${column}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff>`;
}

function drawingXml(record: DrawingPartRecord): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="${XDR_NS}" xmlns:a="${DRAWING_NS}" xmlns:c="${CHART_NS}" xmlns:r="${OFFICE_DOCUMENT_NS}">
  ${record.charts.map(({ chart, relationshipId }, index) => `<xdr:twoCellAnchor>
    <xdr:from>${markerXml(chart.anchor.fromColumn, chart.anchor.fromRow)}</xdr:from>
    <xdr:to>${markerXml(chart.anchor.toColumn, chart.anchor.toRow)}</xdr:to>
    <xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${index + 2}" name="${xml(chart.title)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm/><a:graphic><a:graphicData uri="${CHART_NS}"><c:chart r:id="${relationshipId}"/></a:graphicData></a:graphic></xdr:graphicFrame>
    <xdr:clientData/>
  </xdr:twoCellAnchor>`).join("")}
</xdr:wsDr>`;
}

function drawingRelationshipsXml(record: DrawingPartRecord): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${RELATIONSHIPS_NS}">${record.charts.map(({ chartPartNumber, relationshipId }) => `<Relationship Id="${relationshipId}" Type="${OFFICE_DOCUMENT_NS}/chart" Target="../charts/chart${chartPartNumber}.xml"/>`).join("")}</Relationships>`;
}

function themeXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="${DRAWING_NS}" name="Chenguang"><a:themeElements>
  <a:clrScheme name="Chenguang"><a:dk1><a:sysClr val="windowText" lastClr="0F172A"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="334155"/></a:dk2><a:lt2><a:srgbClr val="F8FAFC"/></a:lt2><a:accent1><a:srgbClr val="4F46E5"/></a:accent1><a:accent2><a:srgbClr val="14B8A6"/></a:accent2><a:accent3><a:srgbClr val="F59E0B"/></a:accent3><a:accent4><a:srgbClr val="EC4899"/></a:accent4><a:accent5><a:srgbClr val="0EA5E9"/></a:accent5><a:accent6><a:srgbClr val="8B5CF6"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>
  <a:fontScheme name="Aptos"><a:majorFont><a:latin typeface="Aptos Display"/><a:ea typeface="等线"/><a:cs typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Aptos"/><a:ea typeface="等线"/><a:cs typeface="Arial"/></a:minorFont></a:fontScheme>
  <a:fmtScheme name="Chenguang"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:solidFill><a:schemeClr val="accent2"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="lt1"/></a:solidFill><a:solidFill><a:schemeClr val="lt2"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}

function workbookXml(workbook: WorkbookDocument): string {
  const activeIndex = Math.max(0, workbook.sheets.findIndex((sheet) => sheet.id === workbook.activeSheetId));
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="${SPREADSHEET_NS}" xmlns:r="${OFFICE_DOCUMENT_NS}">
  <fileVersion appName="xl" lastEdited="7" lowestEdited="7" rupBuild="26000"/>
  <workbookPr date1904="0"/>
  <bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000" activeTab="${activeIndex}"/></bookViews>
  <sheets>${workbook.sheets.map((sheet, index) => `<sheet name="${xml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("")}</sheets>
  <calcPr calcId="191029" calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>
</workbook>`;
}

function workbookRelationshipsXml(sheetCount: number): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${RELATIONSHIPS_NS}">
  ${Array.from({ length: sheetCount }, (_, index) => `<Relationship Id="rId${index + 1}" Type="${OFFICE_DOCUMENT_NS}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join("")}
  <Relationship Id="rId${sheetCount + 1}" Type="${OFFICE_DOCUMENT_NS}/styles" Target="styles.xml"/>
  <Relationship Id="rId${sheetCount + 2}" Type="${OFFICE_DOCUMENT_NS}/theme" Target="theme/theme1.xml"/>
</Relationships>`;
}

function contentTypesXml(sheetCount: number, tables: TablePartRecord[], drawings: DrawingPartRecord[]): string {
  const chartCount = drawings.reduce((sum, drawing) => sum + drawing.charts.length, 0);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="${CONTENT_TYPES_NS}">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${Array.from({ length: sheetCount }, (_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  ${tables.map((record) => `<Override PartName="/xl/tables/table${record.partNumber}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`).join("")}
  ${drawings.map((record) => `<Override PartName="/xl/drawings/drawing${record.partNumber}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join("")}
  ${Array.from({ length: chartCount }, (_, index) => `<Override PartName="/xl/charts/chart${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join("")}
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;
}

function packageRelationshipsXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${RELATIONSHIPS_NS}">
  <Relationship Id="rId1" Type="${OFFICE_DOCUMENT_NS}/officeDocument" Target="xl/workbook.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="${OFFICE_DOCUMENT_NS}/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;
}

function corePropertiesXml(workbook: WorkbookDocument): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${xml(workbook.title)}</dc:title><dc:subject>${xml(workbook.description)}</dc:subject><dc:creator>晨光 AI</dc:creator><cp:lastModifiedBy>晨光 AI</cp:lastModifiedBy>
  <dcterms:created xsi:type="dcterms:W3CDTF">${xml(workbook.metadata.createdAt)}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${xml(workbook.metadata.updatedAt)}</dcterms:modified>
  <cp:keywords>AI, editable, auditable, workbook</cp:keywords><dc:description>${xml(workbook.description)}</dc:description>
</cp:coreProperties>`;
}

function appPropertiesXml(workbook: WorkbookDocument): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
  <Application>Microsoft Excel Compatible Workbook</Application><DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop>
  <HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:lpstr>Worksheets</vt:lpstr></vt:variant><vt:variant><vt:i4>${workbook.sheets.length}</vt:i4></vt:variant></vt:vector></HeadingPairs>
  <TitlesOfParts><vt:vector size="${workbook.sheets.length}" baseType="lpstr">${workbook.sheets.map((sheet) => `<vt:lpstr>${xml(sheet.name)}</vt:lpstr>`).join("")}</vt:vector></TitlesOfParts>
  <Company/><LinksUpToDate>false</LinksUpToDate><SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged><AppVersion>16.0300</AppVersion>
</Properties>`;
}

function collectParts(workbook: WorkbookDocument) {
  const tables: TablePartRecord[] = [];
  const drawings: DrawingPartRecord[] = [];
  const sheetRelationships = new Map<string, SheetRelationship[]>();
  let tablePartNumber = 1;
  let drawingPartNumber = 1;
  let chartPartNumber = 1;

  for (const sheet of workbook.sheets) {
    const relationships: SheetRelationship[] = [];
    let relationshipIndex = 1;
    for (const table of sheet.tables) {
      const record: TablePartRecord = { table, sheet, partNumber: tablePartNumber++, relationshipId: `rId${relationshipIndex++}` };
      tables.push(record);
      relationships.push({ id: record.relationshipId, type: `${OFFICE_DOCUMENT_NS}/table`, target: `../tables/table${record.partNumber}.xml` });
    }
    if (sheet.charts.length > 0) {
      const drawing: DrawingPartRecord = {
        sheet,
        partNumber: drawingPartNumber++,
        relationshipId: `rId${relationshipIndex++}`,
        charts: sheet.charts.map((chart, index) => ({ chart, chartPartNumber: chartPartNumber++, relationshipId: `rId${index + 1}` })),
      };
      drawings.push(drawing);
      relationships.push({ id: drawing.relationshipId, type: `${OFFICE_DOCUMENT_NS}/drawing`, target: `../drawings/drawing${drawing.partNumber}.xml` });
    }
    sheetRelationships.set(sheet.id, relationships);
  }
  return { tables, drawings, sheetRelationships };
}

export async function exportWorkbookXlsxBytes(
  workbook: WorkbookDocument,
  options: WorkbookXlsxOptions = {},
): Promise<Uint8Array> {
  let parsed: WorkbookDocument;
  try {
    parsed = workbookDocumentSchema.parse(workbook);
  } catch (error) {
    throw new WorkbookXlsxError("INVALID_DOCUMENT", error instanceof Error ? error.message : "Invalid workbook document.");
  }
  const qa = auditWorkbook(parsed);
  if (options.strictQa !== false && !qa.passed) {
    const firstErrors = qa.issues.filter((issue) => issue.severity === "error").slice(0, 3).map((issue) => issue.message).join("；");
    throw new WorkbookXlsxError("QA_FAILED", `工作簿 QA 未通过：${firstErrors}`);
  }

  const styles = new StyleRegistry();
  for (const sheet of parsed.sheets) for (const cell of sheet.cells) styles.styleFor(cell);
  const parts = collectParts(parsed);
  const zip = new JSZip();
  zip.file("[Content_Types].xml", contentTypesXml(parsed.sheets.length, parts.tables, parts.drawings));
  zip.folder("_rels")!.file(".rels", packageRelationshipsXml());
  zip.folder("docProps")!.file("core.xml", corePropertiesXml(parsed)).file("app.xml", appPropertiesXml(parsed));
  zip.folder("xl")!.file("workbook.xml", workbookXml(parsed)).file("styles.xml", styles.toXml());
  zip.folder("xl/_rels")!.file("workbook.xml.rels", workbookRelationshipsXml(parsed.sheets.length));
  zip.folder("xl/theme")!.file("theme1.xml", themeXml());

  parsed.sheets.forEach((sheet, index) => {
    const tableParts = parts.tables.filter((record) => record.sheet.id === sheet.id);
    const drawingPart = parts.drawings.find((record) => record.sheet.id === sheet.id);
    zip.folder("xl/worksheets")!.file(`sheet${index + 1}.xml`, worksheetXml(sheet, styles, tableParts, drawingPart));
    const relationships = parts.sheetRelationships.get(sheet.id) ?? [];
    if (relationships.length > 0) {
      zip.folder("xl/worksheets/_rels")!.file(`sheet${index + 1}.xml.rels`, sheetRelationshipsXml(relationships));
    }
  });
  for (const table of parts.tables) zip.folder("xl/tables")!.file(`table${table.partNumber}.xml`, tableXml(table));
  for (const drawing of parts.drawings) {
    zip.folder("xl/drawings")!.file(`drawing${drawing.partNumber}.xml`, drawingXml(drawing));
    zip.folder("xl/drawings/_rels")!.file(`drawing${drawing.partNumber}.xml.rels`, drawingRelationshipsXml(drawing));
    for (const record of drawing.charts) {
      zip.folder("xl/charts")!.file(`chart${record.chartPartNumber}.xml`, chartXml(record.chart, record.chartPartNumber));
    }
  }

  return zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    platform: "DOS",
  });
}

export async function exportWorkbookXlsx(
  workbook: WorkbookDocument,
  options: WorkbookXlsxOptions = {},
): Promise<Blob> {
  const bytes = await exportWorkbookXlsxBytes(workbook, options);
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export function safeWorkbookFileName(title: string): string {
  const sanitized = title
    .normalize("NFKC")
    .trim()
    .replace(/\.xlsx$/i, "")
    .split("")
    .map((character) => character.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(character) ? "-" : character)
    .join("")
    .replace(/[. ]+$/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 120);
  return `${sanitized || "AI-Workbook"}.xlsx`;
}
