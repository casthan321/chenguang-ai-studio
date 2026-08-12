import type { StudioFrame, StudioImageElement } from "./studio-types";

export interface StudioImageCropWindow {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface StudioImageLayout {
  /** Placement inside the element frame, expressed as 0..1 fractions. */
  placement: { x: number; y: number; width: number; height: number };
  /** Source crop expressed as 0..1 fractions of the original image. */
  crop: StudioImageCropWindow;
  intrinsic?: { width: number; height: number };
}

function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
}

function normalizedCrop(
  crop: StudioImageElement["crop"],
): StudioImageCropWindow {
  const value = {
    left: clamp(crop?.left ?? 0),
    top: clamp(crop?.top ?? 0),
    right: clamp(crop?.right ?? 0),
    bottom: clamp(crop?.bottom ?? 0),
  };
  if (value.left + value.right >= 0.98) {
    const scale = 0.97 / (value.left + value.right);
    value.left *= scale;
    value.right *= scale;
  }
  if (value.top + value.bottom >= 0.98) {
    const scale = 0.97 / (value.top + value.bottom);
    value.top *= scale;
    value.bottom *= scale;
  }
  return value;
}

function bytesFromInlineImage(source: string | undefined): Uint8Array | null {
  if (!source || source.length > 30_000_000) return null;
  const match = source.match(
    /^(?:data:)?image\/(?:png|jpeg|jpg|gif);base64,([A-Za-z0-9+/=\s]+)$/i,
  );
  if (!match) return null;
  try {
    const binary = globalThis.atob(match[1].replace(/\s/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1)
      bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

/** Reads dimensions from inert inline PNG/JPEG/GIF headers without decoding pixels. */
export function inlineImageDimensions(
  source: string | undefined,
): { width: number; height: number } | undefined {
  const bytes = bytesFromInlineImage(source);
  if (!bytes) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width && height) return { width, height };
  }
  if (
    bytes.length >= 10 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46
  ) {
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    if (width && height) return { width, height };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    const sizeMarkers = new Set([
      0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce,
      0xcf,
    ]);
    while (offset + 8 < bytes.length) {
      while (offset < bytes.length && bytes[offset] !== 0xff) offset += 1;
      while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
      if (offset >= bytes.length) break;
      const marker = bytes[offset];
      offset += 1;
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01) continue;
      if (offset + 2 > bytes.length) break;
      const length = view.getUint16(offset, false);
      if (length < 2 || offset + length > bytes.length) break;
      if (sizeMarkers.has(marker) && length >= 7) {
        const height = view.getUint16(offset + 3, false);
        const width = view.getUint16(offset + 5, false);
        if (width && height) return { width, height };
      }
      offset += length;
    }
  }
  return undefined;
}

/**
 * Resolves crop, focal point and contain/cover placement once for both Canvas
 * and PPTX. Unknown remote dimensions still retain explicit crop metadata.
 */
export function resolveStudioImageLayout(
  element: StudioImageElement,
  source: string | undefined,
  frame: Pick<StudioFrame, "width" | "height"> = element.frame,
): StudioImageLayout {
  const crop = normalizedCrop(element.crop);
  const intrinsic = inlineImageDimensions(source);
  const placement = { x: 0, y: 0, width: 1, height: 1 };
  if (!intrinsic || frame.width <= 0 || frame.height <= 0) {
    return { placement, crop, intrinsic };
  }

  const visibleWidth = Math.max(0.02, 1 - crop.left - crop.right);
  const visibleHeight = Math.max(0.02, 1 - crop.top - crop.bottom);
  const visibleRatio =
    (intrinsic.width * visibleWidth) / (intrinsic.height * visibleHeight);
  const frameRatio = frame.width / frame.height;

  if (element.fit === "contain") {
    if (visibleRatio > frameRatio) {
      placement.height = frameRatio / visibleRatio;
      placement.y = (1 - placement.height) / 2;
    } else {
      placement.width = visibleRatio / frameRatio;
      placement.x = (1 - placement.width) / 2;
    }
    return { placement, crop, intrinsic };
  }

  if (element.fit === "cover") {
    const focalX = clamp(element.focalPoint?.x ?? 0.5);
    const focalY = clamp(element.focalPoint?.y ?? 0.5);
    if (visibleRatio > frameRatio) {
      const kept = frameRatio / visibleRatio;
      const focalInVisible = clamp((focalX - crop.left) / visibleWidth);
      const start = clamp(focalInVisible - kept / 2, 0, 1 - kept);
      const extraLeft = visibleWidth * start;
      const extraRight = visibleWidth * (1 - kept - start);
      crop.left += extraLeft;
      crop.right += extraRight;
    } else if (visibleRatio < frameRatio) {
      const kept = visibleRatio / frameRatio;
      const focalInVisible = clamp((focalY - crop.top) / visibleHeight);
      const start = clamp(focalInVisible - kept / 2, 0, 1 - kept);
      const extraTop = visibleHeight * start;
      const extraBottom = visibleHeight * (1 - kept - start);
      crop.top += extraTop;
      crop.bottom += extraBottom;
    }
  }
  return { placement, crop, intrinsic };
}
