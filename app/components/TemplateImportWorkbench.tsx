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
import type {
  ImportedPptxLayoutSummary,
  ImportedPptxMasterSummary,
  ImportedPptxPreviewPrimitive,
  ImportedTemplateResult,
  Template,
  TemplatePageSize,
} from "@/lib/types";
import { StudioCanvasThumbnail } from "./StudioCanvas";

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
  const layoutPrimitives: ImportedPptxPreviewPrimitive[] =
    layout?.previewPrimitives ??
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
  const primitives = [
    ...(master?.previewPrimitives ?? []),
    ...layoutPrimitives,
  ];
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
    >
      {primitives.map((primitive, index) => {
        const isPlaceholder = primitive.kind === "placeholder";
        return (
          <span
            key={`${primitive.source}-${primitive.id}-${index}`}
            title={primitiveLabel(primitive)}
            style={{
              position: "absolute",
              left: `${(primitive.frame.x / pageSize.width) * 100}%`,
              top: `${(primitive.frame.y / pageSize.height) * 100}%`,
              width: `${(primitive.frame.width / pageSize.width) * 100}%`,
              height: `${(primitive.frame.height / pageSize.height) * 100}%`,
              minWidth: 2,
              minHeight: 2,
              overflow: "hidden",
              boxSizing: "border-box",
              border: isPlaceholder
                ? "1px dashed rgba(91,92,240,.72)"
                : primitive.stroke
                  ? `1px solid ${cssColor(primitive.stroke, "#80849a")}`
                  : primitive.structuralOnly
                    ? "1px dotted rgba(80,84,110,.55)"
                    : undefined,
              background: primitive.fill
                ? cssColor(primitive.fill, "transparent")
                : isPlaceholder
                  ? "rgba(91,92,240,.08)"
                  : primitive.kind === "media" || primitive.kind === "data"
                    ? "rgba(80,84,110,.08)"
                    : "transparent",
              color: "rgba(26,29,48,.72)",
              fontSize: "clamp(3px, .75vw, 8px)",
              lineHeight: 1.05,
              padding: isPlaceholder ? 2 : 0,
            }}
          >
            {isPlaceholder ? primitive.placeholderType || primitive.name : null}
          </span>
        );
      })}
      {!primitives.length ? (
        <span
          style={{
            position: "absolute",
            inset: 0,
            display: "grid",
            placeItems: "center",
            color: "#73778d",
            fontSize: 11,
          }}
        >
          此结构没有可安全渲染的对象
        </span>
      ) : null}
      <span className="template-preview-mode-badge">OOXML 结构预览</span>
    </div>
  );
}

export function TemplateImportWorkbench({
  imported,
  onSave,
}: {
  imported: ImportedTemplateResult;
  onSave: (template: Template) => void;
}) {
  const [name, setName] = useState(imported.template.name);
  const [selectedLayoutIds, setSelectedLayoutIds] = useState<string[]>(() =>
    imported.metadata.inferredLayouts.map((layout) => layout.id),
  );
  const [error, setError] = useState("");
  const selectedTemplate = useMemo(() => {
    try {
      return finalizeImportedTemplate(imported, {
        name,
        layoutIds: selectedLayoutIds,
      });
    } catch {
      return null;
    }
  }, [imported, name, selectedLayoutIds]);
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
      const template = finalizeImportedTemplate(imported, {
        name,
        layoutIds: selectedLayoutIds,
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
          <span className="eyebrow">TEMPLATE EXTRACTION GATE</span>
          <h3>先核对真实结构，再保存个人模板</h3>
          <p>
            母版、版式、占位区与主题令牌来自已安全验证的 PPTX；复杂艺术只显示结构边界，
            不会用通用示意图冒充原稿。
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
            <button type="button" onClick={() => setSelectedLayoutIds(imported.metadata.inferredLayouts.map((item) => item.id))}>全选</button>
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
        {representative ? (
          <div className="template-representative-grid">
            {representative.slides.map((slide) => {
              const layout = representative.theme.layouts.find((item) => item.id === slide.layoutId);
              return (
                <article key={slide.id}>
                  <StudioCanvasThumbnail document={representative} slide={slide} />
                  <b>{slide.type === "cover" ? "封面" : slide.type === "data" ? "数据" : slide.type === "closing" ? "结尾" : "内容"}</b>
                  <small>{layout?.name || "未匹配版式"}</small>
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

      {error ? <div className="template-save-error" role="alert"><AlertTriangle size={17} />{error}</div> : null}
      <footer className="template-import-footer">
        <span><ShieldCheck size={17} />保存只使用已完成安全校验的解析结果；不会执行源文件行为。</span>
        <button type="button" className="button button-primary" onClick={save} disabled={!representative}>
          <Check size={17} />
          通过四类试套用并保存模板
        </button>
      </footer>
    </section>
  );
}
