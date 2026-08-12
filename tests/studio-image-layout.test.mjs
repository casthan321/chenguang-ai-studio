import assert from "node:assert/strict";
import test from "node:test";

import {
  inlineImageDimensions,
  resolveStudioImageLayout,
} from "../lib/studio-image-layout.ts";

function pngHeader(width, height) {
  const bytes = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47]).copy(bytes, 0);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return `data:image/png;base64,${bytes.toString("base64")}`;
}

function image(source, overrides = {}) {
  return {
    id: "image-1",
    name: "Image",
    type: "image",
    frame: { x: 0, y: 0, width: 4, height: 3 },
    rotation: 0,
    zIndex: 1,
    locked: false,
    visible: true,
    opacity: 1,
    source,
    fit: "cover",
    focalPoint: { x: 0.5, y: 0.5 },
    ...overrides,
  };
}

test("inline image dimensions are read from inert headers", () => {
  assert.deepEqual(inlineImageDimensions(pngHeader(1600, 900)), {
    width: 1600,
    height: 900,
  });
  assert.equal(
    inlineImageDimensions("https://example.com/image.png"),
    undefined,
  );
});

test("cover honors focal point while contain preserves intrinsic aspect", () => {
  const source = pngHeader(1600, 900);
  const cover = resolveStudioImageLayout(
    image(source, { focalPoint: { x: 1, y: 0.5 } }),
    source,
  );
  assert.ok(Math.abs(cover.crop.left - 0.25) < 0.0001);
  assert.ok(Math.abs(cover.crop.right) < 0.0001);

  const contain = resolveStudioImageLayout(
    image(source, { fit: "contain" }),
    source,
  );
  assert.ok(contain.placement.height < 1);
  assert.ok(contain.placement.y > 0);
  assert.equal(contain.placement.width, 1);
});

test("explicit crop remains stable for fill mode", () => {
  const source = pngHeader(800, 600);
  const layout = resolveStudioImageLayout(
    image(source, {
      fit: "fill",
      crop: { left: 0.1, top: 0.05, right: 0.2, bottom: 0.15 },
    }),
    source,
  );
  assert.deepEqual(layout.crop, {
    left: 0.1,
    top: 0.05,
    right: 0.2,
    bottom: 0.15,
  });
  assert.deepEqual(layout.placement, { x: 0, y: 0, width: 1, height: 1 });
});
