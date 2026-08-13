import assert from "node:assert/strict";
import test from "node:test";

import {
  CHART_TYPE_LABELS,
  IMAGE_FIT_LABELS,
  SHAPE_LABELS,
  studioAiScopeLabel,
  studioAssetKindLabel,
  studioBlockKindLabel,
  studioBlockLayoutLabel,
  studioElementTypeLabel,
  studioProviderLabel,
  studioQaCodeLabel,
  studioRegionRoleLabel,
  studioSectionRoleLabel,
  studioSlideTypeLabel,
} from "../lib/studio-ui-labels.ts";

test("Studio user-facing enum labels are complete Chinese descriptions", () => {
  assert.deepEqual(
    ["cover", "section", "content", "data", "quote", "closing", "custom"].map(
      studioSlideTypeLabel,
    ),
    ["封面页", "章节页", "内容页", "数据页", "引语页", "结束页", "自定义页"],
  );
  assert.equal(studioSectionRoleLabel("evidence"), "证据与数据");
  assert.equal(studioBlockKindLabel("media"), "图片媒体");
  assert.equal(studioBlockLayoutLabel("absolute"), "自由布局");
  assert.equal(studioElementTypeLabel("metric"), "关键指标");
  assert.equal(studioRegionRoleLabel("footer"), "页脚区");
  assert.equal(studioAssetKindLabel("logo"), "标志");
});

test("AI scopes and common visual controls never expose internal English enum IDs", () => {
  const scopes = [
    "deck",
    "story",
    "slide",
    "section",
    "block",
    "element",
    "template",
    "qa",
  ].map(studioAiScopeLabel);
  assert.deepEqual(scopes, [
    "整份演示",
    "故事线",
    "当前页面",
    "页面区块",
    "内容板块",
    "当前对象",
    "模板与品牌",
    "质量检查",
  ]);
  assert.equal(SHAPE_LABELS["rounded-rectangle"], "圆角矩形");
  assert.equal(IMAGE_FIT_LABELS.cover, "裁切铺满");
  assert.equal(CHART_TYPE_LABELS.doughnut, "环形图");
  assert.equal(studioProviderLabel("deepseek"), "DeepSeek");
  assert.equal(studioProviderLabel("local-layout"), "本地图片编排");
  assert.equal(studioQaCodeLabel("OVERLAP_RISK"), "对象可能重叠");
});
