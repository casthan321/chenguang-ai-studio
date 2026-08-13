import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createOneClickCreationBrief } from "../app/components/CreationWizard.tsx";
import { SCENE_CATEGORIES } from "../lib/studio-catalog.ts";

test("one-click creation expands one topic into a complete safe professional brief", () => {
  const scenario = SCENE_CATEGORIES.find(
    (item) => item.id === "scenario.work-report",
  );
  assert.ok(scenario);
  const brief = createOneClickCreationBrief({
    topic: " Q3 业务复盘 ",
    scenarioId: scenario.id,
  });
  assert.equal(brief.topic, "Q3 业务复盘");
  assert.equal(brief.scenarioId, scenario.id);
  assert.equal(brief.slideCount, scenario.recommendedSlides.ideal);
  assert.equal(
    brief.durationMinutes,
    scenario.recommendedDurationMinutes.ideal,
  );
  assert.equal(brief.profileId, "professional");
  assert.equal(brief.requireAltText, true);
  assert.equal(brief.includeSpeakerNotes, true);
  assert.deepEqual(brief.sourceAttachments, []);
  assert.deepEqual(brief.visualAssets, []);
});

test("home exposes one-click generation while keeping advanced settings available", async () => {
  const app = await readFile(
    new URL("../app/components/ChenguangApp.tsx", import.meta.url),
    "utf8",
  );
  assert.match(app, /一键生成完整 PPT/u);
  assert.match(app, /高级设置/u);
  assert.match(
    app,
    /onOneClickCreate=\{\(\) => \{[\s\S]*?setWizardOpen\(true\);[\s\S]*?createOneClickCreationBrief/u,
  );
});
