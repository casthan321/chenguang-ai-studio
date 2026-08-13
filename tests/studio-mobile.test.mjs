import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  fitMobileStudioZoom,
  STUDIO_MIN_ZOOM,
} from "../lib/studio-mobile.ts";

test("mobile canvas fit keeps both slide edges reachable across phone widths", () => {
  assert.equal(fitMobileStudioZoom(390), 38);
  assert.equal(fitMobileStudioZoom(320), 30);
  assert.equal(fitMobileStudioZoom(240), STUDIO_MIN_ZOOM);
  assert.equal(fitMobileStudioZoom(720), 55);
  assert.equal(fitMobileStudioZoom(Number.NaN), STUDIO_MIN_ZOOM);
});

test("mobile Studio exposes five touch-first journeys and safe-area sheets", async () => {
  const [editor, css, layout] = await Promise.all([
    readFile(new URL("../app/components/StudioEditor.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(editor, /className="studio-mobile-dock"/u);
  for (const label of ["页面", "插入", "AI 助理", "属性", "放映"])
    assert.match(editor, new RegExp(`<span>${label}</span>`, "u"));
  assert.match(css, /@media \(max-width: 720px\)[\s\S]*\.studio-mobile-dock/u);
  assert.match(css, /env\(safe-area-inset-bottom/u);
  assert.match(css, /height:\s*min\(70dvh, 640px\)/u);
  assert.match(layout, /viewportFit:\s*"cover"/u);
});
