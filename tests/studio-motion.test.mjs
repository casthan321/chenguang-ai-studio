import assert from "node:assert/strict";
import test from "node:test";

import {
  advanceStudioPlaybackIndex,
  normalizeStudioElementEntrance,
  normalizeStudioPlaybackSettings,
  normalizeStudioSlideTransition,
  studioPlaybackAspect,
  studioPlaybackSlides,
  studioTransitionPreviewStyle,
} from "../lib/studio-motion.ts";
import {
  applyStudioOperations,
  createStudioDocument,
  normalizeStudioDocument,
  runStudioQa,
} from "../lib/studio-core.ts";
import { BUILT_IN_TEMPLATES } from "../lib/templates.ts";

function fixture() {
  return createStudioDocument(
    {
      title: "Motion preview",
      language: "zh-CN",
      slides: [
        {
          id: "motion-one",
          type: "cover",
          title: "Motion preview",
          content: [],
          notes: "Open with the central idea.",
        },
        {
          id: "motion-hidden",
          type: "content",
          title: "Hidden appendix",
          content: ["Not part of normal playback"],
          notes: "",
        },
        {
          id: "motion-three",
          type: "content",
          title: "Decision",
          content: ["Move forward"],
          notes: "Close with the decision.",
        },
      ],
    },
    BUILT_IN_TEMPLATES[0],
  );
}

test("motion settings normalize hostile or stale persisted values", () => {
  assert.deepEqual(normalizeStudioSlideTransition({
    type: "wipe",
    durationMs: 99_999,
    direction: "sideways",
  }), {
    type: "wipe",
    durationMs: 10_000,
    direction: "right",
  });
  assert.deepEqual(normalizeStudioElementEntrance({
    type: "float-in",
    durationMs: -4,
    delayMs: 90_000,
    direction: "left",
  }), {
    type: "float-in",
    durationMs: 0,
    delayMs: 60_000,
    direction: "left",
  });
  assert.deepEqual(normalizeStudioPlaybackSettings({
    autoAdvance: true,
    autoAdvanceSeconds: 0,
    loop: true,
    showSpeakerNotes: true,
  }), {
    autoAdvance: true,
    autoAdvanceSeconds: 1,
    loop: true,
    showSpeakerNotes: true,
  });
});

test("playback skips hidden slides and navigation clamps or loops deterministically", () => {
  const document = fixture();
  document.slides[1].hidden = true;
  const slides = studioPlaybackSlides(document);
  assert.deepEqual(slides.map((slide) => slide.id), [
    document.slides[0].id,
    document.slides[2].id,
  ]);
  assert.equal(advanceStudioPlaybackIndex(0, slides.length, -1, false), 0);
  assert.equal(advanceStudioPlaybackIndex(1, slides.length, 1, false), 1);
  assert.equal(advanceStudioPlaybackIndex(1, slides.length, 1, true), 0);
  assert.equal(advanceStudioPlaybackIndex(0, slides.length, -1, true), 1);

  document.slides.forEach((slide) => {
    slide.hidden = true;
  });
  assert.deepEqual(
    studioPlaybackSlides(document),
    [],
    "an all-hidden document must not leak hidden pages into playback",
  );
});

test("playback stage preserves both 16:9 and 4:3 canvas ratios", () => {
  const wide = studioPlaybackAspect({ width: 13.333, height: 7.5 });
  const classic = studioPlaybackAspect({ width: 10, height: 7.5 });
  assert.ok(Math.abs(wide.ratio - 16 / 9) < 0.001);
  assert.ok(Math.abs(classic.ratio - 4 / 3) < 0.001);
  assert.equal(classic.cssAspectRatio, "10 / 7.5");
  assert.match(classic.cssConstrainedWidth, /1\.3333333333333333/);
});

test("transition replay starts from its initial frame and reduced-motion bypasses it", () => {
  const transition = {
    type: "push",
    durationMs: 700,
    direction: "left",
  };
  const initial = studioTransitionPreviewStyle(transition, false, false);
  assert.equal(initial.transform, "translate(-160px, 0px)");
  assert.match(initial.transition, /700ms/);
  const ready = studioTransitionPreviewStyle(transition, true, false);
  assert.equal(ready.transform, "translate(0, 0)");
  const reduced = studioTransitionPreviewStyle(transition, false, true);
  assert.equal(reduced.transform, "translate(0, 0)");
  assert.equal(reduced.opacity, 1);
  assert.equal(reduced.clipPath, "inset(0 0 0 0)");
  assert.equal(reduced.transition, undefined);
});

test("transition, entrance and playback changes persist, undo, and disclose static PPTX export", () => {
  const document = fixture();
  const slide = document.slides[0];
  const element = slide.elements.find((candidate) => candidate.role === "deck-title");
  assert.ok(element);
  const result = applyStudioOperations(document, [
    {
      id: "motion-transition",
      type: "update",
      target: { kind: "slide", id: slide.id },
      path: ["transition"],
      value: { type: "push", durationMs: 700, direction: "left" },
    },
    {
      id: "motion-entrance",
      type: "update",
      target: { kind: "element", id: element.id },
      path: ["entrance"],
      value: {
        type: "float-in",
        durationMs: 450,
        delayMs: 120,
        direction: "up",
      },
    },
    {
      id: "motion-playback",
      type: "update",
      target: { kind: "document", id: document.id },
      path: ["playback"],
      value: {
        autoAdvance: true,
        autoAdvanceSeconds: 4.5,
        loop: true,
        showSpeakerNotes: true,
      },
    },
  ]);
  const normalized = normalizeStudioDocument(
    JSON.parse(JSON.stringify(result.document)),
  );
  assert.deepEqual(normalized.slides[0].transition, {
    type: "push",
    durationMs: 700,
    direction: "left",
  });
  assert.deepEqual(
    normalized.slides[0].elements.find((candidate) => candidate.id === element.id)
      ?.entrance,
    {
      type: "float-in",
      durationMs: 450,
      delayMs: 120,
      direction: "up",
    },
  );
  assert.equal(normalized.playback.autoAdvanceSeconds, 4.5);
  assert.equal(
    runStudioQa(normalized).issues.some(
      (issue) => issue.code === "MOTION_EXPORT_LIMITATION",
    ),
    true,
  );

  const undone = applyStudioOperations(
    result.document,
    result.inverseOperations,
  ).document;
  assert.equal(undone.slides[0].transition?.type, "none");
  assert.equal(
    undone.slides[0].elements.find((candidate) => candidate.id === element.id)
      ?.entrance?.type,
    "none",
  );
  assert.equal(undone.playback.autoAdvance, false);
});
