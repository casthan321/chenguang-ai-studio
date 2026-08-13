export const STUDIO_MOBILE_BREAKPOINT = 720;
export const STUDIO_MIN_ZOOM = 24;
export const STUDIO_MOBILE_MAX_FIT_ZOOM = 55;

/** Fit the authoring surface inside a touch viewport without hiding an edge. */
export function fitMobileStudioZoom(
  viewportWidth: number,
  canvasPixelWidth = 960,
  horizontalGutter = 24,
): number {
  const safeViewport = Number.isFinite(viewportWidth)
    ? Math.max(0, viewportWidth)
    : 0;
  const safeCanvas = Number.isFinite(canvasPixelWidth)
    ? Math.max(1, canvasPixelWidth)
    : 960;
  const safeGutter = Number.isFinite(horizontalGutter)
    ? Math.max(0, horizontalGutter)
    : 24;
  const fitted = Math.floor(
    (Math.max(0, safeViewport - safeGutter) / safeCanvas) * 100,
  );
  return Math.max(
    STUDIO_MIN_ZOOM,
    Math.min(STUDIO_MOBILE_MAX_FIT_ZOOM, fitted),
  );
}
