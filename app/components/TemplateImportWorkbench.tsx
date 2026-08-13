"use client";

import {
  AlertTriangle,
  Check,
  Eye,
  FileCheck2,
  LayoutTemplate,
  ScanSearch,
  ShieldCheck,
} from "lucide-react";
import { useMemo, useState } from "react";

import {
  createImportedTemplateRepresentativeDocument,
  finalizeImportedTemplate,
} from "@/lib/studio-template";
import {
  applyStyleProfileToTemplate,
  buildTemplateStyleEvidence,
  createLocalExtractedStyleProfile,
} from "@/lib/template-style-intelligence";
import type { StudioDocument } from "@/lib/studio-types";
import type {
  ImportedPptxLayoutSummary,
  ImportedPptxMasterSummary,
  ImportedPptxPreviewPrimitive,
  ImportedTemplateResult,
  Template,
  TemplatePageSize,
} from "@/lib/types";
import { StudioCanvasThumbnail } from "./StudioCanvas";
import {
  TemplateStyleProfileEditor,
  type TemplateAiProviderSettings,
} from "./AiTemplateWorkbench";

function cssColor(value: string | undefined, fallback: string): string {
  if (!value || !/^[#]?[0-9a-f]{6}$/i.test(value)) return fallback;
  return value.startsWith("#") ? value : `#${value}`;
}

function primitiveLabel(primitive: ImportedPptxPreviewPrimitive): string {
  if (primitive.placeholderType)
    return `${primitive.name} · ${primitive.placeholderType}`;
  if (primitive.kind === "media") return `${primitive.name} · 媒体结构`;
  if (primitive.kind === "data") return `${primitive.name} · 数据结构`;
  return primitive.text || primitive.name;
}

const TRIAL_CATEGORY_LABELS = {
  cover: "封面",
  content: "内容",
  data: "数据",
  closing: "结尾",
} as const;

function defaultSelectedLayoutIds(
  layouts: ImportedPptxLayoutSummary[],
): string[] {
  const used = layouts.filter((layout) => (layout.usageCount ?? 0) > 0);
  if (!used.length) return layouts.map((layout) => layout.id);
  const selected = [...used];
  const selectedCategories = new Set(selected.map((layout) => layout.category));
  for (const category of Object.keys(TRIAL_CATEGORY_LABELS)) {
    if (selectedCategories.has(category)) continue;
    const fallback = layouts.find(
      (layout) =>
        layout.category === category &&
        layout.derivationSource === "semantic-fallback",
    );
    if (fallback) {
      selected.push(fallback);
      selectedCategories.add(category);
    }
  }
  return selected.map((layout) => layout.id);
}

/**
 * OOXML coordinates are already converted to inches by the importer, but a
 * malformed or partially inherited frame must never escape the preview stage.
 * Clamp every edge to the real page before converting it to percentages.
 */
function boundedPreviewFrame(
  primitive: ImportedPptxPreviewPrimitive,
  pageSize: TemplatePageSize,
) {
  const { x, y, width, height } = primitive.frame;
  if (
    ![x, y, width, height, pageSize.width, pageSize.height].every(
      Number.isFinite,
    ) ||
    pageSize.width <= 0 ||
    pageSize.height <= 0 ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  const left = Math.max(0, Math.min(pageSize.width, x));
  const top = Math.max(0, Math.min(pageSize.height, y));
  const right = Math.max(left, Math.min(pageSize.width, x + width));
  const bottom = Math.max(top, Math.min(pageSize.height, y + height));
  if (right - left <= 0 || bottom - top <= 0) return null;
  return {
    left: (left / pageSize.width) * 100,
    top: (top / pageSize.height) * 100,
    width: ((right - left) / pageSize.width) * 100,
    height: ((bottom - top) / pageSize.height) * 100,
  };
}

export function TemplateStructuralPreview({
  pageSize,
  master,
  layout,
  label,
}: {
  pageSize: TemplatePageSize;
  master?: ImportedPptxMasterSummary;
  layout?: ImportedPptxLayoutSummary;
  label: string;
}) {
  // A layout preview contains two different truths: inert visual furniture
  // from OOXML and editable regions derived from placeholders/observed slide
  // geometry. Never let an empty (or decoration-only) preview array suppress
  // the regions users need to inspect before saving.
  const layoutDecorations = (layout?.previewPrimitives ?? []).filter(
    (primitive) => primitive.kind !== "placeholder",
  );
  const layoutRegions: ImportedPptxPreviewPrimitive[] =
    layout?.regions.map((region): ImportedPptxPreviewPrimitive => ({
      id: region.id,
      source: "layout" as const,
      kind: "placeholder" as const,
      name: region.name,
      frame: region.frame,
      placeholderType: region.placeholderType || region.role,
      structuralOnly: region.geometrySource !== "observed",
    })) ??
    [];
  const previewLayers = [
    {
      id: "master",
      label: "母版对象",
      primitives: master?.previewPrimitives ?? [],
    },
    { id: "layout", label: "版式装饰", primitives: layoutDecorations },
    { id: "regions", label: "可填区域", primitives: layoutRegions },
  ] as const;
  const primitiveCount = previewLayers.reduce(
    (count, layer) => count + layer.primitives.length,
    0,
  );
  return (
    <div
      className="template-structure-preview"
      style={{
        position: "relative",
        width: "100%",
        aspectRatio: `${pageSize.width}/${pageSize.height}`,
        overflow: "hidden",
        borderRadius: 10,
        background: cssColor(master?.background, "#f7f8fc"),
      }}
      role="img"
      aria-label={label}
      data-page-width={pageSize.width}
      data-page-height={pageSize.height}
    >
      {previewLayers.map((layer) => (
        <span
          key={layer.id}
          className={`template-preview-layer template-preview-layer-${layer.id}`}
          data-preview-layer={layer.id}
          aria-label={layer.label}
        >
          {layer.primitives.map((primitive, index) => {
            const frame = boundedPreviewFrame(primitive, pageSize);
            if (!frame) return null;
            const isPlaceholder = primitive.kind === "placeholder";
            const isMedia = primitive.kind === "media";
            const hasSafeMediaPreview = isMedia && Boolean(primitive.imageDataUrl);
            const coversStage =
              frame.left <= 1 &&
              frame.top <= 1 &&
              frame.width >= 98 &&
              frame.height >= 98;
            const showLabel =
              isPlaceholder && frame.width >= 14 && frame.height >= 7;
            return (
              <span
                key={`${primitive.source}-${primitive.id}-${index}`}
                className={`template-preview-primitive kind-${primitive.kind}${
                  primitive.structuralOnly ? " is-structural" : ""
                }${primitive.stroke ? " has-stroke" : ""}${
                  hasSafeMediaPreview ? " has-media-preview" : ""
                }${isMedia && !hasSafeMediaPreview ? " is-media-placeholder" : ""}`}
                title={primitiveLabel(primitive)}
                style={{
                  left: `${frame.left}%`,
                  top: `${frame.top}%`,
                  width: `${frame.width}%`,
                  height: `${frame.height}%`,
                  borderColor: primitive.stroke
                    ? cssColor(primitive.stroke, "#80849a")
                    : undefined,
                  backgroundColor: primitive.fill
                    ? cssColor(primitive.fill, "transparent")
                    : undefined,
                  backgroundImage: hasSafeMediaPreview
                    ? `url("${primitive.imageDataUrl}")`
                    : undefined,
                  backgroundSize: hasSafeMediaPreview
                    ? coversStage
                      ? "cover"
                      : "contain"
                    : undefined,
                  backgroundPosition: hasSafeMediaPreview ? "center" : undefined,
                  backgroundRepeat: hasSafeMediaPreview ? "no-repeat" : undefined,
                }}
              >
                {showLabel ? (
                  <span className="template-preview-primitive-label">
                    {primitive.placeholderType || primitive.name}
                  </span>
                ) : isMedia && !hasSafeMediaPreview ? (
                  <span className="template-preview-media-label">
                    {primitive.unsupportedReason ? "媒体不可预览" : "媒体占位"}
                  </span>
                ) : null}
              </span>
            );
          })}
        </span>
      ))}
      {!primitiveCount ? (
        <span className="template-preview-empty">
          此结构没有可安全渲染的对象
        </span>
      ) : null}
      <span className="template-preview-mode-badge">文件结构预览</span>
    </div>
  );
}

export function TemplateImportWorkbench({
  imported,
  sourceDocument,
  provider = { provider: "local" },
  onSave,
}: {
  imported: ImportedTemplateResult;
  sourceDocument?: StudioDocument;
  provider?: TemplateAiProviderSettings;
  onSave: (template: Template) => void;
}) {
  const [name, setName] = useState(imported.template.name);
  const styleEvidence = useMemo(
    () => buildTemplateStyleEvidence(imported, sourceDocument),
    [imported, sourceDocument],
  );
  const [styleProfile, setStyleProfile] = useState(() =>
    createLocalExtractedStyleProfile(imported, styleEvidence),
  );
  const observedLayoutIds = useMemo(
    () =>
      imported.metadata.inferredLayouts
        .filter((layout) => (layout.usageCount ?? 0) > 0)
        .map((layout) => layout.id),
    [imported.metadata.inferredLayouts],
  );
  const [selectedLayoutIds, setSelectedLayoutIds] = useState<string[]>(() =>
    defaultSelectedLayoutIds(imported.metadata.inferredLayouts),
  );
  const [error, setError] = useState("");
  const selectedTemplate = useMemo(() => {
    try {
      const finalized = finalizeImportedTemplate(imported, {
        name,
        layoutIds: selectedLayoutIds,
      });
      return applyStyleProfileToTemplate(finalized, styleProfile, {
        id: finalized.id,
        name,
      });
    } catch {
      return null;
    }
  }, [imported, name, selectedLayoutIds, styleProfile]);
  const representative = useMemo(
    () =>
      selectedTemplate
        ? createImportedTemplateRepresentativeDocument(selectedTemplate)
        : null,
    [selectedTemplate],
  );
  const mastersById = useMemo(
    () => new Map(imported.metadata.masters.map((master) => [master.id, master])),
    [imported.metadata.masters],
  );
  const evidenceByLevel = useMemo(
    () => ({
      observed: imported.metadata.extractionEvidence.filter(
        (item) => item.level === "observed",
      ),
      inferred: imported.metadata.extractionEvidence.filter(
        (item) => item.level === "inferred",
      ),
      unsupported: imported.metadata.extractionEvidence.filter(
        (item) => item.level === "unsupported",
      ),
    }),
    [imported.metadata.extractionEvidence],
  );
  const trialChecks = useMemo(
    () =>
      representative
        ? representative.slides.map((slide) => {
            const expectedCategory = slide.type as keyof typeof TRIAL_CATEGORY_LABELS;
            const layout = representative.theme.layouts.find(
              (item) => item.id === slide.layoutId,
            );
            return {
              slideId: slide.id,
              expectedCategory,
              expectedLabel: TRIAL_CATEGORY_LABELS[expectedCategory] ?? "内容",
              layoutId: layout?.id,
              actualCategory: layout?.category,
              actualName: layout?.name,
              matched: layout?.category === expectedCategory,
            };
          })
        : [],
    [representative],
  );
  const missingTrialCategories = trialChecks
    .filter((check) => !check.matched)
    .map((check) => check.expectedLabel);
  const previewReady =
    Boolean(representative) &&
    trialChecks.length === Object.keys(TRIAL_CATEGORY_LABELS).length &&
    new Set(trialChecks.map((check) => check.layoutId).filter(Boolean)).size ===
      Object.keys(TRIAL_CATEGORY_LABELS).length &&
    missingTrialCategories.length === 0;
  const toggleLayout = (layoutId: string) => {
    setError("");
    setSelectedLayoutIds((current) =>
      current.includes(layoutId)
        ? current.filter((id) => id !== layoutId)
        : [...current, layoutId],
    );
  };
  const save = () => {
    try {
      if (!previewReady) {
        throw new Error(
          `还不能保存：请选择可分别匹配封面、内容、数据和结尾的版式${
            missingTrialCategories.length
              ? `（当前缺少：${[...new Set(missingTrialCategories)].join("、")}）`
              : ""
          }。`,
        );
      }
      const finalized = finalizeImportedTemplate(imported, {
        name,
        layoutIds: selectedLayoutIds,
      });
      const template = applyStyleProfileToTemplate(finalized, styleProfile, {
        id: finalized.id,
        name,
        userConfirmed: true,
      });
      setError("");
      onSave(template);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "模板尚未通过保存检查。");
    }
  };

  return (
    <section className="template-import-workbench" aria-label="模板提取工作台">
      <header className="template-import-header">
        <div>
          <span className="eyebrow">智能模板提取</span>
          <h3>上传后自动归纳风格，一键保存个人模板</h3>
          <p>
            系统会保留源稿的色彩、字体、背景、间距、圆角、线条、图表色、图片处理与安全装饰；
            AI 推断会明确标注，不会冒充已经看见的视觉。
          </p>
        </div>
        <label className="template-name-field">
          <span>模板名称</span>
          <input
            value={name}
            maxLength={80}
            onChange={(event) => {
              setName(event.target.value);
              setError("");
            }}
            aria-label="模板名称"
          />
        </label>
      </header>

      <div className="template-import-status" role="status" aria-live="polite">
        <span className="is-complete">
          <FileCheck2 size={17} />
          <span>
            <b>结构解析完成</b>
            <small>
              {imported.metadata.masters.length} 个母版 ·{" "}
              {imported.metadata.inferredLayouts.length} 个版式
            </small>
          </span>
        </span>
        <span
          className={selectedLayoutIds.length ? "is-complete" : "is-pending"}
        >
          <LayoutTemplate size={17} />
          <span>
            <b>{selectedLayoutIds.length ? "版式已选择" : "请选择版式"}</b>
            <small>
              {selectedLayoutIds.length}/{imported.metadata.inferredLayouts.length} 个将被保存
              {observedLayoutIds.length ? " · 默认选择源稿实际使用版式" : " · 未记录使用关系，默认全选"}
            </small>
          </span>
        </span>
        <span className={previewReady ? "is-complete" : "is-pending"}>
          {previewReady ? <Check size={17} /> : <AlertTriangle size={17} />}
          <span>
            <b>{previewReady ? "代表页可预览" : "等待试套用"}</b>
            <small>
              {previewReady
                ? "封面、内容、数据、结尾均已匹配对应版式"
                : missingTrialCategories.length
                  ? `缺少匹配：${[...new Set(missingTrialCategories)].join("、")}`
                  : "填写名称并选择至少一个版式"}
            </small>
          </span>
        </span>
      </div>

      {imported.warnings.length ? (
        <details
          className="template-import-warnings"
          open={imported.warnings.length <= 2}
        >
          <summary>
            <AlertTriangle size={17} />
            <span>
              <b>有 {imported.warnings.length} 项解析边界需要确认</b>
              <small>不会用推断结果冒充源文件视觉；展开查看具体影响</small>
            </span>
          </summary>
          <ul>
            {imported.warnings.map((warning, index) => (
              <li key={`${index}-${warning}`}>{warning}</li>
            ))}
          </ul>
        </details>
      ) : (
        <div className="template-import-clean">
          <ShieldCheck size={17} />
          <span>
            <b>未发现阻断性解析边界</b>
            <small>仍请在下方按真实比例核对母版、版式与四类代表页。</small>
          </span>
        </div>
      )}

      <div className="template-token-strip">
        <div>
          <b>{imported.metadata.pageSize.width.toFixed(2)} × {imported.metadata.pageSize.height.toFixed(2)}</b>
          <small>英寸 · 比例 {imported.metadata.aspectRatio.toFixed(2)}:1</small>
        </div>
        <div>
          <b>{imported.metadata.headingFont || "Aptos Display"}</b>
          <small>标题字体 {imported.metadata.headingFont ? "· 已观察" : "· 回退"}</small>
        </div>
        <div>
          <b>{imported.metadata.bodyFont || "Aptos"}</b>
          <small>正文字体 {imported.metadata.bodyFont ? "· 已观察" : "· 回退"}</small>
        </div>
        <div className="template-color-row" aria-label="主题色">
          {Object.entries(imported.metadata.themeColors).slice(0, 12).map(([key, value]) => (
            <span key={key} title={`${key} #${value}`} style={{ background: cssColor(value, "#ddd") }} />
          ))}
          {!Object.keys(imported.metadata.themeColors).length ? <small>未观察到主题色</small> : null}
        </div>
      </div>

      <TemplateStyleProfileEditor
        profile={styleProfile}
        evidence={styleEvidence}
        provider={provider}
        onChange={(next) => {
          setStyleProfile(next);
          setName(next.name);
          setError("");
        }}
      />

      <details className="template-technical-details">
        <summary>
          <span><ScanSearch size={17} /><b>高级核对：母版、版式与证据</b></span>
          <small>默认智能选择已可直接保存；只有需要精确控制时才展开</small>
        </summary>

      {sourceDocument?.slides.length ? (
        <section className="template-source-reference" aria-label="源页面参考">
          <div className="template-section-heading">
            <div>
              <b>源页面参考</b>
              <small>
                已安全解析 {sourceDocument.slides.length} 页 · 按源画布{" "}
                {sourceDocument.canvas.width.toFixed(2)} ×{" "}
                {sourceDocument.canvas.height.toFixed(2)} 英寸缩放
              </small>
            </div>
            <FileCheck2 size={18} />
          </div>
          <div className="template-source-notice">
            这里显示源 PPT 中可安全解析的页面内容，供你对照视觉；模板只保存设计结构，不会把这些正文带入新演示文稿。
          </div>
          <div className="template-source-grid">
            {sourceDocument.slides.slice(0, 6).map((slide, index) => (
              <article key={slide.id}>
                <div className="template-source-preview">
                  <StudioCanvasThumbnail document={sourceDocument} slide={slide} />
                  <span className="template-source-badge">源页 {index + 1}</span>
                </div>
                <b>{slide.name || `第 ${index + 1} 页`}</b>
              </article>
            ))}
          </div>
          {sourceDocument.slides.length > 6 ? (
            <small className="template-source-more">
              当前展示前 6 页；全部 {sourceDocument.slides.length} 页已参与结构提取。
            </small>
          ) : null}
        </section>
      ) : null}

      <div className="template-master-section">
        <div className="template-section-heading">
          <div>
            <b>母版清单</b>
            <small>{imported.metadata.masters.length} 个实际母版</small>
          </div>
          <ScanSearch size={18} />
        </div>
        <div className="template-preview-grid">
          {imported.metadata.masters.map((master) => (
            <article key={master.id} className="template-master-card">
              <TemplateStructuralPreview
                pageSize={imported.metadata.pageSize}
                master={master}
                label={`${master.name} 母版结构预览`}
              />
              <b>{master.name}</b>
              <small>{master.layoutIds.length} 个关联版式 · {master.previewPrimitives.length} 个结构对象</small>
            </article>
          ))}
          {!imported.metadata.masters.length ? (
            <div className="template-empty-boundary">
              <AlertTriangle size={18} />
              <span>源文件没有可识别母版；可保存主题与推断版式，但不会声称复制了母版视觉。</span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="template-layout-section">
        <div className="template-section-heading">
          <div>
            <b>选择要保存的版式</b>
            <small>已选择 {selectedLayoutIds.length}/{imported.metadata.inferredLayouts.length}</small>
          </div>
          <div className="template-select-actions">
            {observedLayoutIds.length ? (
              <button type="button" onClick={() => setSelectedLayoutIds(observedLayoutIds)}>
                仅选源稿使用
              </button>
            ) : null}
            <button type="button" onClick={() => setSelectedLayoutIds(imported.metadata.inferredLayouts.map((item) => item.id))}>全选版式</button>
            <button type="button" onClick={() => setSelectedLayoutIds([])}>清空</button>
          </div>
        </div>
        <div className="template-preview-grid template-layout-grid">
          {imported.metadata.inferredLayouts.map((layout) => {
            const checked = selectedLayoutIds.includes(layout.id);
            const master = layout.masterId ? mastersById.get(layout.masterId) : undefined;
            const observedFrames = layout.regions.filter((region) => region.geometrySource === "observed").length;
            return (
              <label key={layout.id} className={`template-layout-card ${checked ? "selected" : ""}`}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleLayout(layout.id)}
                  aria-label={`保存版式 ${layout.name}`}
                />
                <TemplateStructuralPreview
                  pageSize={imported.metadata.pageSize}
                  master={master}
                  layout={layout}
                  label={`${layout.name} 版式结构预览`}
                />
                <span className="template-layout-title">
                  <b>{layout.name}</b>
                  {checked ? <Check size={15} /> : null}
                </span>
                <small>
                  {layout.category} · {layout.regions.length} 个区域 · {observedFrames} 个实测几何
                </small>
                <span className={`template-layout-usage ${(layout.usageCount ?? 0) > 0 ? "is-used" : "is-unused"}`}>
                  {(layout.usageCount ?? 0) > 0
                    ? `源稿使用 ${layout.usageCount} 次${layout.sourceSlideNumbers?.length ? ` · 第 ${layout.sourceSlideNumbers.slice(0, 8).join("、")} 页${layout.sourceSlideNumbers.length > 8 ? "…" : ""}` : ""}`
                    : layout.derivationSource === "semantic-fallback"
                      ? "安全补充版式 · 源稿未直接使用"
                      : "源稿未引用此版式"}
                </span>
                <span className="template-placeholder-list">
                  {layout.regions.slice(0, 6).map((region) => (
                    <em key={region.id}>{region.placeholderType || region.role}</em>
                  ))}
                </span>
              </label>
            );
          })}
        </div>
      </div>

      <div className="template-application-test">
        <div className="template-section-heading">
          <div>
            <b>保存前代表页试套用</b>
            <small>封面 / 内容 / 数据 / 结尾 · 使用真实选中版式约束</small>
          </div>
          <Eye size={18} />
        </div>
        <div className="template-trial-notice">
          <Eye size={16} />
          <span>
            <b>示例内容，仅用于测试版式</b>
            <small>
              下方中文与数据由系统生成，用来检查排版是否可用；不会从源 PPT
              提取，也不会保存为模板正文。
            </small>
          </span>
        </div>
        {representative && !previewReady ? (
          <div className="template-trial-gate-error" role="alert">
            <AlertTriangle size={17} />
            <span>
              <b>四类版式尚未全部匹配，保存已暂停</b>
              <small>
                请在上方选择分别属于封面、内容、数据和结尾的版式。当前缺少：
                {[...new Set(missingTrialCategories)].join("、") || "待重新生成试套用"}。
              </small>
            </span>
          </div>
        ) : null}
        {representative ? (
          <div className="template-representative-grid">
            {representative.slides.map((slide) => {
              const layout = representative.theme.layouts.find((item) => item.id === slide.layoutId);
              const trialCheck = trialChecks.find(
                (check) => check.slideId === slide.id,
              );
              return (
                <article key={slide.id}>
                  <div className="template-representative-preview">
                    <StudioCanvasThumbnail document={representative} slide={slide} />
                    <span className="template-trial-badge">示例内容</span>
                  </div>
                  <b>{slide.type === "cover" ? "封面" : slide.type === "data" ? "数据" : slide.type === "closing" ? "结尾" : "内容"}</b>
                  <small>{layout?.name || "未匹配版式"}</small>
                  <span
                    className={`template-trial-layout-status ${trialCheck?.matched ? "is-pass" : "is-fail"}`}
                  >
                    {trialCheck?.matched ? (
                      <Check size={13} />
                    ) : (
                      <AlertTriangle size={13} />
                    )}
                    {trialCheck?.matched
                      ? "版式类型匹配"
                      : `需要${trialCheck?.expectedLabel || "对应"}版式${trialCheck?.actualName ? `，当前为 ${trialCheck.actualName}` : ""}`}
                  </span>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="template-empty-boundary" role="alert">
            <AlertTriangle size={18} />
            <span>选择至少一个版式并填写名称后，才能完成四类代表页试套用。</span>
          </div>
        )}
      </div>

      <div className="template-evidence-grid">
        {([
          ["observed", "已观察", <FileCheck2 size={18} key="observed" />],
          ["inferred", "已推断", <LayoutTemplate size={18} key="inferred" />],
          ["unsupported", "不支持", <AlertTriangle size={18} key="unsupported" />],
        ] as const).map(([level, title, icon]) => (
          <details key={level} open={level !== "unsupported"} className={`template-evidence ${level}`}>
            <summary>{icon}<b>{title}</b><span>{evidenceByLevel[level].length}</span></summary>
            <ul>
              {evidenceByLevel[level].map((item, index) => (
                <li key={`${item.category}-${index}`}>
                  <b>{item.summary}</b>
                  {item.detail ? <small>{item.detail}</small> : null}
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
      </details>

      {error ? <div className="template-save-error" role="alert"><AlertTriangle size={17} />{error}</div> : null}
      <footer className="template-import-footer">
        <span>
          <ShieldCheck size={17} />
          <span>
            <b>{previewReady ? "可以保存" : "尚未满足保存条件"}</b>
            <small>只使用已完成安全校验的解析结果；不会执行源文件行为。</small>
          </span>
        </span>
        <button type="button" className="button button-primary" onClick={save} disabled={!previewReady}>
          <Check size={17} />
          一键确认并保存风格模板
          <span className="sr-only">通过四类试套用并保存模板</span>
        </button>
      </footer>
    </section>
  );
}
