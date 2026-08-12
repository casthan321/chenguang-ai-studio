"use client";

import { Blocks, Replace, ScanSearch } from "lucide-react";
import { useState } from "react";

import type { StudioComponent, StudioImageElement } from "@/lib/studio-types";

function PercentInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="inspector-field">
      <span>{label}</span>
      <div className="advanced-percent-input">
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          value={Math.round(value * 100)}
          onChange={(event) => onChange(Number(event.target.value) / 100)}
        />
        <input
          type="number"
          min="0"
          max="100"
          step="1"
          value={Math.round(value * 100)}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (Number.isFinite(next))
              onChange(Math.max(0, Math.min(1, next / 100)));
          }}
        />
        <em>%</em>
      </div>
    </label>
  );
}

export function StudioImageCropControls({
  element,
  onChange,
}: {
  element: StudioImageElement;
  onChange: (
    path: string[],
    value: string | number | Record<string, number>,
    label: string,
  ) => void;
}) {
  const crop = element.crop ?? { left: 0, top: 0, right: 0, bottom: 0 };
  const focal = element.focalPoint ?? { x: 0.5, y: 0.5 };
  const updateCrop = (field: keyof typeof crop, value: number) => {
    const next = { ...crop, [field]: value };
    if (next.left + next.right >= 0.98 || next.top + next.bottom >= 0.98)
      return;
    onChange(["crop"], next, "调整图片裁切");
  };
  return (
    <>
      <div className="inspector-section">
        <h3>裁切与焦点</h3>
        <p className="advanced-tool-hint">
          裁切控制可见区域；焦点会在封面式填充时优先保留主体。
        </p>
        <div className="inspector-two">
          <PercentInput
            label="左侧裁切"
            value={crop.left}
            onChange={(value) => updateCrop("left", value)}
          />
          <PercentInput
            label="右侧裁切"
            value={crop.right}
            onChange={(value) => updateCrop("right", value)}
          />
          <PercentInput
            label="顶部裁切"
            value={crop.top}
            onChange={(value) => updateCrop("top", value)}
          />
          <PercentInput
            label="底部裁切"
            value={crop.bottom}
            onChange={(value) => updateCrop("bottom", value)}
          />
          <PercentInput
            label="水平焦点"
            value={focal.x}
            onChange={(value) =>
              onChange(["focalPoint"], { ...focal, x: value }, "调整图片焦点")
            }
          />
          <PercentInput
            label="垂直焦点"
            value={focal.y}
            onChange={(value) =>
              onChange(["focalPoint"], { ...focal, y: value }, "调整图片焦点")
            }
          />
        </div>
      </div>
    </>
  );
}

export function StudioFindReplaceControls({
  onReplace,
}: {
  onReplace: (search: string, replacement: string, matchCase: boolean) => void;
}) {
  const [search, setSearch] = useState("");
  const [replacement, setReplacement] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  return (
    <div className="insert-section studio-find-replace">
      <h3>
        <ScanSearch size={14} /> 全稿查找替换
      </h3>
      <label className="inspector-field">
        <span>查找</span>
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="输入原文字"
        />
      </label>
      <label className="inspector-field">
        <span>替换为</span>
        <input
          value={replacement}
          onChange={(event) => setReplacement(event.target.value)}
          placeholder="留空即删除匹配文字"
        />
      </label>
      <label className="inspector-check">
        <input
          type="checkbox"
          checked={matchCase}
          onChange={(event) => setMatchCase(event.target.checked)}
        />
        区分大小写
      </label>
      <button
        className="upload-asset"
        disabled={!search}
        onClick={() => onReplace(search, replacement, matchCase)}
      >
        <Replace size={15} /> 替换全稿
      </button>
    </div>
  );
}

export function StudioThemeComponents({
  components,
  onInstantiate,
}: {
  components: readonly StudioComponent[];
  onInstantiate: (component: StudioComponent) => void;
}) {
  const usable = components.filter((component) => component.elements.length);
  if (!usable.length) return null;
  return (
    <div className="insert-section">
      <h3>
        <Blocks size={14} /> 当前主题组件
      </h3>
      <div className="recipe-list">
        {usable.map((component) => (
          <button key={component.id} onClick={() => onInstantiate(component)}>
            <span>
              <Blocks size={15} />
              <b>{component.name}</b>
            </span>
            <small>
              {component.description ||
                `${component.elements.length} 个可编辑对象`}
            </small>
          </button>
        ))}
      </div>
    </div>
  );
}
