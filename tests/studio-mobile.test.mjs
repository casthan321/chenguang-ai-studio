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

test("save feedback is embedded, collapsible, actionable and never a fixed editor toast", async () => {
  const [app, editor, css] = await Promise.all([
    readFile(new URL("../app/components/ChenguangApp.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/StudioEditor.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
  ]);

  assert.match(app, /saveStatus=\{[\s\S]*?<SaveStatusView/u);
  assert.doesNotMatch(
    app.slice(app.indexOf("function SaveStatusView"), app.indexOf("function LeaveEditorDialog")),
    /className=\{`toast/u,
  );
  assert.match(app, /className="studio-save-status-summary"[\s\S]*?aria-expanded=\{expanded\}/u);
  assert.match(app, /className="studio-save-status-action"[\s\S]*?onClick=\{onSave\}/u);
  assert.match(editor, /<div className="studio-bottom-status">[\s\S]*?\{saveStatus \?\?/u);

  assert.match(css, /\.studio-center\s*\{[^}]*grid-template-rows:\s*34px minmax\(0, 1fr\) auto;/s);
  assert.match(css, /\.studio-save-status\s*\{[^}]*display:\s*flex;/s);
  assert.doesNotMatch(css, /\.studio-save-status\s*\{[^}]*position:\s*fixed;/s);

  const mobileStart = css.indexOf("/* Mobile Studio v2");
  const mobile = css.slice(mobileStart);
  assert.match(mobile, /\.studio-bottom-status\s*\{[^}]*min-height:\s*48px;/s);
  assert.match(mobile, /\.studio-save-status-summary\s*\{[^}]*min-height:\s*44px;/s);
  assert.match(mobile, /\.studio-save-status-action\s*\{[^}]*min-height:\s*44px;/s);
  assert.match(mobile, /\.studio-save-status\.is-expanded \.studio-save-status-message\s*\{[^}]*display:\s*block;/s);
  assert.match(mobile, /\.studio-bottom-status\s*\{[^}]*safe-area-inset-right[^}]*safe-area-inset-left/s);
});

test("PPT generation exposes responsive, cancellable and honest stage progress", async () => {
  const [app, wizard, css] = await Promise.all([
    readFile(new URL("../app/components/ChenguangApp.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/CreationWizard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
  ]);

  for (const stage of ["requesting", "parsing", "layout", "assets", "qa", "complete"])
    assert.match(app, new RegExp(`advanceGenerationProgress\\([\\s\\S]*?current,[\\s\\S]*?"${stage}"`, "u"));
  assert.match(app, /failGenerationProgress\(current, message\)/u);
  assert.match(app, /generationAbortRef\.current\?\.abort\(\)/u);
  assert.match(wizard, /role="progressbar"/u);
  assert.match(wizard, /aria-valuenow=\{percent\}/u);
  assert.match(wizard, /使用当前简报重试/u);
  assert.match(wizard, /返回 AI 设置/u);
  assert.match(wizard, /只有真正收到 AI\s*响应后才会进入解析与排版/u);

  assert.doesNotMatch(css, /\.generation-run\s*\{[^}]*position:\s*fixed/s);
  assert.match(css, /@media \(max-width: 720px\)[\s\S]*\.generation-stage-list\s*\{[^}]*grid-template-columns:\s*1fr 1fr;/u);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.generation-run-orbit::before/u);
});
