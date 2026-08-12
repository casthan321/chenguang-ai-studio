import assert from "node:assert/strict";
import test from "node:test";

import {
  applyStudioTextRangeStyle,
  createStudioGroupOperations,
  createStudioUngroupOperations,
  resizeStudioBounds,
  rotateStudioFrames,
  scaleStudioFrames,
  snapStudioBounds,
  studioFramesInMarquee,
  studioSelectionBounds,
} from "../lib/studio-interactions.ts";
import { applyStudioOperations, createStudioDocument } from "../lib/studio-core.ts";
import { BUILT_IN_TEMPLATES } from "../lib/templates.ts";

const deck = {
  title: "Editor",
  subtitle: "Interactions",
  audience: "Team",
  language: "zh-CN",
  theme: "test",
  slides: [
    { id: "s1", type: "content", title: "Title", content: ["One", "Two"] },
  ],
};

test("selection geometry supports marquee, proportional resize and smart guides", () => {
  const frames = {
    a: { x: 1, y: 1, width: 2, height: 1 },
    b: { x: 4, y: 2, width: 1, height: 2 },
  };
  const bounds = studioSelectionBounds(
    Object.values(frames).map((frame) => ({ frame })),
  );
  assert.deepEqual(bounds, { x: 1, y: 1, width: 4, height: 3 });
  const resized = resizeStudioBounds(bounds, "se", { x: 4, y: 3 });
  const scaled = scaleStudioFrames(frames, bounds, resized);
  assert.equal(scaled.b.x, 7);
  assert.equal(scaled.b.height, 4);
  const rotated = rotateStudioFrames(frames, bounds, 180);
  assert.equal(Math.round(rotated.a.x), 3);
  assert.equal(Math.round(rotated.b.x), 1);
  assert.deepEqual(
    studioFramesInMarquee(
      [
        { id: "a", frame: frames.a },
        { id: "b", frame: frames.b },
      ],
      { x: 0.5, y: 0.5, width: 2.7, height: 1.7 },
    ),
    ["a"],
  );
  const snapped = snapStudioBounds(
    { x: 6.63, y: 1, width: 1, height: 1 },
    [],
    { width: 13.333, height: 7.5 },
    0.08,
  );
  assert.ok(Math.abs(snapped.delta.x - 0.0365) < 0.002);
  assert.equal(snapped.guides[0]?.kind, "canvas");
});

test("groups are real undoable metadata operations", () => {
  const document = createStudioDocument(deck, BUILT_IN_TEMPLATES[0]);
  const slide = document.slides[0];
  const ids = slide.elements.slice(0, 2).map((element) => element.id);
  const grouped = applyStudioOperations(
    document,
    createStudioGroupOperations(document, slide.id, ids, "group-1", (p, i) => `${p}-${i}`),
  ).document;
  assert.deepEqual(
    grouped.slides[0].elements.slice(0, 2).map((element) => element.metadata?.groupId),
    ["group-1", "group-1"],
  );
  const ungrouped = applyStudioOperations(
    grouped,
    createStudioUngroupOperations(grouped, slide.id, [ids[0]], (p, i) => `${p}-${i}`),
  ).document;
  assert.equal(ungrouped.slides[0].elements[0].metadata?.groupId, undefined);
  assert.equal(ungrouped.slides[0].elements[1].metadata?.groupId, undefined);
});

test("group helpers never include descendants protected by a locked block", () => {
  const document = createStudioDocument(deck, BUILT_IN_TEMPLATES[0]);
  const slide = document.slides[0];
  const block = slide.sections[0].blocks.find(
    (candidate) => candidate.elements.length >= 2,
  );
  assert.ok(block);
  block.locked = true;
  const ids = block.elements.slice(0, 2).map((element) => element.id);
  assert.deepEqual(
    createStudioGroupOperations(
      document,
      slide.id,
      ids,
      "blocked-group",
      (prefix, index) => `${prefix}-${index}`,
    ),
    [],
  );
});

test("character formatting preserves text and styles only the selected range", () => {
  const runs = applyStudioTextRangeStyle("Hello world", undefined, 6, 11, {
    bold: true,
    color: "FF0000",
  });
  assert.equal(runs.map((run) => run.text).join(""), "Hello world");
  assert.deepEqual(runs, [
    { text: "Hello ", style: {} },
    { text: "world", style: { bold: true, color: "FF0000" } },
  ]);
});
