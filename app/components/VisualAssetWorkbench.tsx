"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Image as ImageIcon,
  MapPin,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";

import {
  intakeVisualAssetFile,
  planVisualAssetPlacements,
  VISUAL_ASSET_ALLOWED_MIME,
  VISUAL_ASSET_MAX_BYTES,
  VISUAL_ASSET_MAX_TOTAL_BYTES,
  type VisualAssetBrief,
  type VisualAssetPlacementOptions,
  type VisualAssetPlacementProposal,
  type VisualAssetPriority,
  type VisualAssetUsage,
} from "@/lib/visual-assets";
import type { StudioDocument } from "@/lib/studio-types";

export interface VisualAssetWorkbenchProps {
  document: StudioDocument;
  assets: readonly VisualAssetBrief[];
  activeSlideId?: string;
  onAssetsChange: (assets: VisualAssetBrief[]) => void;
  /** Receives a non-mutating proposal for a canvas overlay or side-by-side diff. */
  onPreview?: (proposal: VisualAssetPlacementProposal) => void;
  /** The host applies proposal.operations through its normal undo checkpoint. */
  onApply: (proposal: VisualAssetPlacementProposal) => void;
  onClose?: () => void;
  mode?: VisualAssetPlacementOptions["mode"];
  disabled?: boolean;
}

const USAGE_OPTIONS: Array<{ value: VisualAssetUsage; label: string }> = [
  { value: "hero", label: "主视觉" },
  { value: "evidence", label: "截图 / 证据" },
  { value: "illustration", label: "内容配图" },
  { value: "supporting", label: "辅助图片" },
  { value: "logo", label: "品牌标识" },
  { value: "background", label: "页面背景" },
];

const PRIORITY_OPTIONS: Array<{
  value: VisualAssetPriority;
  label: string;
}> = [
  { value: "required", label: "必须使用" },
  { value: "preferred", label: "优先使用" },
  { value: "optional", label: "可选" },
];

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${bytes} B`;
}

function uploadId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return `visual-${uuid ?? `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`}`;
}

function statusLabel(status: VisualAssetPlacementProposal["placements"][number]["status"]): string {
  if (status === "ready") return "可应用";
  if (status === "needs-description") return "待说明";
  if (status === "already-placed") return "已在稿内";
  return "已阻止";
}

export function VisualAssetWorkbench({
  document,
  assets,
  activeSlideId,
  onAssetsChange,
  onPreview,
  onApply,
  onClose,
  mode = "edit",
  disabled = false,
}: VisualAssetWorkbenchProps) {
  const [proposal, setProposal] =
    useState<VisualAssetPlacementProposal | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const totalBytes = useMemo(
    () => assets.reduce((sum, asset) => sum + asset.byteLength, 0),
    [assets],
  );

  const commitAssets = (next: VisualAssetBrief[]) => {
    setProposal(null);
    setError("");
    onAssetsChange(next);
  };

  const updateAsset = (
    id: string,
    update: (asset: VisualAssetBrief) => VisualAssetBrief,
  ) => commitAssets(assets.map((asset) => (asset.id === id ? update(asset) : asset)));

  const uploadFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setReading(true);
    setError("");
    const next = [...assets];
    const failures: string[] = [];
    for (const file of Array.from(files)) {
      try {
        const asset = await intakeVisualAssetFile(
          file,
          {
            id: uploadId(),
            descriptionStatus: "missing",
            usage: "supporting",
            priority: "preferred",
            scope: activeSlideId
              ? { kind: "slides", slideIds: [activeSlideId] }
              : { kind: "deck", slideIds: [] },
          },
          next,
        );
        next.push(asset);
      } catch (uploadError) {
        failures.push(
          `${file.name}：${
            uploadError instanceof Error ? uploadError.message : "读取失败"
          }`,
        );
      }
    }
    if (next.length !== assets.length) onAssetsChange(next);
    if (failures.length) setError(failures.join("；"));
    setProposal(null);
    setReading(false);
  };

  const preview = () => {
    const next = planVisualAssetPlacements(document, assets, {
      mode,
      maxAssetsPerSlide: 2,
      replaceExistingImages: mode === "reflow-deck",
    });
    setProposal(next);
    onPreview?.(next);
  };

  const apply = () => {
    if (!proposal?.operations.length) return;
    onApply(proposal);
  };

  return (
    <section className="visual-asset-workbench" aria-label="AI 图片素材工作台">
      <header className="visual-asset-header">
        <div>
          <span className="visual-asset-kicker">
            <Sparkles size={14} /> AI 图片编排
          </span>
          <h2>上传图片，并告诉 AI 它是什么</h2>
          <p>
            你的说明是权威语义。系统根据说明匹配页面和模板媒体区，先预览、后确认。
          </p>
        </div>
        {onClose ? (
          <button
            type="button"
            className="visual-asset-close"
            aria-label="关闭图片素材工作台"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        ) : null}
      </header>

      <div className="visual-asset-notice" role="note">
        <ShieldCheck size={16} />
        <span>
          不会把“已上传”冒充“已识别”。未填写说明的图片不会自动放置；PNG/JPEG/GIF
          单张上限 {formatBytes(VISUAL_ASSET_MAX_BYTES)}，当前总量 {formatBytes(totalBytes)} /{" "}
          {formatBytes(VISUAL_ASSET_MAX_TOTAL_BYTES)}。
        </span>
      </div>

      <label className={`visual-asset-dropzone ${reading ? "is-reading" : ""}`}>
        <Upload size={20} />
        <span>
          <b>{reading ? "正在安全读取…" : "上传一张或多张图片"}</b>
          <small>不会上传到公开仓库，也不会截断图片数据</small>
        </span>
        <input
          type="file"
          multiple
          accept={VISUAL_ASSET_ALLOWED_MIME.join(",")}
          disabled={disabled || reading}
          onChange={(event) => {
            void uploadFiles(event.target.files);
            event.currentTarget.value = "";
          }}
        />
      </label>

      {error ? (
        <p className="visual-asset-error" role="alert">
          <AlertTriangle size={15} /> {error}
        </p>
      ) : null}

      {assets.length ? (
        <div className="visual-asset-grid">
          {assets.map((asset) => {
            const targets =
              asset.scope.kind === "slides" ? new Set(asset.scope.slideIds) : new Set<string>();
            return (
              <article className="visual-asset-card" key={asset.id}>
                <div className="visual-asset-thumbnail">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={asset.dataUrl} alt={asset.altText || ""} />
                  <span>{asset.mime.replace("image/", "").toUpperCase()}</span>
                </div>
                <div className="visual-asset-fields">
                  <div className="visual-asset-card-title">
                    <span>
                      <b>{asset.name}</b>
                      <small className="visual-asset-meta">
                        {asset.width && asset.height
                          ? `${asset.width} × ${asset.height} · `
                          : ""}
                        {formatBytes(asset.byteLength)}
                      </small>
                    </span>
                    <button
                      type="button"
                      aria-label={`移除 ${asset.name}`}
                      onClick={() =>
                        commitAssets(assets.filter((item) => item.id !== asset.id))
                      }
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>

                  <label className="visual-asset-description">
                    <span>告诉 AI 这张图是什么</span>
                    <textarea
                      rows={3}
                      value={asset.userDescription}
                      placeholder="例如：产品移动端数据看板截图，重点展示右上角 36% 的转化率，适合放在增长方案页。"
                      onChange={(event) => {
                        const userDescription = event.target.value.slice(0, 1_200);
                        updateAsset(asset.id, (current) => ({
                          ...current,
                          userDescription,
                          descriptionStatus: userDescription.trim()
                            ? "described"
                            : "missing",
                          altText:
                            !current.altText || current.altText === current.userDescription
                              ? userDescription.trim().slice(0, 1_000)
                              : current.altText,
                        }));
                      }}
                    />
                  </label>

                  <button
                    type="button"
                    className={`visual-asset-undescribed ${
                      asset.descriptionStatus === "explicitly-undescribed" ? "is-active" : ""
                    }`}
                    onClick={() =>
                      updateAsset(asset.id, (current) => ({
                        ...current,
                        userDescription:
                          current.descriptionStatus === "explicitly-undescribed"
                            ? ""
                            : current.userDescription,
                        descriptionStatus:
                          current.descriptionStatus === "explicitly-undescribed"
                            ? "missing"
                            : "explicitly-undescribed",
                      }))
                    }
                  >
                    <AlertTriangle size={13} />
                    {asset.descriptionStatus === "explicitly-undescribed"
                      ? "已明确暂不说明（不会自动放置）"
                      : "暂不说明这张图"}
                  </button>

                  <div className="visual-asset-selects">
                    <label>
                      <span>用途</span>
                      <select
                        value={asset.usage}
                        onChange={(event) =>
                          updateAsset(asset.id, (current) => ({
                            ...current,
                            usage: event.target.value as VisualAssetUsage,
                          }))
                        }
                      >
                        {USAGE_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>优先级</span>
                      <select
                        value={asset.priority}
                        onChange={(event) =>
                          updateAsset(asset.id, (current) => ({
                            ...current,
                            priority: event.target.value as VisualAssetPriority,
                          }))
                        }
                      >
                        {PRIORITY_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <fieldset className="visual-asset-scope">
                    <legend>
                      <MapPin size={13} /> 允许放到
                    </legend>
                    <label>
                      <input
                        type="radio"
                        name={`scope-${asset.id}`}
                        checked={asset.scope.kind === "deck"}
                        onChange={() =>
                          updateAsset(asset.id, (current) => ({
                            ...current,
                            scope: { kind: "deck", slideIds: [] },
                          }))
                        }
                      />
                      整稿智能匹配
                    </label>
                    <label>
                      <input
                        type="radio"
                        name={`scope-${asset.id}`}
                        checked={asset.scope.kind === "slides"}
                        onChange={() =>
                          updateAsset(asset.id, (current) => ({
                            ...current,
                            scope: {
                              kind: "slides",
                              slideIds: [activeSlideId || document.slides[0]?.id].filter(
                                (id): id is string => Boolean(id),
                              ),
                            },
                          }))
                        }
                      />
                      指定页面
                    </label>
                    {asset.scope.kind === "slides" ? (
                      <div className="visual-asset-slide-targets">
                        {document.slides.map((slide, index) => (
                          <label key={slide.id}>
                            <input
                              type="checkbox"
                              checked={targets.has(slide.id)}
                              onChange={(event) => {
                                const next = new Set(targets);
                                if (event.target.checked) next.add(slide.id);
                                else next.delete(slide.id);
                                if (!next.size) return;
                                updateAsset(asset.id, (current) => ({
                                  ...current,
                                  scope: { kind: "slides", slideIds: [...next] },
                                }));
                              }}
                            />
                            {index + 1}. {slide.name}
                          </label>
                        ))}
                      </div>
                    ) : null}
                  </fieldset>

                  <label className="visual-asset-alt">
                    <span>替代文本（导出可访问性）</span>
                    <input
                      value={asset.altText}
                      maxLength={1_000}
                      placeholder="默认沿用图片说明，可单独修改"
                      onChange={(event) =>
                        updateAsset(asset.id, (current) => ({
                          ...current,
                          altText: event.target.value,
                        }))
                      }
                    />
                  </label>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="visual-asset-empty">
          <ImageIcon size={26} />
          <b>还没有图片素材</b>
          <span>先上传图片，再为每张图填写一句准确说明。</span>
        </div>
      )}

      {proposal ? (
        <div className="visual-asset-plan" aria-live="polite">
          <div className="visual-asset-plan-summary">
            <span>
              <CheckCircle2 size={16} />
              <b>{proposal.title}</b>
            </span>
            <p>{proposal.summary}</p>
          </div>
          <div className="visual-asset-plan-list">
            {proposal.placements.map((placement) => (
              <article
                className={`visual-asset-plan-item status-${placement.status}`}
                key={placement.id}
              >
                <span className="visual-asset-status">
                  {statusLabel(placement.status)}
                </span>
                <b>{placement.assetName}</b>
                <p>
                  {placement.slideName
                    ? `→ ${placement.slideName}`
                    : placement.reasons[0]}
                </p>
                {placement.frame ? (
                  <small>
                    x {placement.frame.x.toFixed(2)} · y {placement.frame.y.toFixed(2)} · w{" "}
                    {placement.frame.width.toFixed(2)} · h {placement.frame.height.toFixed(2)}
                  </small>
                ) : null}
                <ul>
                  {placement.reasons.slice(0, 3).map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                  {placement.risks.map((risk) => (
                    <li className="is-risk" key={risk}>
                      {risk}
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </div>
      ) : null}

      <footer className="visual-asset-actions">
        <button
          type="button"
          className="visual-asset-preview-button"
          disabled={disabled || reading || !assets.length}
          onClick={preview}
        >
          <Sparkles size={16} /> 预览自动放置
        </button>
        <button
          type="button"
          className="visual-asset-apply-button"
          disabled={disabled || !proposal?.operations.length}
          onClick={apply}
        >
          <CheckCircle2 size={16} /> 确认应用
        </button>
      </footer>
    </section>
  );
}
