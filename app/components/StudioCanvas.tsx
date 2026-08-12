"use client";

import { Image as ImageIcon, Lock, Table2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type {
  StudioChartElement,
  StudioDocument,
  StudioElement,
  StudioElementStyle,
  StudioFrame,
  StudioSlide,
  StudioTableCell,
  StudioTextStyle,
} from "@/lib/studio-types";
import {
  resolveStudioSlideScene,
  type ResolvedStudioSceneElement,
} from "@/lib/studio-scene";
import { resolveStudioElementTokens } from "@/lib/studio-tokens";
import { resolveStudioImageLayout } from "@/lib/studio-image-layout";

type DragState = {
  elementId: string;
  mode: "move" | "resize";
  startX: number;
  startY: number;
  startFrame: StudioFrame;
  pixelsPerInch: number;
};

export interface StudioCanvasProps {
  document: StudioDocument;
  slide: StudioSlide;
  selectedElementIds: string[];
  zoom: number;
  showGrid: boolean;
  showSafeArea: boolean;
  onSelectElement: (id: string | null, additive?: boolean) => void;
  onCommitFrame: (elementId: string, frame: StudioFrame) => void;
}

function color(value: string | undefined, fallback = "transparent"): string {
  if (!value) return fallback;
  const normalized = value.trim();
  return normalized.startsWith("#") ? normalized : `#${normalized}`;
}

function fillCss(style?: StudioElementStyle): string | undefined {
  const fill = style?.fill;
  if (!fill || fill.type === "none") return undefined;
  if (fill.type === "solid") return color(fill.color, "transparent");
  const stops = fill.gradient?.stops
    .map((stop) => `${color(stop.color)} ${Math.round(stop.offset * 100)}%`)
    .join(", ");
  return stops
    ? `linear-gradient(${fill.gradient?.angle ?? 135}deg, ${stops})`
    : undefined;
}

function textCss(
  style: StudioTextStyle,
  pixelsPerPoint: number,
): React.CSSProperties {
  return {
    color: color(style.color, "#151723"),
    fontFamily: style.fontFamily,
    fontSize: Math.max(4, style.fontSize * pixelsPerPoint),
    fontWeight: style.bold ? 750 : 450,
    fontStyle: style.italic ? "italic" : "normal",
    textDecoration: style.underline ? "underline" : "none",
    letterSpacing: style.letterSpacing
      ? style.letterSpacing * pixelsPerPoint
      : undefined,
    lineHeight: style.lineHeight ?? 1.2,
    textAlign: style.align ?? "left",
    justifyContent:
      style.verticalAlign === "bottom"
        ? "flex-end"
        : style.verticalAlign === "middle"
          ? "center"
          : "flex-start",
  };
}

function elementBoxStyle(
  element: StudioElement,
  frame: StudioFrame,
  pixelsPerInch: number,
): React.CSSProperties {
  const shadow = element.style?.shadow;
  return {
    left: frame.x * pixelsPerInch,
    top: frame.y * pixelsPerInch,
    width: frame.width * pixelsPerInch,
    height: frame.height * pixelsPerInch,
    opacity: element.opacity,
    transform: `rotate(${element.rotation}deg)`,
    zIndex: element.zIndex,
    background: fillCss(element.style),
    border:
      element.style?.stroke && element.style.stroke.width > 0
        ? `${(element.style.stroke.width * pixelsPerInch) / 72}px ${element.style.stroke.dash === "dot" ? "dotted" : element.style.stroke.dash === "dash" ? "dashed" : "solid"} ${color(element.style.stroke.color)}`
        : undefined,
    borderRadius: element.style?.cornerRadius
      ? element.style.cornerRadius * pixelsPerInch
      : undefined,
    boxShadow: shadow
      ? `${shadow.offsetX * pixelsPerInch}px ${shadow.offsetY * pixelsPerInch}px ${shadow.blur * pixelsPerInch}px ${color(shadow.color)}${Math.round(
          shadow.opacity * 255,
        )
          .toString(16)
          .padStart(2, "0")}`
      : undefined,
  };
}

function ChartPreview({ element }: { element: StudioChartElement }) {
  const values = element.series
    .flatMap((series) => series.values)
    .filter(Number.isFinite);
  const max = Math.max(1, ...values.map((value) => Math.abs(value)));
  const first = element.series[0];
  if (!first?.values.length)
    return <div className="studio-empty-element">添加图表数据</div>;
  if (element.chartType === "line" || element.chartType === "area") {
    const points = first.values
      .map((value, index) => {
        const x =
          first.values.length === 1
            ? 50
            : (index / (first.values.length - 1)) * 100;
        const y = 92 - (Math.max(0, value) / max) * 78;
        return `${x},${y}`;
      })
      .join(" ");
    return (
      <div className="studio-chart studio-chart-line">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-label="折线图预览"
        >
          <polyline
            points={points}
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="studio-chart-labels">
          {element.categories.map((item) => (
            <span key={item}>{item}</span>
          ))}
        </div>
      </div>
    );
  }
  if (element.chartType === "pie" || element.chartType === "doughnut") {
    const total =
      first.values.reduce((sum, value) => sum + Math.max(0, value), 0) || 1;
    const palette = [
      "#655ceb",
      "#19b8aa",
      "#ff806e",
      "#f2c94c",
      "#4386e8",
      "#9f75e8",
    ];
    const segments = first.values.map((value, index) => {
      const start = first.values
        .slice(0, index)
        .reduce((sum, item) => sum + (Math.max(0, item) / total) * 360, 0);
      const end = start + (Math.max(0, value) / total) * 360;
      return `${palette[index % palette.length]} ${start}deg ${end}deg`;
    });
    return (
      <div className="studio-chart studio-chart-radial">
        <div
          className={
            element.chartType === "doughnut" ? "studio-doughnut" : "studio-pie"
          }
          style={{ background: `conic-gradient(${segments.join(",")})` }}
        />
        {element.showLegend ? (
          <div className="studio-mini-legend">
            {element.categories.slice(0, 5).map((item, index) => (
              <span key={item}>
                <i style={{ background: palette[index % palette.length] }} />
                {item}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div
      className={`studio-chart studio-chart-bars ${element.chartType === "bar" ? "horizontal" : ""}`}
    >
      {first.values.map((value, index) => (
        <div key={`${element.id}-${index}`} className="studio-chart-bar-wrap">
          <i
            style={
              element.chartType === "bar"
                ? { width: `${Math.max(3, (Math.abs(value) / max) * 100)}%` }
                : { height: `${Math.max(3, (Math.abs(value) / max) * 100)}%` }
            }
          />
          {element.showLabels ? (
            <small>
              {value}
              {element.valueSuffix}
            </small>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function cellValue(value: StudioTableCell | undefined): string {
  return value === undefined ? "" : String(value.value);
}

function ElementContent({
  element,
  pixelsPerInch,
  imageSource,
}: {
  element: StudioElement;
  pixelsPerInch: number;
  imageSource?: string;
}) {
  const pixelsPerPoint = pixelsPerInch / 72;
  switch (element.type) {
    case "text":
      return (
        <div
          className="studio-element-text"
          style={textCss(element.textStyle, pixelsPerPoint)}
        >
          {element.text || "双击或在右侧输入文字"}
        </div>
      );
    case "shape":
      return (
        <div
          className={`studio-shape studio-shape-${element.shape}`}
          style={
            element.textStyle
              ? textCss(element.textStyle, pixelsPerPoint)
              : undefined
          }
        >
          {element.text}
        </div>
      );
    case "metric":
      return (
        <div className="studio-metric">
          <strong style={textCss(element.valueStyle, pixelsPerPoint)}>
            {element.value}
          </strong>
          <span style={textCss(element.labelStyle, pixelsPerPoint)}>
            {element.label}
          </span>
          {element.change ? (
            <small className={`trend-${element.trend || "neutral"}`}>
              {element.change}
            </small>
          ) : null}
        </div>
      );
    case "quote":
      return (
        <div className="studio-quote">
          <span>“</span>
          <blockquote style={textCss(element.quoteStyle, pixelsPerPoint)}>
            {element.quote}
          </blockquote>
          {element.attribution ? (
            <cite
              style={
                element.attributionStyle
                  ? textCss(element.attributionStyle, pixelsPerPoint)
                  : undefined
              }
            >
              — {element.attribution}
            </cite>
          ) : null}
        </div>
      );
    case "chart":
      return <ChartPreview element={element} />;
    case "table":
      return (
        <div className="studio-table-wrap">
          <table>
            <thead>
              {element.headerVisible ? (
                <tr>
                  {element.columns.map((column) => (
                    <th key={column.key}>{column.label}</th>
                  ))}
                </tr>
              ) : null}
            </thead>
            <tbody>
              {element.rows.map((row, index) => (
                <tr key={`${element.id}-${index}`}>
                  {element.columns.map((column) => (
                    <td key={column.key}>{cellValue(row[column.key])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "timeline":
      return (
        <div className={`studio-timeline ${element.direction}`}>
          <div className="studio-timeline-rule" />
          {element.items.map((item) => (
            <div
              className={`studio-timeline-item ${item.status || "future"}`}
              key={item.id}
            >
              <i />
              <b>{item.date || item.label}</b>
              {item.date ? <span>{item.label}</span> : null}
              <small>{item.description}</small>
            </div>
          ))}
        </div>
      );
    case "image": {
      if (!imageSource)
        return (
          <div className="studio-image-placeholder">
            <ImageIcon />
            <b>图片占位</b>
            <span>在属性面板粘贴 URL 或上传</span>
          </div>
        );
      const imageLayout = resolveStudioImageLayout(
        element,
        imageSource,
        element.frame,
      );
      const visibleWidth = Math.max(
        0.02,
        1 - imageLayout.crop.left - imageLayout.crop.right,
      );
      const visibleHeight = Math.max(
        0.02,
        1 - imageLayout.crop.top - imageLayout.crop.bottom,
      );
      return (
        <div className="studio-image-frame">
          <div
            className="studio-image-placement"
            style={{
              left: `${imageLayout.placement.x * 100}%`,
              top: `${imageLayout.placement.y * 100}%`,
              width: `${imageLayout.placement.width * 100}%`,
              height: `${imageLayout.placement.height * 100}%`,
            }}
          >
            {/* Dynamic user-provided images cannot use a build-time image loader. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="studio-image"
              src={imageSource}
              alt={element.altText || ""}
              style={{
                left: `${(-imageLayout.crop.left / visibleWidth) * 100}%`,
                top: `${(-imageLayout.crop.top / visibleHeight) * 100}%`,
                width: `${100 / visibleWidth}%`,
                height: `${100 / visibleHeight}%`,
                objectFit: imageLayout.intrinsic ? "fill" : element.fit,
                objectPosition: `${(element.focalPoint?.x ?? 0.5) * 100}% ${(element.focalPoint?.y ?? 0.5) * 100}%`,
              }}
            />
          </div>
        </div>
      );
    }
    case "icon":
      return (
        <div
          className="studio-icon"
          style={{ color: color(element.color, "currentColor") }}
        >
          <span aria-hidden="true">{element.icon || "✦"}</span>
        </div>
      );
    default:
      return (
        <div className="studio-empty-element">
          <Table2 size={18} />
          未支持的元素
        </div>
      );
  }
}

function snap(value: number): number {
  return Math.round(value * 20) / 20;
}

function frameEquals(a: StudioFrame, b: StudioFrame): boolean {
  return (
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  );
}

export function StudioCanvas({
  document: studioDocument,
  slide,
  selectedElementIds,
  zoom,
  showGrid,
  showSafeArea,
  onSelectElement,
  onCommitFrame,
}: StudioCanvasProps) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [draftFrames, setDraftFrames] = useState<Record<string, StudioFrame>>(
    {},
  );
  const canvasWidth = (960 * zoom) / 100;
  const canvasHeight =
    (canvasWidth * studioDocument.canvas.height) / studioDocument.canvas.width;
  const pixelsPerInch = canvasWidth / studioDocument.canvas.width;

  const scene = useMemo(
    () => resolveStudioSlideScene(studioDocument, slide),
    [slide, studioDocument],
  );

  useEffect(() => {
    if (!drag) return;
    const move = (event: PointerEvent) => {
      const dx = (event.clientX - drag.startX) / drag.pixelsPerInch;
      const dy = (event.clientY - drag.startY) / drag.pixelsPerInch;
      const next =
        drag.mode === "move"
          ? {
              ...drag.startFrame,
              x: snap(drag.startFrame.x + dx),
              y: snap(drag.startFrame.y + dy),
            }
          : {
              ...drag.startFrame,
              width: Math.max(0.25, snap(drag.startFrame.width + dx)),
              height: Math.max(0.2, snap(drag.startFrame.height + dy)),
            };
      setDraftFrames((current) => ({ ...current, [drag.elementId]: next }));
    };
    const finish = () => {
      const next = draftFrames[drag.elementId];
      if (next && !frameEquals(next, drag.startFrame))
        onCommitFrame(drag.elementId, next);
      setDraftFrames((current) => {
        const copy = { ...current };
        delete copy[drag.elementId];
        return copy;
      });
      setDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
    };
  }, [drag, draftFrames, onCommitFrame]);

  const startDrag = (
    event: React.PointerEvent,
    element: StudioElement,
    mode: DragState["mode"],
    effectiveLocked: boolean,
  ) => {
    if (effectiveLocked) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectElement(element.id, event.shiftKey);
    setDrag({
      elementId: element.id,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      startFrame: draftFrames[element.id] ?? element.frame,
      pixelsPerInch,
    });
  };

  const slideBackground =
    scene.background?.type === "solid"
      ? color(
          scene.background.color,
          color(studioDocument.theme.colors.background, "#fff"),
        )
      : color(studioDocument.theme.colors.background, "#fff");

  return (
    <div className="studio-canvas-scroll">
      <div
        className="studio-slide-shadow"
        style={{ width: canvasWidth, height: canvasHeight }}
      >
        <div
          ref={canvasRef}
          className={`studio-slide-surface ${showGrid ? "show-grid" : ""}`}
          style={{
            width: canvasWidth,
            height: canvasHeight,
            background: slideBackground,
            ["--grid-step" as string]: `${0.25 * pixelsPerInch}px`,
          }}
          role="application"
          aria-label={`编辑页面：${slide.name}`}
          onPointerDown={(event) => {
            if (event.currentTarget === event.target) onSelectElement(null);
          }}
        >
          {showSafeArea ? (
            <div
              className="studio-safe-area"
              style={{ inset: 0.45 * pixelsPerInch }}
            >
              <span>安全区</span>
            </div>
          ) : null}
          {scene.elements.map((sceneElement: ResolvedStudioSceneElement) => {
            const element = resolveStudioElementTokens(
              sceneElement.element,
              studioDocument.theme,
            );
            const frame = draftFrames[element.id] ?? element.frame;
            const selected =
              sceneElement.source === "slide" &&
              selectedElementIds.includes(element.id);
            return (
              <div
                key={`${sceneElement.source}:${element.id}`}
                className={`studio-canvas-element ${selected ? "selected" : ""} ${sceneElement.effectiveLocked ? "locked" : ""} ${sceneElement.source === "master" ? "master-element" : ""}`}
                style={elementBoxStyle(element, frame, pixelsPerInch)}
                onPointerDown={(event) =>
                  startDrag(
                    event,
                    element,
                    "move",
                    sceneElement.effectiveLocked,
                  )
                }
                onClick={(event) => {
                  event.stopPropagation();
                  if (sceneElement.source === "slide") {
                    onSelectElement(element.id, event.shiftKey);
                  }
                }}
                onKeyDown={(event) => {
                  if (
                    sceneElement.source === "slide" &&
                    (event.key === "Enter" || event.key === " ")
                  ) {
                    event.preventDefault();
                    onSelectElement(element.id, event.shiftKey);
                  }
                }}
                role="button"
                tabIndex={0}
                aria-label={`${element.name}，${element.type}`}
              >
                <ElementContent
                  element={element}
                  pixelsPerInch={pixelsPerInch}
                  imageSource={
                    element.type === "image"
                      ? element.source ||
                        studioDocument.assets.find(
                          (asset) => asset.id === element.assetId,
                        )?.source
                      : undefined
                  }
                />
                {selected ? (
                  <>
                    <span className="studio-selection-name">
                      {element.name}
                    </span>
                    {sceneElement.effectiveLocked ? (
                      <span className="studio-lock-indicator">
                        <Lock size={11} />
                      </span>
                    ) : (
                      <button
                        className="studio-resize-handle"
                        onPointerDown={(event) =>
                          startDrag(
                            event,
                            element,
                            "resize",
                            sceneElement.effectiveLocked,
                          )
                        }
                        aria-label="调整大小"
                      />
                    )}
                  </>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
