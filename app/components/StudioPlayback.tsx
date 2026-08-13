"use client";

import {
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minimize,
  NotebookText,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  advanceStudioPlaybackIndex,
  normalizeStudioSlideTransition,
  studioPlaybackAspect,
  studioPlaybackIndex,
  studioPlaybackSlides,
  studioTransitionPreviewStyle,
} from "@/lib/studio-motion";
import type { StudioDocument } from "@/lib/studio-types";
import { StudioCanvasThumbnail, StudioSlidePreview } from "./StudioCanvas";

export interface StudioPlaybackOverlayProps {
  document: StudioDocument;
  initialSlideId?: string;
  onClose: () => void;
  onNavigate?: (slideId: string) => void;
}

/** Full-stage Studio Web player. It intentionally previews motion without
 * claiming that the current editable PPTX exporter writes native timelines. */
export function StudioPlaybackOverlay({
  document,
  initialSlideId,
  onClose,
  onNavigate,
}: StudioPlaybackOverlayProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const swipeStartRef = useRef<{
    x: number;
    y: number;
    pointerId: number;
  } | null>(null);
  const slides = useMemo(() => studioPlaybackSlides(document), [document]);
  const canAutoAdvance =
    slides.length > 1 || (slides.length === 1 && document.playback.loop);
  const [index, setIndex] = useState(() =>
    studioPlaybackIndex(slides, initialSlideId),
  );
  const [playing, setPlaying] = useState(
    document.playback.autoAdvance && canAutoAdvance,
  );
  const [showNotes, setShowNotes] = useState(
    document.playback.showSpeakerNotes,
  );
  const [fullscreen, setFullscreen] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [motionRun, setMotionRun] = useState(0);
  const [transitionReadyKey, setTransitionReadyKey] = useState<string | null>(
    null,
  );
  const safeIndex = Math.min(index, Math.max(0, slides.length - 1));
  const activeSlide = slides[safeIndex];

  useEffect(() => {
    const previousOverflow = globalThis.document.body?.style.overflow;
    if (globalThis.document.body)
      globalThis.document.body.style.overflow = "hidden";
    rootRef.current?.focus();
    return () => {
      if (globalThis.document.body)
        globalThis.document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(Boolean(media?.matches));
    update();
    media?.addEventListener?.("change", update);
    return () => media?.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    const readyKey = `${activeSlide?.id ?? "none"}:${motionRun}`;
    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() =>
        setTransitionReadyKey(readyKey),
      );
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame) window.cancelAnimationFrame(secondFrame);
    };
  }, [activeSlide?.id, motionRun]);

  const navigate = useCallback(
    (delta: -1 | 1) => {
      setIndex((current) => {
        const next = advanceStudioPlaybackIndex(
          current,
          slides.length,
          delta,
          document.playback.loop,
        );
        const nextSlide = slides[next];
        if (nextSlide) onNavigate?.(nextSlide.id);
        if (
          delta === 1 &&
          current === slides.length - 1 &&
          !document.playback.loop
        ) {
          setPlaying(false);
        }
        return next;
      });
      setMotionRun((value) => value + 1);
    },
    [document.playback.loop, onNavigate, slides],
  );

  const goTo = useCallback(
    (nextIndex: number) => {
      setIndex(nextIndex);
      setMotionRun((value) => value + 1);
      const nextSlide = slides[nextIndex];
      if (nextSlide) onNavigate?.(nextSlide.id);
    },
    [onNavigate, slides],
  );

  useEffect(() => {
    if (!playing || !canAutoAdvance) return;
    const timer = window.setTimeout(
      () => navigate(1),
      Math.max(1, document.playback.autoAdvanceSeconds) * 1_000,
    );
    return () => window.clearTimeout(timer);
  }, [
    activeSlide?.id,
    canAutoAdvance,
    document.playback.autoAdvanceSeconds,
    motionRun,
    navigate,
    playing,
  ]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (globalThis.document.fullscreenElement)
          void globalThis.document.exitFullscreen();
        else onClose();
      } else if (["ArrowRight", "PageDown"].includes(event.key)) {
        event.preventDefault();
        navigate(1);
      } else if (["ArrowLeft", "PageUp"].includes(event.key)) {
        event.preventDefault();
        navigate(-1);
      } else if (event.key === "Home") {
        event.preventDefault();
        goTo(0);
      } else if (event.key === "End") {
        event.preventDefault();
        goTo(Math.max(0, slides.length - 1));
      } else if (event.key === " ") {
        event.preventDefault();
        if (canAutoAdvance) setPlaying((value) => !value);
      } else if (event.key.toLowerCase() === "n") {
        setShowNotes((value) => !value);
      } else if (event.key.toLowerCase() === "r") {
        setMotionRun((value) => value + 1);
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [canAutoAdvance, goTo, navigate, onClose, slides.length]);

  useEffect(() => {
    const update = () => setFullscreen(Boolean(globalThis.document.fullscreenElement));
    globalThis.document.addEventListener("fullscreenchange", update);
    return () => globalThis.document.removeEventListener("fullscreenchange", update);
  }, []);

  const toggleFullscreen = async () => {
    if (globalThis.document.fullscreenElement) {
      await globalThis.document.exitFullscreen().catch(() => undefined);
    } else {
      await rootRef.current?.requestFullscreen?.().catch(() => undefined);
    }
  };

  if (!activeSlide)
    return (
      <div
        ref={rootRef}
        className="studio-playback-overlay"
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-label={`放映：${document.title}`}
      >
        <header className="studio-playback-header">
          <div>
            <b>{document.title}</b>
            <span>没有可放映页面</span>
          </div>
          <div className="studio-playback-header-actions">
            <button onClick={onClose} aria-label="退出放映">
              <X size={19} />
            </button>
          </div>
        </header>
        <div
          className="studio-playback-stage"
          style={{ gridRow: "2 / 4", padding: 24, textAlign: "center" }}
        >
          <div>
            <b>所有页面都已设为隐藏</b>
            <p>请退出放映并取消至少一页的“放映时隐藏此页”。</p>
          </div>
        </div>
        <div className="studio-playback-boundary">
          隐藏页面不会在 Studio Web 放映中泄露或自动显示。
        </div>
      </div>
    );
  const transitionReady =
    transitionReadyKey === `${activeSlide.id}:${motionRun}`;
  const transition = normalizeStudioSlideTransition(activeSlide.transition);
  const playbackAspect = studioPlaybackAspect(document.canvas);
  const motionStyle = studioTransitionPreviewStyle(
    transition,
    transitionReady,
    reducedMotion,
  );
  const transitionStyle: CSSProperties = {
    ["--studio-playback-aspect" as string]: playbackAspect.cssAspectRatio,
    width: playbackAspect.cssConstrainedWidth,
    aspectRatio: playbackAspect.cssAspectRatio,
    ...motionStyle,
  };

  return (
    <div
      ref={rootRef}
      className="studio-playback-overlay"
      role="dialog"
      tabIndex={-1}
      aria-modal="true"
      aria-label={`放映：${document.title}`}
    >
      <header className="studio-playback-header">
        <div>
          <b>{document.title}</b>
          <span>{activeSlide.name}</span>
        </div>
        <div className="studio-playback-header-actions">
          <button
            className={showNotes ? "active" : ""}
            onClick={() => setShowNotes((value) => !value)}
            title="显示或隐藏讲者备注（N）"
            aria-label="显示或隐藏讲者备注"
          >
            <NotebookText size={18} />
          </button>
          <button
            onClick={() => setMotionRun((value) => value + 1)}
            title="重播当前页动态效果（R）"
            aria-label="重播当前页动态效果"
          >
            <RotateCcw size={18} />
          </button>
          <button
            onClick={() => void toggleFullscreen()}
            title={fullscreen ? "退出全屏" : "进入全屏"}
            aria-label={fullscreen ? "退出全屏" : "进入全屏"}
          >
            {fullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
          </button>
          <button onClick={onClose} title="退出放映（Esc）" aria-label="退出放映">
            <X size={19} />
          </button>
        </div>
      </header>

      <div className={`studio-playback-body ${showNotes ? "with-notes" : ""}`}>
        <button
          className="studio-playback-nav previous"
          onClick={() => navigate(-1)}
          disabled={!document.playback.loop && safeIndex === 0}
          aria-label="上一页"
        >
          <ChevronLeft size={28} />
        </button>
        <div
          className="studio-playback-stage"
          aria-live="polite"
          style={{ touchAction: "pan-y" }}
          onPointerDown={(event) => {
            swipeStartRef.current = {
              x: event.clientX,
              y: event.clientY,
              pointerId: event.pointerId,
            };
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerUp={(event) => {
            const start = swipeStartRef.current;
            swipeStartRef.current = null;
            if (!start || start.pointerId !== event.pointerId) return;
            if (event.currentTarget.hasPointerCapture?.(event.pointerId))
              event.currentTarget.releasePointerCapture?.(event.pointerId);
            const dx = event.clientX - start.x;
            const dy = event.clientY - start.y;
            if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.25)
              navigate(dx < 0 ? 1 : -1);
          }}
          onPointerCancel={() => {
            swipeStartRef.current = null;
          }}
        >
          <div
            className={`studio-playback-transition studio-transition-${transition.type}`}
            style={transitionStyle}
          >
            <StudioSlidePreview
              document={document}
              slide={activeSlide}
              motionRunKey={`${activeSlide.id}:${motionRun}`}
            />
          </div>
        </div>
        <button
          className="studio-playback-nav next"
          onClick={() => navigate(1)}
          disabled={!document.playback.loop && safeIndex === slides.length - 1}
          aria-label="下一页"
        >
          <ChevronRight size={28} />
        </button>
        {showNotes ? (
          <aside className="studio-playback-notes" aria-label="讲者备注">
            <b>讲者备注</b>
            <p>{activeSlide.notes.trim() || "此页暂无讲者备注。"}</p>
          </aside>
        ) : null}
      </div>

      <footer className="studio-playback-footer">
        <button
          className="studio-playback-play"
          onClick={() => setPlaying((value) => !value)}
          disabled={!canAutoAdvance}
          aria-label={playing ? "暂停自动播放" : "开始自动播放"}
          title={
            canAutoAdvance
              ? "自动播放（空格）"
              : "至少需要两页可见页面，或开启循环播放"
          }
        >
          {playing ? <Pause size={17} /> : <Play size={17} />}
        </button>
        <div className="studio-playback-progress">
          <span style={{ width: `${((safeIndex + 1) / slides.length) * 100}%` }} />
        </div>
        <b>{safeIndex + 1} / {slides.length}</b>
        <div className="studio-playback-thumbnails" aria-label="页面导航">
          {slides.map((slide, slideIndex) => (
            <button
              key={slide.id}
              className={slideIndex === safeIndex ? "active" : ""}
              onClick={() => goTo(slideIndex)}
              aria-label={`跳到第 ${slideIndex + 1} 页：${slide.name}`}
            >
              <StudioCanvasThumbnail document={document} slide={slide} />
              <span>{slideIndex + 1}</span>
            </button>
          ))}
        </div>
        <small>
          {playing
            ? `每 ${document.playback.autoAdvanceSeconds} 秒自动翻页`
            : "← → 翻页 · 空格自动播放 · N 备注 · R 重播"}
        </small>
      </footer>
      <div className="studio-playback-boundary">
        动态效果用于 Studio Web 放映预览；当前可编辑 PPTX 导出仍为静态。
      </div>
    </div>
  );
}
