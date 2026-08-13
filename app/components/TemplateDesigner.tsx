"use client";

import {
  ArrowLeft,
  Box,
  Check,
  Copy,
  Download,
  Grid3X3,
  LayoutTemplate,
  Plus,
  Save,
  Shapes,
  Sparkles,
  Trash2,
  Type,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type {
  StudioComponent,
  StudioDocument,
  StudioElement,
  StudioLayout,
  StudioLayoutRegion,
  StudioMaster,
  StudioThemeColors,
} from "@/lib/studio-types";
import { bindDefaultStudioTokens } from "@/lib/studio-tokens";
import {
  studioElementTypeLabel,
  studioRegionRoleLabel,
} from "@/lib/studio-ui-labels";
import {
  commitHexDraft,
  sanitizeHexDraft,
} from "@/lib/ux-reliability";

type TemplateTab = "theme" | "layouts" | "masters" | "components" | "brand";

export interface TemplateDesignerProps {
  document: StudioDocument;
  onClose: () => void;
  onSave: (document: StudioDocument, message: string) => Promise<boolean>;
  onSavePersonalTemplate: (document: StudioDocument) => void;
  onDownloadPackage: (document: StudioDocument) => void;
}

const COLOR_LABELS: Record<keyof StudioThemeColors, string> = {
  background: "页面背景",
  surface: "内容表面",
  text: "正文文字",
  muted: "次级文字",
  primary: "品牌主色",
  secondary: "品牌辅色",
  accent: "强调色",
  positive: "积极数据",
  negative: "风险数据",
};

const ELEMENT_TYPES: StudioElement["type"][] = [
  "text",
  "shape",
  "image",
  "icon",
  "chart",
  "table",
  "timeline",
  "metric",
  "quote",
];

function uid(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${random}`;
}

function cleanHex(value: string): string {
  return commitHexDraft(value, "000000").value;
}

function color(value: string): string {
  return `#${cleanHex(value)}`;
}

function cloneDocument(document: StudioDocument): StudioDocument {
  return structuredClone(document);
}

function defaultRegion(index: number): StudioLayoutRegion {
  return {
    id: uid("region"),
    name: index === 0 ? "标题区域" : `内容区域 ${index}`,
    role: index === 0 ? "title" : "body",
    frame:
      index === 0
        ? { x: 0.8, y: 0.55, width: 11.7, height: 0.8 }
        : { x: 0.8, y: 1.65, width: 11.7, height: 4.95 },
    accepts:
      index === 0 ? ["text"] : ["text", "shape", "image", "chart", "table"],
    required: index === 0,
  };
}

function defaultLayout(index: number): StudioLayout {
  return {
    id: uid("layout"),
    name: `自定义版式 ${index + 1}`,
    category: "自定义",
    regions: [defaultRegion(0), defaultRegion(1)],
    minElements: 1,
    maxElements: 8,
  };
}

function defaultMaster(index: number): StudioMaster {
  return {
    id: uid("master"),
    name: `母版 ${index + 1}`,
    background: { type: "solid", color: "FFFFFF", opacity: 1 },
    elements: [],
  };
}

function defaultComponent(index: number): StudioComponent {
  return {
    id: uid("component"),
    name: `组件 ${index + 1}`,
    category: "自定义",
    description: "可复用的元素组合",
    tags: ["自定义"],
    elements: [],
    slots: [
      { id: uid("slot"), name: "主要内容", accepts: ["text"], required: true },
    ],
  };
}

function templateTextStyle(
  draft: StudioDocument,
  size = 18,
): Extract<StudioElement, { type: "text" }>["textStyle"] {
  return {
    fontFamily: draft.theme.fonts.body,
    fontSize: size,
    color: draft.theme.colors.text,
    align: "left",
    verticalAlign: "middle",
    lineHeight: 1.15,
    paragraphSpacing: 0,
    list: "none",
    columns: 1,
    overflow: "shrink",
  };
}

function defaultTemplateElement(
  draft: StudioDocument,
  type: StudioElement["type"],
  index: number,
): StudioElement {
  const base = {
    id: uid("template-element"),
    name: `固定${type} ${index + 1}`,
    frame: { x: 0.8, y: 0.5 + index * 0.55, width: 2.6, height: 0.42 },
    rotation: 0,
    zIndex: index,
    locked: false,
    visible: true,
    opacity: 1,
    role: "decorative" as const,
  };
  if (type === "text")
    return {
      ...base,
      type,
      text: "固定文字",
      textStyle: templateTextStyle(draft, 11),
      tokenBindings: { textColor: "muted", fontFamily: "body" },
    };
  if (type === "shape")
    return {
      ...base,
      type,
      shape: "rounded-rectangle",
      style: {
        fill: { type: "solid", color: draft.theme.colors.primary, opacity: 1 },
      },
      tokenBindings: { fillColor: "primary" },
    };
  if (type === "image")
    return { ...base, type, fit: "cover", altText: "模板图片占位符" };
  if (type === "icon")
    return {
      ...base,
      type,
      icon: "✦",
      color: draft.theme.colors.accent,
      tokenBindings: { iconColor: "accent" },
    };
  if (type === "chart")
    return {
      ...base,
      type,
      frame: { ...base.frame, width: 4, height: 2.2 },
      chartType: "column",
      categories: ["A", "B", "C"],
      series: [{ name: "系列", values: [2, 4, 3] }],
      showLegend: false,
      altText: "模板图表占位符",
    };
  if (type === "table")
    return {
      ...base,
      type,
      frame: { ...base.frame, width: 4, height: 1.7 },
      columns: [
        { key: "label", label: "项目" },
        { key: "value", label: "数值" },
      ],
      rows: [{ label: { value: "示例" }, value: { value: "—" } }],
      headerVisible: true,
      striped: true,
      altText: "模板表格占位符",
    };
  if (type === "timeline")
    return {
      ...base,
      type,
      frame: { ...base.frame, width: 5.2, height: 1.25 },
      direction: "horizontal",
      items: [
        { id: uid("timeline-item"), label: "阶段一", status: "current" },
        { id: uid("timeline-item"), label: "阶段二", status: "future" },
      ],
    };
  if (type === "metric")
    return {
      ...base,
      type,
      frame: { ...base.frame, width: 2.5, height: 1.05 },
      value: "88%",
      label: "核心指标",
      valueStyle: templateTextStyle(draft, 28),
      labelStyle: templateTextStyle(draft, 11),
    };
  return {
    ...base,
    type: "quote",
    frame: { ...base.frame, width: 5, height: 1.35 },
    quote: "一句值得强调的观点",
    attribution: "署名",
    quoteStyle: templateTextStyle(draft, 18),
    attributionStyle: templateTextStyle(draft, 10),
  };
}

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="td-field">
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

function NumberField({
  value,
  onChange,
  min = 0,
  max = 100,
  step = 0.05,
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <input
      type="number"
      value={Number(value.toFixed(3))}
      min={min}
      max={max}
      step={step}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  );
}

function HexDraftInput({
  value,
  onCommit,
  className,
  ariaLabel,
}: {
  value: string;
  onCommit: (value: string) => void;
  className?: string;
  ariaLabel: string;
}) {
  const [draft, setDraft] = useState(() => sanitizeHexDraft(value));
  const [editing, setEditing] = useState(false);
  const commit = () => {
    const result = commitHexDraft(draft, value);
    setDraft(result.value);
    setEditing(false);
    if (result.valid && result.value !== cleanHex(value)) {
      onCommit(result.value);
    }
  };
  return (
    <input
      className={className}
      value={editing ? draft : sanitizeHexDraft(value)}
      onFocus={() => {
        setDraft(sanitizeHexDraft(value));
        setEditing(true);
      }}
      onChange={(event) => setDraft(sanitizeHexDraft(event.target.value))}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
      aria-label={ariaLabel}
      inputMode="text"
      maxLength={6}
      spellCheck={false}
    />
  );
}

function ColorListDraftInput({
  value,
  onCommit,
  ariaLabel,
}: {
  value: string[];
  onCommit: (value: string[]) => void;
  ariaLabel: string;
}) {
  const serialized = value.join(", ");
  const [draft, setDraft] = useState(serialized);
  const [editing, setEditing] = useState(false);
  const commit = () => {
    const tokens = draft
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (!tokens.length) {
      setDraft("");
      setEditing(false);
      onCommit([]);
      return;
    }
    const parsed = tokens.map((token) => commitHexDraft(token, "000000"));
    if (parsed.some((item) => !item.valid)) {
      setDraft(serialized);
      setEditing(false);
      return;
    }
    const next = parsed.map((item) => item.value);
    setDraft(next.join(", "));
    setEditing(false);
    onCommit(next);
  };
  return (
    <input
      value={editing ? draft : serialized}
      onFocus={() => {
        setDraft(serialized);
        setEditing(true);
      }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
      aria-label={ariaLabel}
      spellCheck={false}
    />
  );
}

function ThemePanel({
  draft,
  setDraft,
}: {
  draft: StudioDocument;
  setDraft: React.Dispatch<React.SetStateAction<StudioDocument>>;
}) {
  const updateColor = (token: string, value: string) =>
    setDraft((current) => ({
      ...current,
      theme: {
        ...current.theme,
        colors: { ...current.theme.colors, [token]: cleanHex(value) },
      },
    }));
  const updateFont = (
    token: keyof StudioDocument["theme"]["fonts"],
    value: string | string[],
  ) =>
    setDraft((current) => ({
      ...current,
      theme: {
        ...current.theme,
        fonts: { ...current.theme.fonts, [token]: value },
      },
    }));
  return (
    <div className="td-workspace-grid">
      <section className="td-card">
        <div className="td-section-title">
          <div>
            <Sparkles size={17} />
            <span>
              <b>语义色彩</b>
              <small>更换令牌会更新所有绑定对象</small>
            </span>
          </div>
        </div>
        <div className="td-color-grid">
          {Object.entries(draft.theme.colors)
            .filter(([token]) => token in COLOR_LABELS)
            .map(([token, value]) => (
              <label className="td-color-field" key={token}>
                <input
                  type="color"
                  value={color(value)}
                  onChange={(event) => updateColor(token, event.target.value)}
                />
                <span>
                  <b>{COLOR_LABELS[token as keyof StudioThemeColors]}</b>
                  <small>{token}</small>
                </span>
                <HexDraftInput
                  className="td-hex-input"
                  value={value}
                  onCommit={(next) => updateColor(token, next)}
                  ariaLabel={`${token} 色值`}
                />
              </label>
            ))}
        </div>
      </section>
      <section className="td-card">
        <div className="td-section-title">
          <div>
            <Type size={17} />
            <span>
              <b>字体系统</b>
              <small>使用目标设备可用字体或可靠回退</small>
            </span>
          </div>
        </div>
        <div className="td-two-columns">
          <Field label="标题字体">
            <input
              value={draft.theme.fonts.heading}
              onChange={(event) => updateFont("heading", event.target.value)}
            />
          </Field>
          <Field label="正文字体">
            <input
              value={draft.theme.fonts.body}
              onChange={(event) => updateFont("body", event.target.value)}
            />
          </Field>
          <Field label="等宽字体">
            <input
              value={draft.theme.fonts.mono}
              onChange={(event) => updateFont("mono", event.target.value)}
            />
          </Field>
          <Field label="回退字体" hint="以逗号分隔">
            <input
              value={draft.theme.fonts.fallback.join(", ")}
              onChange={(event) =>
                updateFont(
                  "fallback",
                  event.target.value
                    .split(",")
                    .map((item) => item.trim())
                    .filter(Boolean),
                )
              }
            />
          </Field>
        </div>
        <div
          className="td-type-preview"
          style={{
            background: color(draft.theme.colors.background),
            color: color(draft.theme.colors.text),
          }}
        >
          <span style={{ color: color(draft.theme.colors.primary) }}>
            演示设计系统 / 01
          </span>
          <h2 style={{ fontFamily: draft.theme.fonts.heading }}>
            每一页都有清晰结论
          </h2>
          <p
            style={{
              fontFamily: draft.theme.fonts.body,
              color: color(draft.theme.colors.muted),
            }}
          >
            统一的字体、色彩、网格和间距，让内容自然形成视觉层级。
          </p>
          <div>
            <i style={{ background: color(draft.theme.colors.primary) }} />
            <i style={{ background: color(draft.theme.colors.secondary) }} />
            <i style={{ background: color(draft.theme.colors.accent) }} />
          </div>
        </div>
      </section>
      <section className="td-card td-card-wide">
        <div className="td-section-title">
          <div>
            <Grid3X3 size={17} />
            <span>
              <b>间距与网格</b>
              <small>统一版式节奏和安全边界</small>
            </span>
          </div>
        </div>
        <div className="td-three-columns">
          <Field label="基础间距（英寸）">
            <NumberField
              value={draft.theme.spacing.base}
              min={0.025}
              max={1}
              step={0.025}
              onChange={(base) =>
                setDraft((current) => ({
                  ...current,
                  theme: {
                    ...current.theme,
                    spacing: { ...current.theme.spacing, base },
                  },
                }))
              }
            />
          </Field>
          <Field label="间距比例" hint="以逗号分隔">
            <input
              value={draft.theme.spacing.scale.join(", ")}
              onChange={(event) => {
                const scale = event.target.value
                  .split(",")
                  .map(Number)
                  .filter((item) => Number.isFinite(item) && item >= 0);
                if (scale.length)
                  setDraft((current) => ({
                    ...current,
                    theme: {
                      ...current.theme,
                      spacing: { ...current.theme.spacing, scale },
                    },
                  }));
              }}
            />
          </Field>
          <Field label="页面尺寸">
            <input
              value={`${draft.canvas.width.toFixed(3)} × ${draft.canvas.height.toFixed(3)} 英寸`}
              readOnly
            />
          </Field>
        </div>
      </section>
    </div>
  );
}

function LayoutPanel({
  draft,
  setDraft,
}: {
  draft: StudioDocument;
  setDraft: React.Dispatch<React.SetStateAction<StudioDocument>>;
}) {
  const [selectedId, setSelectedId] = useState(
    draft.theme.layouts[0]?.id || "",
  );
  const layout =
    draft.theme.layouts.find((item) => item.id === selectedId) ??
    draft.theme.layouts[0];
  const mutateLayout = (updater: (layout: StudioLayout) => StudioLayout) =>
    setDraft((current) => ({
      ...current,
      theme: {
        ...current.theme,
        layouts: current.theme.layouts.map((item) =>
          item.id === layout?.id ? updater(item) : item,
        ),
      },
    }));
  const addLayout = () => {
    const next = defaultLayout(draft.theme.layouts.length);
    setDraft((current) => ({
      ...current,
      theme: { ...current.theme, layouts: [...current.theme.layouts, next] },
    }));
    setSelectedId(next.id);
  };
  if (!layout)
    return (
      <div className="td-empty">
        <LayoutTemplate size={28} />
        <b>还没有版式</b>
        <button onClick={addLayout}>
          <Plus size={15} />
          创建第一套版式
        </button>
      </div>
    );
  return (
    <div className="td-split">
      <aside className="td-list-panel">
        <div className="td-list-heading">
          <b>{draft.theme.layouts.length} 套版式</b>
          <button onClick={addLayout}>
            <Plus size={15} />
          </button>
        </div>
        {draft.theme.layouts.map((item) => (
          <button
            key={item.id}
            className={item.id === layout.id ? "active" : ""}
            onClick={() => setSelectedId(item.id)}
          >
            <LayoutTemplate size={16} />
            <span>
              <b>{item.name}</b>
              <small>
                {item.category} · {item.regions.length} 区域
              </small>
            </span>
          </button>
        ))}
      </aside>
      <section className="td-editor-panel">
        <div className="td-editor-heading">
          <div>
            <h2>{layout.name}</h2>
            <p>定义 AI 和用户可放置内容的区域与约束。</p>
          </div>
          <div>
            <button
              onClick={() => {
                const copy = {
                  ...structuredClone(layout),
                  id: uid("layout"),
                  name: `${layout.name} 副本`,
                };
                setDraft((current) => ({
                  ...current,
                  theme: {
                    ...current.theme,
                    layouts: [...current.theme.layouts, copy],
                  },
                }));
                setSelectedId(copy.id);
              }}
            >
              <Copy size={15} />
              复制
            </button>
            <button
              className="danger"
              disabled={draft.theme.layouts.length <= 1}
              onClick={() => {
                const remaining = draft.theme.layouts.filter(
                  (item) => item.id !== layout.id,
                );
                setDraft((current) => ({
                  ...current,
                  theme: { ...current.theme, layouts: remaining },
                }));
                setSelectedId(remaining[0]?.id || "");
              }}
            >
              <Trash2 size={15} />
              删除
            </button>
          </div>
        </div>
        <div className="td-two-columns">
          <Field label="版式名称">
            <input
              value={layout.name}
              onChange={(event) =>
                mutateLayout((item) => ({ ...item, name: event.target.value }))
              }
            />
          </Field>
          <Field label="分类">
            <input
              value={layout.category}
              onChange={(event) =>
                mutateLayout((item) => ({
                  ...item,
                  category: event.target.value,
                }))
              }
            />
          </Field>
          <Field label="最少元素">
            <NumberField
              value={layout.minElements ?? 0}
              min={0}
              max={40}
              step={1}
              onChange={(minElements) =>
                mutateLayout((item) => ({ ...item, minElements }))
              }
            />
          </Field>
          <Field label="最多元素">
            <NumberField
              value={layout.maxElements ?? 8}
              min={1}
              max={40}
              step={1}
              onChange={(maxElements) =>
                mutateLayout((item) => ({ ...item, maxElements }))
              }
            />
          </Field>
        </div>
        <div
          className="td-canvas-preview"
          style={{
            aspectRatio: `${draft.canvas.width}/${draft.canvas.height}`,
          }}
        >
          {layout.regions.map((region) => (
            <div
              key={region.id}
              style={{
                left: `${(region.frame.x / draft.canvas.width) * 100}%`,
                top: `${(region.frame.y / draft.canvas.height) * 100}%`,
                width: `${(region.frame.width / draft.canvas.width) * 100}%`,
                height: `${(region.frame.height / draft.canvas.height) * 100}%`,
              }}
            >
              <span>{region.name}</span>
              <small>{studioRegionRoleLabel(region.role)}</small>
            </div>
          ))}
        </div>
        <div className="td-subheading">
          <div>
            <b>内容区域</b>
            <small>设置坐标、角色和可接受元素</small>
          </div>
          <button
            onClick={() =>
              mutateLayout((item) => ({
                ...item,
                regions: [...item.regions, defaultRegion(item.regions.length)],
              }))
            }
          >
            <Plus size={15} />
            添加区域
          </button>
        </div>
        <div className="td-region-list">
          {layout.regions.map((region) => (
            <article key={region.id}>
              <div className="td-region-title">
                <input
                  value={region.name}
                  onChange={(event) =>
                    mutateLayout((item) => ({
                      ...item,
                      regions: item.regions.map((entry) =>
                        entry.id === region.id
                          ? { ...entry, name: event.target.value }
                          : entry,
                      ),
                    }))
                  }
                />
                <select
                  value={region.role}
                  onChange={(event) =>
                    mutateLayout((item) => ({
                      ...item,
                      regions: item.regions.map((entry) =>
                        entry.id === region.id
                          ? {
                              ...entry,
                              role: event.target
                                .value as StudioLayoutRegion["role"],
                            }
                          : entry,
                      ),
                    }))
                  }
                >
                  {(["title", "body", "media", "data", "footer", "custom"] as const).map(
                    (role) => (
                      <option key={role} value={role}>
                        {studioRegionRoleLabel(role)}
                      </option>
                    ),
                  )}
                </select>
                <button
                  disabled={layout.regions.length <= 1}
                  onClick={() =>
                    mutateLayout((item) => ({
                      ...item,
                      regions: item.regions.filter(
                        (entry) => entry.id !== region.id,
                      ),
                    }))
                  }
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <div className="td-frame-fields">
                {(["x", "y", "width", "height"] as const).map((field) => (
                  <Field key={field} label={field.toUpperCase()}>
                    <NumberField
                      value={region.frame[field]}
                      max={
                        field === "y" || field === "height"
                          ? draft.canvas.height
                          : draft.canvas.width
                      }
                      onChange={(value) =>
                        mutateLayout((item) => ({
                          ...item,
                          regions: item.regions.map((entry) =>
                            entry.id === region.id
                              ? {
                                  ...entry,
                                  frame: { ...entry.frame, [field]: value },
                                }
                              : entry,
                          ),
                        }))
                      }
                    />
                  </Field>
                ))}
              </div>
              <div className="td-type-checks">
                {ELEMENT_TYPES.map((type) => (
                  <label key={type}>
                    <input
                      type="checkbox"
                      checked={region.accepts.includes(type)}
                      onChange={(event) =>
                        mutateLayout((item) => ({
                          ...item,
                          regions: item.regions.map((entry) =>
                            entry.id === region.id
                              ? {
                                  ...entry,
                                  accepts: event.target.checked
                                    ? [...entry.accepts, type]
                                    : entry.accepts.filter(
                                        (value) => value !== type,
                                      ),
                                }
                              : entry,
                          ),
                        }))
                      }
                    />
                    {studioElementTypeLabel(type)}
                  </label>
                ))}
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

function CollectionPanel({
  kind,
  draft,
  setDraft,
}: {
  kind: "masters" | "components";
  draft: StudioDocument;
  setDraft: React.Dispatch<React.SetStateAction<StudioDocument>>;
}) {
  const items = draft.theme[kind];
  const [selectedId, setSelectedId] = useState(items[0]?.id || "");
  const [newElementType, setNewElementType] =
    useState<StudioElement["type"]>("text");
  const selected = items.find((item) => item.id === selectedId) ?? items[0];
  const isMaster = kind === "masters";
  const create = () => {
    const next = isMaster
      ? defaultMaster(items.length)
      : defaultComponent(items.length);
    setDraft((current) => ({
      ...current,
      theme: { ...current.theme, [kind]: [...current.theme[kind], next] },
    }));
    setSelectedId(next.id);
  };
  const update = (patch: Partial<StudioMaster> | Partial<StudioComponent>) =>
    setDraft((current) => ({
      ...current,
      theme: {
        ...current.theme,
        [kind]: current.theme[kind].map((item) =>
          item.id === selected?.id ? { ...item, ...patch } : item,
        ),
      },
    }));
  const updateElement = (
    elementId: string,
    mutate: (element: StudioElement) => void,
  ) => {
    if (!selected) return;
    const elements = selected.elements.map((element) => {
      if (element.id !== elementId) return element;
      const copy = structuredClone(element);
      mutate(copy);
      return copy;
    });
    update({ elements });
  };
  if (!selected)
    return (
      <div className="td-empty">
        <Box size={28} />
        <b>还没有{isMaster ? "母版" : "组件"}</b>
        <button onClick={create}>
          <Plus size={15} />
          创建
        </button>
      </div>
    );
  return (
    <div className="td-split">
      <aside className="td-list-panel">
        <div className="td-list-heading">
          <b>
            {items.length} 个{isMaster ? "母版" : "组件"}
          </b>
          <button onClick={create}>
            <Plus size={15} />
          </button>
        </div>
        {items.map((item) => (
          <button
            key={item.id}
            className={item.id === selected.id ? "active" : ""}
            onClick={() => setSelectedId(item.id)}
          >
            {isMaster ? <Grid3X3 size={16} /> : <Box size={16} />}
            <span>
              <b>{item.name}</b>
              <small>
                {"category" in item
                  ? item.category
                  : `${item.elements.length} 个固定元素`}
              </small>
            </span>
          </button>
        ))}
      </aside>
      <section className="td-editor-panel">
        <div className="td-editor-heading">
          <div>
            <h2>{selected.name}</h2>
            <p>
              {isMaster
                ? "母版承载每页共享的背景与固定元素。"
                : "组件把常用元素与内容插槽打包复用。"}
            </p>
          </div>
          <div>
            <button
              onClick={() => {
                const copy = {
                  ...structuredClone(selected),
                  id: uid(isMaster ? "master" : "component"),
                  name: `${selected.name} 副本`,
                };
                setDraft((current) => ({
                  ...current,
                  theme: {
                    ...current.theme,
                    [kind]: [...current.theme[kind], copy],
                  },
                }));
                setSelectedId(copy.id);
              }}
            >
              <Copy size={15} />
              复制
            </button>
            <button
              className="danger"
              disabled={items.length <= 1}
              onClick={() => {
                const remaining = items.filter(
                  (item) => item.id !== selected.id,
                );
                setDraft((current) => ({
                  ...current,
                  theme: { ...current.theme, [kind]: remaining },
                }));
                setSelectedId(remaining[0]?.id || "");
              }}
            >
              <Trash2 size={15} />
              删除
            </button>
          </div>
        </div>
        <div className="td-two-columns">
          <Field label="名称">
            <input
              value={selected.name}
              onChange={(event) => update({ name: event.target.value })}
            />
          </Field>
          {!isMaster && "category" in selected ? (
            <Field label="分类">
              <input
                value={selected.category}
                onChange={(event) => update({ category: event.target.value })}
              />
            </Field>
          ) : null}
        </div>
        {isMaster && "background" in selected ? (
          <Field label="背景色">
            <div className="td-inline-color">
              <input
                type="color"
                value={color(
                  selected.background?.color || draft.theme.colors.background,
                )}
                onChange={(event) =>
                  update({
                    background: {
                      type: "solid",
                      color: cleanHex(event.target.value),
                      opacity: 1,
                    },
                  })
                }
              />
              <HexDraftInput
                value={
                  selected.background?.color || draft.theme.colors.background
                }
                onCommit={(value) =>
                  update({
                    background: {
                      type: "solid",
                      color: value,
                      opacity: 1,
                    },
                  })
                }
                ariaLabel="母版背景色值"
              />
            </div>
          </Field>
        ) : null}
        {!isMaster && "description" in selected ? (
          <>
            <Field label="用途说明">
              <textarea
                rows={3}
                value={selected.description || ""}
                onChange={(event) =>
                  update({ description: event.target.value })
                }
              />
            </Field>
            <Field label="标签" hint="以逗号分隔">
              <input
                value={selected.tags.join(", ")}
                onChange={(event) =>
                  update({
                    tags: event.target.value
                      .split(",")
                      .map((item) => item.trim())
                      .filter(Boolean),
                  })
                }
              />
            </Field>
          </>
        ) : null}
        <div className="td-object-summary">
          <Shapes size={22} />
          <div>
            <b>{selected.elements.length} 个组成元素</b>
            <p>
              固定元素会进入共享场景图；位置、内容、层级与锁定均可在这里精调。
            </p>
          </div>
        </div>
        <div className="td-element-composer">
          <div className="td-subheading">
            <div>
              <b>组成元素</b>
              <small>
                母版元素先于页面内容渲染；组件元素插入后仍可独立编辑
              </small>
            </div>
            <div className="td-add-element">
              <select
                value={newElementType}
                onChange={(event) =>
                  setNewElementType(event.target.value as StudioElement["type"])
                }
              >
                {ELEMENT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {studioElementTypeLabel(type)}
                  </option>
                ))}
              </select>
              <button
                onClick={() =>
                  update({
                    elements: [
                      ...selected.elements,
                      defaultTemplateElement(
                        draft,
                        newElementType,
                        selected.elements.length,
                      ),
                    ],
                  })
                }
              >
                <Plus size={15} />
                添加元素
              </button>
            </div>
          </div>
          {selected.elements.length ? (
            <div className="td-template-elements">
              {selected.elements.map((element) => (
                <details key={element.id}>
                  <summary>
                    <span>
                      <b>{element.name}</b>
                      <small>
                        {studioElementTypeLabel(element.type)} · 层级 {element.zIndex}
                      </small>
                    </span>
                    <button
                      type="button"
                      aria-label={`删除 ${element.name}`}
                      onClick={(event) => {
                        event.preventDefault();
                        update({
                          elements: selected.elements.filter(
                            (item) => item.id !== element.id,
                          ),
                        });
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </summary>
                  <div className="td-template-element-fields">
                    <Field label="名称">
                      <input
                        value={element.name}
                        onChange={(event) =>
                          updateElement(element.id, (copy) => {
                            copy.name = event.target.value;
                          })
                        }
                      />
                    </Field>
                    <Field label="层级">
                      <NumberField
                        value={element.zIndex}
                        min={-100}
                        max={1000}
                        step={1}
                        onChange={(value) =>
                          updateElement(element.id, (copy) => {
                            copy.zIndex = value;
                          })
                        }
                      />
                    </Field>
                    {(["x", "y", "width", "height"] as const).map((axis) => (
                      <Field key={axis} label={axis.toUpperCase()}>
                        <NumberField
                          value={element.frame[axis]}
                          min={axis === "width" || axis === "height" ? 0.05 : 0}
                          max={axis === "x" || axis === "width" ? 13.333 : 7.5}
                          onChange={(value) =>
                            updateElement(element.id, (copy) => {
                              copy.frame = { ...copy.frame, [axis]: value };
                            })
                          }
                        />
                      </Field>
                    ))}
                    <Field label="旋转">
                      <NumberField
                        value={element.rotation}
                        min={-360}
                        max={360}
                        step={1}
                        onChange={(value) =>
                          updateElement(element.id, (copy) => {
                            copy.rotation = value;
                          })
                        }
                      />
                    </Field>
                    <Field label="透明度">
                      <NumberField
                        value={element.opacity}
                        min={0}
                        max={1}
                        step={0.05}
                        onChange={(value) =>
                          updateElement(element.id, (copy) => {
                            copy.opacity = value;
                          })
                        }
                      />
                    </Field>
                    <label className="td-check-row">
                      <input
                        type="checkbox"
                        checked={element.visible}
                        onChange={(event) =>
                          updateElement(element.id, (copy) => {
                            copy.visible = event.target.checked;
                          })
                        }
                      />
                      可见
                    </label>
                    <label className="td-check-row">
                      <input
                        type="checkbox"
                        checked={element.locked}
                        onChange={(event) =>
                          updateElement(element.id, (copy) => {
                            copy.locked = event.target.checked;
                          })
                        }
                      />
                      锁定
                    </label>
                    {element.type === "text" ? (
                      <Field label="文字">
                        <textarea
                          rows={2}
                          value={element.text}
                          onChange={(event) =>
                            updateElement(element.id, (copy) => {
                              if (copy.type === "text")
                                copy.text = event.target.value;
                            })
                          }
                        />
                      </Field>
                    ) : null}
                    {element.type === "image" ? (
                      <>
                        <Field label="图片来源">
                          <input
                            value={element.source || ""}
                            placeholder="data:image/... 或安全 URL"
                            onChange={(event) =>
                              updateElement(element.id, (copy) => {
                                if (copy.type === "image")
                                  copy.source = event.target.value || undefined;
                              })
                            }
                          />
                        </Field>
                        <Field label="替代文字">
                          <input
                            value={element.altText || ""}
                            onChange={(event) =>
                              updateElement(element.id, (copy) => {
                                copy.altText = event.target.value || undefined;
                              })
                            }
                          />
                        </Field>
                      </>
                    ) : null}
                    {element.type === "icon" ? (
                      <Field label="图标字符">
                        <input
                          value={element.icon}
                          onChange={(event) =>
                            updateElement(element.id, (copy) => {
                              if (copy.type === "icon")
                                copy.icon = event.target.value.slice(0, 8);
                            })
                          }
                        />
                      </Field>
                    ) : null}
                    {element.type === "metric" ? (
                      <>
                        <Field label="指标值">
                          <input
                            value={element.value}
                            onChange={(event) =>
                              updateElement(element.id, (copy) => {
                                if (copy.type === "metric")
                                  copy.value = event.target.value;
                              })
                            }
                          />
                        </Field>
                        <Field label="指标说明">
                          <input
                            value={element.label}
                            onChange={(event) =>
                              updateElement(element.id, (copy) => {
                                if (copy.type === "metric")
                                  copy.label = event.target.value;
                              })
                            }
                          />
                        </Field>
                      </>
                    ) : null}
                    {element.type === "quote" ? (
                      <Field label="引语">
                        <textarea
                          rows={2}
                          value={element.quote}
                          onChange={(event) =>
                            updateElement(element.id, (copy) => {
                              if (copy.type === "quote")
                                copy.quote = event.target.value;
                            })
                          }
                        />
                      </Field>
                    ) : null}
                  </div>
                </details>
              ))}
            </div>
          ) : (
            <p className="td-empty-inline">
              添加固定元素或组件骨架；空组件仍可只使用内容插槽。
            </p>
          )}
        </div>
        {!isMaster && "slots" in selected ? (
          <div className="td-region-list">
            <div className="td-subheading">
              <div>
                <b>内容插槽</b>
                <small>AI 只能向允许的类型写入内容</small>
              </div>
              <button
                onClick={() =>
                  update({
                    slots: [
                      ...selected.slots,
                      {
                        id: uid("slot"),
                        name: `插槽 ${selected.slots.length + 1}`,
                        accepts: ["text"],
                      },
                    ],
                  })
                }
              >
                <Plus size={15} />
                添加插槽
              </button>
            </div>
            {selected.slots.map((slot) => (
              <article key={slot.id}>
                <div className="td-region-title">
                  <input
                    value={slot.name}
                    onChange={(event) =>
                      update({
                        slots: selected.slots.map((item) =>
                          item.id === slot.id
                            ? { ...item, name: event.target.value }
                            : item,
                        ),
                      })
                    }
                  />
                  <label className="td-required">
                    <input
                      type="checkbox"
                      checked={slot.required || false}
                      onChange={(event) =>
                        update({
                          slots: selected.slots.map((item) =>
                            item.id === slot.id
                              ? { ...item, required: event.target.checked }
                              : item,
                          ),
                        })
                      }
                    />
                    必填
                  </label>
                  <button
                    onClick={() =>
                      update({
                        slots: selected.slots.filter(
                          (item) => item.id !== slot.id,
                        ),
                      })
                    }
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <div className="td-type-checks">
                  {ELEMENT_TYPES.map((type) => (
                    <label key={type}>
                      <input
                        type="checkbox"
                        checked={slot.accepts.includes(type)}
                        onChange={(event) =>
                          update({
                            slots: selected.slots.map((item) =>
                              item.id === slot.id
                                ? {
                                    ...item,
                                    accepts: event.target.checked
                                      ? [...item.accepts, type]
                                      : item.accepts.filter(
                                          (value) => value !== type,
                                        ),
                                  }
                                : item,
                            ),
                          })
                        }
                      />
                      {studioElementTypeLabel(type)}
                    </label>
                  ))}
                </div>
              </article>
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function BrandPanel({
  draft,
  setDraft,
}: {
  draft: StudioDocument;
  setDraft: React.Dispatch<React.SetStateAction<StudioDocument>>;
}) {
  const setBrand = (patch: Partial<StudioDocument["brand"]>) =>
    setDraft((current) => ({
      ...current,
      brand: { ...current.brand, ...patch },
    }));
  return (
    <div className="td-workspace-grid">
      <section className="td-card td-card-wide">
        <div className="td-section-title">
          <div>
            <Sparkles size={17} />
            <span>
              <b>品牌资产包</b>
              <small>品牌规则会自动进入每次 AI 修改的上下文</small>
            </span>
          </div>
        </div>
        <div className="td-two-columns">
          <Field label="品牌名称">
            <input
              value={draft.brand.name || ""}
              onChange={(event) => setBrand({ name: event.target.value })}
              placeholder="例如：呈光科技"
            />
          </Field>
          <Field label="品牌语气">
            <input
              value={draft.brand.voice || ""}
              onChange={(event) => setBrand({ voice: event.target.value })}
              placeholder="专业、克制、清晰"
            />
          </Field>
          <Field label="标题字体">
            <input
              value={draft.brand.headingFont || ""}
              onChange={(event) =>
                setBrand({ headingFont: event.target.value })
              }
            />
          </Field>
          <Field label="正文字体">
            <input
              value={draft.brand.bodyFont || ""}
              onChange={(event) => setBrand({ bodyFont: event.target.value })}
            />
          </Field>
          <Field label="偏好色" hint="HEX，以逗号分隔">
            <ColorListDraftInput
              value={draft.brand.preferredColors}
              onCommit={(preferredColors) => setBrand({ preferredColors })}
              ariaLabel="品牌偏好色"
            />
          </Field>
          <Field label="禁用色" hint="HEX，以逗号分隔">
            <ColorListDraftInput
              value={draft.brand.forbiddenColors}
              onCommit={(forbiddenColors) => setBrand({ forbiddenColors })}
              ariaLabel="品牌禁用色"
            />
          </Field>
        </div>
        <Field
          label="品牌规则"
          hint="每行一条，例如“Logo 四周保留 1× 安全距离”"
        >
          <textarea
            rows={8}
            value={draft.brand.rules.join("\n")}
            onChange={(event) =>
              setBrand({
                rules: event.target.value
                  .split("\n")
                  .map((item) => item.trim())
                  .filter(Boolean),
              })
            }
          />
        </Field>
      </section>
    </div>
  );
}

export function TemplateDesigner({
  document,
  onClose,
  onSave,
  onSavePersonalTemplate,
  onDownloadPackage,
}: TemplateDesignerProps) {
  const [draft, setDraft] = useState(() => cloneDocument(document));
  const [baseline, setBaseline] = useState(() => cloneDocument(document));
  const [tab, setTab] = useState<TemplateTab>("theme");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const hasChanges = useMemo(
    () =>
      JSON.stringify(draft.theme) !== JSON.stringify(baseline.theme) ||
      JSON.stringify(draft.brand) !== JSON.stringify(baseline.brand),
    [draft, baseline],
  );
  const tabs: Array<{ id: TemplateTab; label: string; icon: React.ReactNode }> =
    [
      { id: "theme", label: "主题令牌", icon: <Sparkles size={17} /> },
      { id: "layouts", label: "版式", icon: <LayoutTemplate size={17} /> },
      { id: "masters", label: "母版", icon: <Grid3X3 size={17} /> },
      { id: "components", label: "组件", icon: <Box size={17} /> },
      { id: "brand", label: "品牌包", icon: <Shapes size={17} /> },
    ];
  useEffect(() => {
    if (!hasChanges) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasChanges]);
  const requestClose = () => {
    if (
      hasChanges &&
      !window.confirm("模板还有未保存修改。确定放弃这些修改并返回编辑器吗？")
    ) {
      return;
    }
    onClose();
  };
  const save = async () => {
    const savedDocument = {
      ...bindDefaultStudioTokens(draft),
      updatedAt: new Date().toISOString(),
    };
    setSaving(true);
    setSaveError(false);
    let persistent = false;
    try {
      persistent = await onSave(savedDocument, "模板系统已更新");
    } catch {
      persistent = false;
    }
    setSaving(false);
    if (!persistent) {
      setSaveError(true);
      return;
    }
    setBaseline(cloneDocument(savedDocument));
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1800);
  };
  return (
    <main className="template-designer">
      <header className="td-topbar">
        <button className="td-back" onClick={requestClose}>
          <ArrowLeft size={18} />
          返回编辑器
        </button>
        <div>
          <span>模板设计器</span>
          <input
            value={draft.theme.name}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                theme: { ...current.theme, name: event.target.value },
              }))
            }
            aria-label="模板名称"
          />
        </div>
        <div className="td-top-actions">
          <span>
            {saving
              ? "正在保存到设备…"
              : saveError
                ? "未安全保存，请重试"
                : hasChanges
                  ? "有未保存修改"
                  : "所有修改已保存到设备"}
          </span>
          <button
            onClick={() =>
              onSavePersonalTemplate(bindDefaultStudioTokens(draft))
            }
          >
            <Plus size={16} />
            保存为个人模板
          </button>
          <button
            onClick={() => onDownloadPackage(bindDefaultStudioTokens(draft))}
          >
            <Download size={16} />
            下载投稿包
          </button>
          <button
            className="td-save"
            disabled={!hasChanges || saving}
            onClick={() => void save()}
          >
            {saved ? <Check size={17} /> : <Save size={17} />}
            {saving
              ? "正在保存"
              : saved
                ? "已保存"
                : saveError
                  ? "重试保存"
                  : "保存到项目"}
          </button>
        </div>
      </header>
      <nav className="td-tabs" aria-label="模板设置分类">
        {tabs.map((item) => (
          <button
            key={item.id}
            className={tab === item.id ? "active" : ""}
            onClick={() => setTab(item.id)}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </nav>
      <div className="td-content">
        {tab === "theme" ? (
          <ThemePanel draft={draft} setDraft={setDraft} />
        ) : null}
        {tab === "layouts" ? (
          <LayoutPanel draft={draft} setDraft={setDraft} />
        ) : null}
        {tab === "masters" ? (
          <CollectionPanel kind="masters" draft={draft} setDraft={setDraft} />
        ) : null}
        {tab === "components" ? (
          <CollectionPanel
            kind="components"
            draft={draft}
            setDraft={setDraft}
          />
        ) : null}
        {tab === "brand" ? (
          <BrandPanel draft={draft} setDraft={setDraft} />
        ) : null}
      </div>
    </main>
  );
}
