"use client";

import { Image as ImageIcon, Lock, RotateCw, Table2 } from "lucide-react";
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
import {
  resizeStudioBounds,
  rotateStudioFrames,
  scaleStudioFrames,
  snapStudioBounds,
  studioFramesInMarquee,
  studioGroupMemberIds,
  studioSelectionBounds,
  translateStudioFrames,
  type StudioGuide,
  type StudioResizeHandle,
} from "@/lib/studio-interactions";
import {
  normalizeStudioElementEntrance,
  studioMotionOffset,
} from "@/lib/studio-motion";

type DragState = {
  elementIds: string[];
  mode: "move" | "resize" | "rotate";
  handle?: StudioResizeHandle;
  startX: number;
  startY: number;
  startFrames: Record<string, StudioFrame>;
  startRotations: Record<string, number>;
  startBounds: StudioFrame;
  startAngle?: number;
  pixelsPerInch: number;
};

type MarqueeState = {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  additive: boolean;
  canvasLeft: number;
  canvasTop: number;
};

export interface StudioCanvasProps {
  document: StudioDocument;
  slide: StudioSlide;
  selectedElementIds: string[];
  zoom: number;
  showGrid: boolean;
  showSafeArea: boolean;
  onSelectElements: (ids: string[], additive?: boolean) => void;
  onCommitTransforms: (
    changes: Record<string, { frame?: StudioFrame; rotation?: number }>,
  ) => void;
  onCommitText: (elementId: string, text: string) => void;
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
  const shape = element.type === "shape" ? element.shape : undefined;
  const clippedShape =
    shape === "arrow"
      ? "polygon(0 24%, 68% 24%, 68% 0, 100% 50%, 68% 100%, 68% 76%, 0 76%)"
      : shape === "triangle"
        ? "polygon(50% 0, 100% 100%, 0 100%)"
        : shape === "hexagon"
          ? "polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%)"
          : undefined;
  const isLine = shape === "line";
  return {
    left: frame.x * pixelsPerInch,
    top: frame.y * pixelsPerInch,
    width: frame.width * pixelsPerInch,
    height: frame.height * pixelsPerInch,
    opacity: element.opacity,
    transform: `rotate(${element.rotation}deg)`,
    zIndex: element.zIndex,
    background: isLine ? "transparent" : fillCss(element.style),
    border:
      !isLine && !clippedShape && element.style?.stroke && element.style.stroke.width > 0
        ? `${(element.style.stroke.width * pixelsPerInch) / 72}px ${element.style.stroke.dash === "dot" ? "dotted" : element.style.stroke.dash === "dash" ? "dashed" : "solid"} ${color(element.style.stroke.color)}`
        : undefined,
    borderRadius:
      shape === "ellipse"
        ? "50%"
        : element.style?.cornerRadius
          ? element.style.cornerRadius * pixelsPerInch
          : undefined,
    clipPath: clippedShape,
    ["--studio-shape-stroke" as string]: color(
      element.style?.stroke?.color,
      "#151723",
    ),
    ["--studio-shape-stroke-width" as string]: `${Math.max(
      1,
      ((element.style?.stroke?.width ?? 1.5) * pixelsPerInch) / 72,
    )}px`,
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
  const palette = [
    "#655ceb",
    "#19b8aa",
    "#ff806e",
    "#f2c94c",
    "#4386e8",
    "#9f75e8",
  ];
  const first = element.series[0];
  if (!first?.values.length)
    return <div className="studio-empty-element">添加图表数据</div>;
  if (element.chartType === "line" || element.chartType === "area") {
    return (
      <div className="studio-chart studio-chart-line">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-label="折线图预览"
        >
          {element.series.map((series, seriesIndex) => (
            <polyline
              key={`${element.id}-series-${seriesIndex}`}
              points={series.values
                .map((value, index) => {
                  const x =
                    series.values.length === 1
                      ? 50
                      : (index / (series.values.length - 1)) * 100;
                  const y = 92 - (Math.max(0, value) / max) * 78;
                  return `${x},${y}`;
                })
                .join(" ")}
              fill={
                element.chartType === "area"
                  ? color(series.color, palette[seriesIndex % palette.length])
                  : "none"
              }
              fillOpacity={element.chartType === "area" ? 0.12 : undefined}
              stroke={color(
                series.color,
                palette[seriesIndex % palette.length],
              )}
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          ))}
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
      {element.categories.map((category, categoryIndex) => (
        <div key={`${element.id}-${category}`} className="studio-chart-bar-wrap">
          <span className="studio-chart-bar-series">
            {element.series.map((series, seriesIndex) => {
              const value = series.values[categoryIndex] ?? 0;
              return (
                <i
                  key={`${series.name}-${seriesIndex}`}
                  title={`${series.name}: ${value}${element.valueSuffix ?? ""}`}
                  style={{
                    background: color(
                      series.color,
                      palette[seriesIndex % palette.length],
                    ),
                    ...(element.chartType === "bar"
                      ? {
                          width: `${Math.max(3, (Math.abs(value) / max) * 100)}%`,
                          height: `${Math.max(3, 84 / element.series.length)}%`,
                        }
                      : {
                          height: `${Math.max(3, (Math.abs(value) / max) * 100)}%`,
                          width: `${Math.max(3, 84 / element.series.length)}%`,
                        }),
                  }}
                />
              );
            })}
          </span>
          {element.showLabels ? <small>{category}</small> : null}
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
          {element.runs?.length &&
          element.runs.map((run) => run.text).join("") === element.text
            ? element.runs.map((run, index) => (
                <span
                  key={`${element.id}-run-${index}`}
                  style={
                    run.style
                      ? textCss(
                          { ...element.textStyle, ...run.style },
                          pixelsPerPoint,
                        )
                      : undefined
                  }
                >
                  {run.text}
                </span>
              ))
            : element.text || "双击或在右侧输入文字"}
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
          <table className={element.striped ? "striped" : undefined}>
            <colgroup>
              {element.columns.map((column) => (
                <col
                  key={column.key}
                  style={column.width ? { width: column.width } : undefined}
                />
              ))}
            </colgroup>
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
                  {element.columns.map((column) => {
                    const cell = row[column.key];
                    const style = cell?.style;
                    return (
                      <td
                        key={column.key}
                        style={
                          style
                            ? {
                                color: style.color
                                  ? color(style.color)
                                  : undefined,
                                background: style.fill
                                  ? color(style.fill)
                                  : undefined,
                                fontFamily: style.fontFamily,
                                fontSize: style.fontSize
                                  ? Math.max(
                                      4,
                                      style.fontSize * pixelsPerPoint,
                                    )
                                  : undefined,
                                fontWeight: style.bold ? 750 : undefined,
                                fontStyle: style.italic ? "italic" : undefined,
                                textDecoration: style.underline
                                  ? "underline"
                                  : undefined,
                                textAlign: style.align,
                                verticalAlign: style.verticalAlign,
                              }
                            : undefined
                        }
                      >
                        {cellValue(cell)}
                      </td>
                    );
                  })}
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

function InlineTextEditor({
  name,
  value,
  style,
  onChange,
  onCommit,
  onCancel,
}: {
  name: string;
  value: string;
  style?: React.CSSProperties;
  onChange: (value: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const finishedRef = useRef(false);
  const commitOnce = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onCommit();
  };
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.setSelectionRange(value.length, value.length);
    // Focus only once when entering inline-edit mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <textarea
      ref={inputRef}
      className="studio-inline-text-editor"
      aria-label={`编辑文字：${name}`}
      value={value}
      style={style}
      onPointerDown={(event) => event.stopPropagation()}
      onChange={(event) => onChange(event.target.value)}
      onBlur={commitOnce}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          finishedRef.current = true;
          onCancel();
        } else if (
          (event.ctrlKey || event.metaKey) &&
          event.key === "Enter"
        ) {
          event.preventDefault();
          commitOnce();
        }
      }}
    />
  );
}

function frameEquals(a: StudioFrame, b: StudioFrame): boolean {
  return (
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  );
}

/** Static slide preview built from the exact resolved scene used by the canvas. */
export function StudioCanvasThumbnail({
  document: studioDocument,
  slide,
}: {
  document: StudioDocument;
  slide: StudioSlide;
}) {
  const scene = resolveStudioSlideScene(studioDocument, slide);
  const pixelsPerInch = 160 / studioDocument.canvas.width;
  const background =
    scene.background?.type === "solid"
      ? color(scene.background.color, color(studioDocument.theme.colors.background, "#fff"))
      : color(studioDocument.theme.colors.background, "#fff");
  return (
    <div
      className="studio-static-thumbnail"
      style={{
        aspectRatio: `${studioDocument.canvas.width}/${studioDocument.canvas.height}`,
        background,
      }}
      aria-hidden="true"
    >
      {scene.elements.map((sceneElement) => {
        if (!sceneElement.effectiveVisible) return null;
        const element = resolveStudioElementTokens(
          sceneElement.element,
          studioDocument.theme,
        );
        return (
          <div
            key={`${sceneElement.source}:${element.id}`}
            className="studio-static-thumbnail-element"
            style={{
              ...elementBoxStyle(element, element.frame, pixelsPerInch),
              left: `${(element.frame.x / studioDocument.canvas.width) * 100}%`,
              top: `${(element.frame.y / studioDocument.canvas.height) * 100}%`,
              width: `${(element.frame.width / studioDocument.canvas.width) * 100}%`,
              height: `${(element.frame.height / studioDocument.canvas.height) * 100}%`,
            }}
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
          </div>
        );
      })}
    </div>
  );
}

/** Responsive, non-editing slide renderer used by the slideshow player. It
 * shares the exact scene/token/image renderer with the editor canvas. */
export function StudioSlidePreview({
  document: studioDocument,
  slide,
  motionRunKey,
}: {
  document: StudioDocument;
  slide: StudioSlide;
  motionRunKey: string | number;
}) {
  const previewRef = useRef<HTMLDivElement>(null);
  const [previewWidth, setPreviewWidth] = useState(960);
  const [enteredMotionKey, setEnteredMotionKey] = useState<
    string | number | null
  >(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const scene = useMemo(
    () => resolveStudioSlideScene(studioDocument, slide),
    [slide, studioDocument],
  );

  useEffect(() => {
    const preview = previewRef.current;
    if (!preview || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width > 0) setPreviewWidth(entry.contentRect.width);
    });
    observer.observe(preview);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(Boolean(media?.matches));
    update();
    media?.addEventListener?.("change", update);
    return () => media?.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() =>
        setEnteredMotionKey(motionRunKey),
      );
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame) window.cancelAnimationFrame(secondFrame);
    };
  }, [motionRunKey, reducedMotion]);

  const entered = reducedMotion || enteredMotionKey === motionRunKey;

  const pixelsPerInch = previewWidth / studioDocument.canvas.width;
  const background =
    scene.background?.type === "solid"
      ? color(
          scene.background.color,
          color(studioDocument.theme.colors.background, "#fff"),
        )
      : color(studioDocument.theme.colors.background, "#fff");
  return (
    <div
      ref={previewRef}
      className="studio-playback-slide-preview"
      style={{
        position: "relative",
        width: "100%",
        aspectRatio: `${studioDocument.canvas.width}/${studioDocument.canvas.height}`,
        overflow: "hidden",
        background,
      }}
      role="img"
      aria-label={`放映页面：${slide.name}`}
    >
      {scene.elements.map((sceneElement) => {
        if (!sceneElement.effectiveVisible) return null;
        const element = resolveStudioElementTokens(
          sceneElement.element,
          studioDocument.theme,
        );
        const entrance = normalizeStudioElementEntrance(element.entrance);
        const entranceEnabled =
          sceneElement.source === "slide" &&
          entrance.type !== "none" &&
          !reducedMotion;
        const offset = studioMotionOffset(entrance.direction);
        const initialTransform =
          entrance.type === "float-in"
            ? `translate(${offset.x}px, ${offset.y}px) rotate(${element.rotation}deg)`
            : `rotate(${element.rotation}deg)`;
        const transition = entranceEnabled
          ? entrance.type === "appear"
            ? `opacity 1ms step-end ${entrance.delayMs}ms`
            : `opacity ${entrance.durationMs}ms ease ${entrance.delayMs}ms, transform ${entrance.durationMs}ms cubic-bezier(.22,.78,.26,1) ${entrance.delayMs}ms`
          : undefined;
        return (
          <div
            key={`${motionRunKey}:${sceneElement.source}:${element.id}`}
            className={`studio-playback-element studio-motion-${entrance.type}`}
            style={{
              ...elementBoxStyle(element, element.frame, pixelsPerInch),
              transition,
              opacity:
                entranceEnabled && !entered ? 0 : Math.max(0, element.opacity),
              transform:
                entranceEnabled && !entered
                  ? initialTransform
                  : `rotate(${element.rotation}deg)`,
              pointerEvents: "none",
            }}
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
          </div>
        );
      })}
    </div>
  );
}

export function StudioCanvas({
  document: studioDocument,
  slide,
  selectedElementIds,
  zoom,
  showGrid,
  showSafeArea,
  onSelectElements,
  onCommitTransforms,
  onCommitText,
}: StudioCanvasProps) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [draftFrames, setDraftFrames] = useState<Record<string, StudioFrame>>(
    {},
  );
  const [draftRotations, setDraftRotations] = useState<Record<string, number>>(
    {},
  );
  const draftFramesRef = useRef<Record<string, StudioFrame>>({});
  const draftRotationsRef = useRef<Record<string, number>>({});
  const [guides, setGuides] = useState<StudioGuide[]>([]);
  const [marquee, setMarquee] = useState<MarqueeState | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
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
      if (drag.mode === "move") {
        let next = translateStudioFrames(
          drag.startFrames,
          { x: dx, y: dy },
          studioDocument.canvas,
        );
        const bounds = studioSelectionBounds(
          Object.values(next).map((frame) => ({ frame })),
        );
        if (bounds && !event.altKey) {
          const selected = new Set(drag.elementIds);
          const others = scene.elements
            .filter(
              (entry) =>
                entry.source === "slide" &&
                !selected.has(entry.element.id) &&
                entry.effectiveVisible,
            )
            .map((entry) => entry.element.frame);
          const snapped = snapStudioBounds(
            bounds,
            others,
            studioDocument.canvas,
            7 / drag.pixelsPerInch,
          );
          next = translateStudioFrames(next, snapped.delta, studioDocument.canvas);
          setGuides(snapped.guides);
        } else setGuides([]);
        draftFramesRef.current = next;
        setDraftFrames(next);
      } else if (drag.mode === "resize" && drag.handle) {
        const bounds = resizeStudioBounds(
          drag.startBounds,
          drag.handle,
          { x: dx, y: dy },
          { lockAspect: event.shiftKey, fromCenter: event.altKey },
        );
        const next = scaleStudioFrames(
          drag.startFrames,
          drag.startBounds,
          bounds,
        );
        draftFramesRef.current = next;
        setDraftFrames(next);
      } else if (drag.mode === "rotate") {
        const center = {
          x: drag.startBounds.x + drag.startBounds.width / 2,
          y: drag.startBounds.y + drag.startBounds.height / 2,
        };
        const current = Math.atan2(
          event.clientY - (canvasRef.current?.getBoundingClientRect().top ?? 0) -
            center.y * drag.pixelsPerInch,
          event.clientX - (canvasRef.current?.getBoundingClientRect().left ?? 0) -
            center.x * drag.pixelsPerInch,
        );
        let delta = ((current - (drag.startAngle ?? current)) * 180) / Math.PI;
        if (event.shiftKey) delta = Math.round(delta / 15) * 15;
        const nextFrames = rotateStudioFrames(
          drag.startFrames,
          drag.startBounds,
          delta,
        );
        const nextRotations = Object.fromEntries(
          drag.elementIds.map((id) => [
            id,
            (drag.startRotations[id] ?? 0) + delta,
          ]),
        );
        draftFramesRef.current = nextFrames;
        draftRotationsRef.current = nextRotations;
        setDraftFrames(nextFrames);
        setDraftRotations(nextRotations);
      }
    };
    const finish = () => {
      const changes = Object.fromEntries(
        drag.elementIds.flatMap((id) => {
          const frame = draftFramesRef.current[id];
          const rotation = draftRotationsRef.current[id];
          const changedFrame = frame && !frameEquals(frame, drag.startFrames[id]);
          const changedRotation =
            rotation !== undefined && rotation !== drag.startRotations[id];
          return changedFrame || changedRotation
            ? [[id, { ...(changedFrame ? { frame } : {}), ...(changedRotation ? { rotation } : {}) }]]
            : [];
        }),
      );
      if (Object.keys(changes).length) onCommitTransforms(changes);
      draftFramesRef.current = {};
      draftRotationsRef.current = {};
      setDraftFrames({});
      setDraftRotations({});
      setGuides([]);
      setDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
    };
  }, [drag, onCommitTransforms, scene.elements, studioDocument.canvas]);

  useEffect(() => {
    if (!marquee) return;
    const move = (event: PointerEvent) =>
      setMarquee((current) =>
        current
          ? { ...current, currentX: event.clientX, currentY: event.clientY }
          : current,
      );
    const finish = (event: PointerEvent) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (rect) {
        const left = Math.min(marquee.startX, event.clientX) - rect.left;
        const top = Math.min(marquee.startY, event.clientY) - rect.top;
        const width = Math.abs(event.clientX - marquee.startX);
        const height = Math.abs(event.clientY - marquee.startY);
        const ids = studioFramesInMarquee(
          scene.elements
            .filter(
              (entry) => entry.source === "slide" && !entry.effectiveLocked,
            )
            .map((entry) => entry.element),
          {
            x: left / pixelsPerInch,
            y: top / pixelsPerInch,
            width: width / pixelsPerInch,
            height: height / pixelsPerInch,
          },
        );
        onSelectElements(ids, marquee.additive);
      }
      setMarquee(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish, { once: true });
    window.addEventListener("pointercancel", finish, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [marquee, onSelectElements, pixelsPerInch, scene.elements]);

  const startDrag = (
    event: React.PointerEvent,
    element: StudioElement,
    mode: DragState["mode"],
    effectiveLocked: boolean,
    handle?: StudioResizeHandle,
  ) => {
    if (effectiveLocked) return;
    event.preventDefault();
    event.stopPropagation();
    const elementIds = selectedElementIds.includes(element.id)
      ? selectedElementIds
      : studioGroupMemberIds(studioDocument, slide.id, element.id);
    if (!selectedElementIds.includes(element.id))
      onSelectElements([element.id], event.shiftKey);
    const selected = scene.elements
      .filter(
        (entry) =>
          entry.source === "slide" &&
          elementIds.includes(entry.element.id) &&
          !entry.effectiveLocked,
      )
      .map((entry) => entry.element);
    const startFrames = Object.fromEntries(
      selected.map((item) => [item.id, draftFrames[item.id] ?? item.frame]),
    );
    const startBounds = studioSelectionBounds(
      Object.values(startFrames).map((frame) => ({ frame })),
    );
    if (!startBounds) return;
    const rect = canvasRef.current?.getBoundingClientRect();
    const centerX = (rect?.left ?? 0) +
      (startBounds.x + startBounds.width / 2) * pixelsPerInch;
    const centerY = (rect?.top ?? 0) +
      (startBounds.y + startBounds.height / 2) * pixelsPerInch;
    setDrag({
      elementIds: Object.keys(startFrames),
      mode,
      handle,
      startX: event.clientX,
      startY: event.clientY,
      startFrames,
      startRotations: Object.fromEntries(
        selected.map((item) => [item.id, item.rotation]),
      ),
      startBounds,
      startAngle:
        mode === "rotate"
          ? Math.atan2(event.clientY - centerY, event.clientX - centerX)
          : undefined,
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
  const selectedSceneElements = scene.elements.filter(
    (entry) =>
      entry.source === "slide" &&
      selectedElementIds.includes(entry.element.id) &&
      !entry.effectiveLocked,
  );
  const selectionBounds = studioSelectionBounds(
    selectedSceneElements.map((entry) => ({
      frame: draftFrames[entry.element.id] ?? entry.element.frame,
    })),
  );
  const selectionAnchor = selectedSceneElements[0];
  const marqueeStyle = marquee
    ? {
        left:
          Math.min(marquee.startX, marquee.currentX) -
          marquee.canvasLeft,
        top:
          Math.min(marquee.startY, marquee.currentY) -
          marquee.canvasTop,
        width: Math.abs(marquee.currentX - marquee.startX),
        height: Math.abs(marquee.currentY - marquee.startY),
      }
    : undefined;

  const finishInlineEdit = () => {
    if (!editingTextId) return;
    const original = scene.elements.find(
      (entry) => entry.element.id === editingTextId,
    )?.element;
    const originalText =
      original?.type === "text" || original?.type === "shape"
        ? original.text ?? ""
        : "";
    if (editingText !== originalText) onCommitText(editingTextId, editingText);
    setEditingTextId(null);
  };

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
            if (event.currentTarget !== event.target) return;
            event.preventDefault();
            setEditingTextId(null);
            setMarquee({
              startX: event.clientX,
              startY: event.clientY,
              currentX: event.clientX,
              currentY: event.clientY,
              additive: event.shiftKey || event.ctrlKey || event.metaKey,
              canvasLeft: event.currentTarget.getBoundingClientRect().left,
              canvasTop: event.currentTarget.getBoundingClientRect().top,
            });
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
            const renderedElement =
              draftRotations[element.id] === undefined
                ? element
                : { ...element, rotation: draftRotations[element.id] };
            const selected =
              sceneElement.source === "slide" &&
              selectedElementIds.includes(element.id);
            return (
              <div
                key={`${sceneElement.source}:${element.id}`}
                className={`studio-canvas-element ${selected ? "selected" : ""} ${sceneElement.effectiveLocked ? "locked" : ""} ${sceneElement.source === "master" ? "master-element" : ""}`}
                style={elementBoxStyle(renderedElement, frame, pixelsPerInch)}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  if (editingTextId === element.id) return;
                  if (sceneElement.source !== "slide") return;
                  if (event.shiftKey || event.ctrlKey || event.metaKey) {
                    event.preventDefault();
                    onSelectElements([element.id], true);
                    return;
                  }
                  startDrag(
                    event,
                    element,
                    "move",
                    sceneElement.effectiveLocked,
                  );
                }}
                onDoubleClick={(event) => {
                  if (
                    sceneElement.source !== "slide" ||
                    sceneElement.effectiveLocked ||
                    (element.type !== "text" && element.type !== "shape")
                  )
                    return;
                  event.preventDefault();
                  event.stopPropagation();
                  onSelectElements([element.id]);
                  setEditingTextId(element.id);
                  setEditingText(element.text ?? "");
                }}
                onKeyDown={(event) => {
                  if (
                    sceneElement.source === "slide" &&
                    (event.key === "Enter" || event.key === " ")
                  ) {
                    event.preventDefault();
                    onSelectElements([element.id], event.shiftKey);
                  }
                }}
                role={sceneElement.source === "slide" ? "button" : undefined}
                tabIndex={sceneElement.source === "slide" ? 0 : -1}
                aria-selected={selected || undefined}
                aria-label={`${element.name}，${element.type}`}
              >
                {editingTextId === element.id &&
                (element.type === "text" || element.type === "shape") ? (
                  <InlineTextEditor
                    name={element.name}
                    value={editingText}
                    style={
                      element.type === "text"
                        ? textCss(element.textStyle, pixelsPerInch / 72)
                        : element.textStyle
                          ? textCss(element.textStyle, pixelsPerInch / 72)
                          : undefined
                    }
                    onChange={setEditingText}
                    onCommit={finishInlineEdit}
                    onCancel={() => setEditingTextId(null)}
                  />
                ) : (
                  <ElementContent
                    element={renderedElement}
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
                )}
                {selected ? (
                  <>
                    <span className="studio-selection-name">
                      {element.name}
                    </span>
                    {sceneElement.effectiveLocked ? (
                      <span className="studio-lock-indicator">
                        <Lock size={11} />
                      </span>
                    ) : null}
                  </>
                ) : null}
              </div>
            );
          })}
          {guides.map((guide, index) => (
            <span
              key={`${guide.axis}-${guide.position}-${index}`}
              className={`studio-smart-guide ${guide.axis}`}
              style={
                guide.axis === "x"
                  ? { left: guide.position * pixelsPerInch }
                  : { top: guide.position * pixelsPerInch }
              }
            />
          ))}
          {selectionBounds && selectionAnchor ? (
            <div
              className="studio-selection-bounds"
              style={{
                left: selectionBounds.x * pixelsPerInch,
                top: selectionBounds.y * pixelsPerInch,
                width: selectionBounds.width * pixelsPerInch,
                height: selectionBounds.height * pixelsPerInch,
              }}
              aria-label={`已选择 ${selectedSceneElements.length} 个元素`}
            >
              <button
                className="studio-rotate-handle"
                aria-label="旋转所选元素"
                onPointerDown={(event) =>
                  startDrag(
                    event,
                    selectionAnchor.element,
                    "rotate",
                    false,
                  )
                }
              >
                <RotateCw size={13} />
              </button>
              {(["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const).map(
                (handle) => (
                  <button
                    key={handle}
                    className={`studio-transform-handle handle-${handle}`}
                    aria-label={`从 ${handle} 方向缩放所选元素`}
                    onPointerDown={(event) =>
                      startDrag(
                        event,
                        selectionAnchor.element,
                        "resize",
                        false,
                        handle,
                      )
                    }
                  />
                ),
              )}
            </div>
          ) : null}
          {marqueeStyle ? (
            <div className="studio-selection-marquee" style={marqueeStyle} />
          ) : null}
        </div>
      </div>
    </div>
  );
}
