import { z } from "zod";

export const WORKBOOK_DOCUMENT_VERSION = 1 as const;

export const workbookCellValueSchema = z.union([
  z.string(),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

export type WorkbookCellValue = z.infer<typeof workbookCellValueSchema>;

export const workbookSourceTableSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(120),
    sourceFile: z.string().trim().min(1).max(180),
    headers: z.array(z.string().trim().min(1).max(160)).min(1).max(200),
    rows: z.array(z.array(workbookCellValueSchema).max(200)).max(5_000),
    headerRow: z.number().int().min(1).max(1_048_576).optional(),
    rowNumbers: z.array(z.number().int().min(1).max(1_048_576)).max(5_000).optional(),
    truncated: z.boolean().default(false),
    warning: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .superRefine((table, context) => {
    const cellCount = table.rows.reduce((sum, row) => sum + row.length, table.headers.length);
    if (cellCount > 100_000) context.addIssue({ code: "custom", message: "Source table exceeds the 100,000-cell safety limit." });
    if (table.rowNumbers && table.rowNumbers.length !== table.rows.length) {
      context.addIssue({ code: "custom", path: ["rowNumbers"], message: "Source row numbers must align with source rows." });
    }
  });

export type WorkbookSourceTable = z.infer<typeof workbookSourceTableSchema>;

export const workbookCellStyleSchema = z
  .object({
    fontFamily: z.string().trim().min(1).max(80).optional(),
    fontSize: z.number().min(6).max(72).optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    fontColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
    fillColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
    horizontalAlign: z.enum(["left", "center", "right"]).optional(),
    verticalAlign: z.enum(["top", "center", "bottom"]).optional(),
    wrapText: z.boolean().optional(),
    numberFormat: z.string().max(80).optional(),
    borderBottom: z.enum(["none", "thin", "medium", "double"]).optional(),
    locked: z.boolean().optional(),
  })
  .strict();

export type WorkbookCellStyle = z.infer<typeof workbookCellStyleSchema>;

export const workbookCellSchema = z
  .object({
    address: z.string().regex(/^[A-Z]{1,3}[1-9][0-9]{0,6}$/),
    type: z.enum(["text", "number", "boolean", "date", "blank"]),
    value: workbookCellValueSchema.optional(),
    formula: z.string().trim().regex(/^=/).max(512).optional(),
    cachedValue: workbookCellValueSchema.optional(),
    style: workbookCellStyleSchema.optional(),
    comment: z.string().trim().max(2_000).optional(),
    unit: z.string().trim().max(40).optional(),
    source: z.string().trim().max(1_000).optional(),
  })
  .strict()
  .superRefine((cell, context) => {
    if (cell.formula && cell.value !== undefined) {
      context.addIssue({
        code: "custom",
        message: "Formula cells must use cachedValue instead of value.",
        path: ["value"],
      });
    }
    if (!cell.formula && cell.cachedValue !== undefined) {
      context.addIssue({
        code: "custom",
        message: "cachedValue is only valid for formula cells.",
        path: ["cachedValue"],
      });
    }
    if (cell.type === "number") {
      const candidate = cell.formula ? cell.cachedValue : cell.value;
      if (candidate !== undefined && candidate !== null && typeof candidate !== "number") {
        context.addIssue({
          code: "custom",
          message: "Number cells require a numeric value.",
          path: [cell.formula ? "cachedValue" : "value"],
        });
      }
    }
    if (cell.type === "date" && !cell.formula && typeof cell.value !== "string") {
      context.addIssue({
        code: "custom",
        message: "Date cells use an ISO date string value.",
        path: ["value"],
      });
    }
  });

export type WorkbookCell = z.infer<typeof workbookCellSchema>;

export const workbookTableSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_.]{0,254}$/),
    range: z.string().regex(/^[A-Z]{1,3}[1-9][0-9]{0,6}:[A-Z]{1,3}[1-9][0-9]{0,6}$/),
    showFilters: z.boolean().default(true),
    showBandedRows: z.boolean().default(true),
    styleName: z.string().trim().max(80).default("TableStyleMedium2"),
  })
  .strict();

export type WorkbookTable = z.infer<typeof workbookTableSchema>;

export const workbookChartSeriesSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    valuesRange: z.string().regex(/^'?[^'!]+(?:''[^'!]*)?'?!\$?[A-Z]{1,3}\$?[1-9][0-9]{0,6}:\$?[A-Z]{1,3}\$?[1-9][0-9]{0,6}$/),
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  })
  .strict();

export const workbookChartSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    title: z.string().trim().min(1).max(160),
    type: z.enum(["line", "bar", "column", "pie", "doughnut"]),
    categoryRange: z.string().regex(/^'?[^'!]+(?:''[^'!]*)?'?!\$?[A-Z]{1,3}\$?[1-9][0-9]{0,6}:\$?[A-Z]{1,3}\$?[1-9][0-9]{0,6}$/),
    series: z.array(workbookChartSeriesSchema).min(1).max(12),
    anchor: z
      .object({
        fromColumn: z.number().int().min(0).max(16_383),
        fromRow: z.number().int().min(0).max(1_048_575),
        toColumn: z.number().int().min(1).max(16_383),
        toRow: z.number().int().min(1).max(1_048_575),
      })
      .strict(),
    showLegend: z.boolean().default(false),
    yAxisNumberFormat: z.string().max(80).optional(),
  })
  .strict()
  .superRefine((chart, context) => {
    if (
      chart.anchor.toColumn <= chart.anchor.fromColumn ||
      chart.anchor.toRow <= chart.anchor.fromRow
    ) {
      context.addIssue({ code: "custom", message: "Chart anchor must have positive size." });
    }
  });

export type WorkbookChart = z.infer<typeof workbookChartSchema>;

export const workbookSheetSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(31).refine((name) => !["\\", "/", "?", "*", "[", "]", ":"].some((character) => name.includes(character)), {
      message: "Sheet names cannot contain \\ / ? * [ ] :",
    }),
    cells: z.array(workbookCellSchema).max(200_000),
    columnWidths: z.record(z.string().regex(/^[A-Z]{1,3}$/), z.number().min(3).max(80)).default({}),
    rowHeights: z.record(z.string().regex(/^[1-9][0-9]{0,6}$/), z.number().min(10).max(300)).default({}),
    freeze: z
      .object({ rows: z.number().int().min(0).max(100), columns: z.number().int().min(0).max(100) })
      .strict()
      .default({ rows: 0, columns: 0 }),
    tables: z.array(workbookTableSchema).max(100).default([]),
    charts: z.array(workbookChartSchema).max(30).default([]),
    hideGridLines: z.boolean().default(true),
    sourceNotes: z.array(z.string().trim().min(1).max(1_000)).max(100).default([]),
  })
  .strict();

export type WorkbookSheet = z.infer<typeof workbookSheetSchema>;

export const workbookMetadataSchema = z
  .object({
    scenario: z.enum(["budget", "project-plan", "data-analysis", "general"]),
    locale: z.string().trim().min(2).max(20).default("zh-CN"),
    currency: z.string().trim().regex(/^[A-Z]{3}$/).default("CNY"),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    generatedBy: z.enum(["local", "ai", "import"]),
    sourceFiles: z.array(z.string().trim().min(1).max(255)).max(100).default([]),
    sourceSummary: z.string().trim().max(2_000).optional(),
    sourceMappingStatus: z.enum(["none", "unmapped", "structured"]).default("none"),
  })
  .strict();

export type WorkbookMetadata = z.infer<typeof workbookMetadataSchema>;

export const workbookDocumentSchema = z
  .object({
    version: z.literal(WORKBOOK_DOCUMENT_VERSION),
    id: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(1_000).default(""),
    activeSheetId: z.string().trim().min(1).max(80),
    sheets: z.array(workbookSheetSchema).min(1).max(100),
    metadata: workbookMetadataSchema,
    theme: z
      .object({
        primary: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default("#4F46E5"),
        accent: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default("#14B8A6"),
        danger: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default("#DC2626"),
        surface: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default("#F8FAFC"),
        text: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default("#0F172A"),
      })
      .strict(),
  })
  .strict()
  .superRefine((workbook, context) => {
    const ids = new Set<string>();
    const names = new Set<string>();
    for (const [index, sheet] of workbook.sheets.entries()) {
      const normalizedName = sheet.name.toLocaleLowerCase();
      if (ids.has(sheet.id)) {
        context.addIssue({ code: "custom", path: ["sheets", index, "id"], message: "Duplicate sheet id." });
      }
      if (names.has(normalizedName)) {
        context.addIssue({ code: "custom", path: ["sheets", index, "name"], message: "Duplicate sheet name." });
      }
      ids.add(sheet.id);
      names.add(normalizedName);

      const addresses = new Set<string>();
      for (const [cellIndex, cell] of sheet.cells.entries()) {
        if (addresses.has(cell.address)) {
          context.addIssue({
            code: "custom",
            path: ["sheets", index, "cells", cellIndex, "address"],
            message: "Duplicate cell address.",
          });
        }
        addresses.add(cell.address);
      }
    }
    if (!ids.has(workbook.activeSheetId)) {
      context.addIssue({ code: "custom", path: ["activeSheetId"], message: "Active sheet does not exist." });
    }
  });

export type WorkbookDocument = z.infer<typeof workbookDocumentSchema>;

export const workbookGenerateRequestSchema = z
  .object({
    brief: z.string().trim().min(2).max(20_000),
    title: z.string().trim().min(1).max(160).optional(),
    scenario: z.enum(["auto", "budget", "project-plan", "data-analysis", "general"]).default("auto"),
    locale: z.string().trim().min(2).max(20).default("zh-CN"),
    currency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()).default("CNY"),
    sourceFiles: z.array(z.string().trim().min(1).max(255)).max(100).default([]),
    sourceTables: z.array(workbookSourceTableSchema).max(30).default([]),
    generatedBy: z.enum(["local", "ai"]).default("local"),
  })
  .strict();

export type WorkbookGenerateRequest = z.infer<typeof workbookGenerateRequestSchema>;

export const workbookExportOptionsSchema = z
  .object({
    fileName: z.string().trim().min(1).max(180).optional(),
  })
  .strict()
  .optional();

export type WorkbookExportOptions = z.infer<typeof workbookExportOptionsSchema>;
