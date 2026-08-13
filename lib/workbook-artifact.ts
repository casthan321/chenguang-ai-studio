import type { ArtifactGenerator } from "@/lib/artifacts";
import { auditWorkbook, generateWorkbookFromBrief } from "@/lib/workbook-core";
import {
  workbookDocumentSchema,
  workbookExportOptionsSchema,
  workbookGenerateRequestSchema,
  type WorkbookDocument,
  type WorkbookExportOptions,
  type WorkbookGenerateRequest,
} from "@/lib/workbook-types";
import { exportWorkbookXlsx, safeWorkbookFileName } from "@/lib/workbook-xlsx";

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException("Workbook generation was cancelled.", "AbortError");
}

function normalizedFileName(fileName: string | undefined, title: string): string {
  if (!fileName) return safeWorkbookFileName(title);
  const sanitized = safeWorkbookFileName(fileName.replace(/\.xlsx$/i, ""));
  return sanitized;
}

export const workbookArtifactGenerator: ArtifactGenerator<
  WorkbookGenerateRequest,
  WorkbookDocument,
  WorkbookExportOptions
> = {
  kind: "workbook",
  request: workbookGenerateRequestSchema,
  artifact: workbookDocumentSchema,
  exportOptions: workbookExportOptionsSchema,
  generate(input, context) {
    assertNotAborted(context.signal);
    context.onProgress?.({ stage: "generate", progress: 0.2, message: "正在识别工作簿场景" });
    const workbook = generateWorkbookFromBrief(input);
    assertNotAborted(context.signal);
    context.onProgress?.({ stage: "generate", progress: 0.8, message: "正在计算公式并执行质量检查" });
    const qa = auditWorkbook(workbook);
    if (!qa.passed) {
      const details = qa.issues.filter((issue) => issue.severity === "error").slice(0, 3).map((issue) => issue.message).join("；");
      throw new Error(`工作簿生成后 QA 未通过：${details}`);
    }
    context.onProgress?.({ stage: "generate", progress: 1, message: `工作簿已生成，QA ${qa.score} 分` });
    return workbook;
  },
  async export(workbook, options, context) {
    assertNotAborted(context.signal);
    context.onProgress?.({ stage: "export", progress: 0.2, message: "正在封装 Excel OOXML" });
    const qa = auditWorkbook(workbook);
    const bytes = await exportWorkbookXlsx(workbook);
    assertNotAborted(context.signal);
    context.onProgress?.({ stage: "export", progress: 1, message: "Excel 已通过导出检查" });
    return {
      fileName: normalizedFileName(options?.fileName, workbook.title),
      mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      bytes,
      metadata: {
        sheetCount: workbook.sheets.length,
        formulaCount: qa.formulaCount,
        qaScore: qa.score,
        macroFree: true,
        externalLinks: false,
      },
    };
  },
};
