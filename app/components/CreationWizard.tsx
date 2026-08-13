"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  CircleAlert,
  Clock3,
  FileText,
  Gauge,
  LoaderCircle,
  Paperclip,
  RotateCcw,
  Settings2,
  Sparkles,
  Target,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
  displayedGenerationPercent,
  formatGenerationElapsed,
  GENERATION_PROGRESS_STAGES,
  generationStageDefinition,
  type GenerationProgressState,
} from "@/lib/generation-progress";

import {
  GENERATION_PROFILES,
  LAYOUT_RECIPES,
  SCENE_CATEGORIES,
  STYLE_FACETS,
  type GenerationProfileId,
} from "@/lib/studio-catalog";
import {
  extractSourceAttachments,
  SOURCE_ATTACHMENT_LIMIT,
  type SourceAttachment,
} from "@/lib/source-attachments";
import {
  intakeVisualAssetFile,
  type VisualAssetBrief,
  type VisualAssetPriority,
  type VisualAssetUsage,
} from "@/lib/visual-assets";

export interface CreationBrief {
  topic: string;
  audience: string;
  objective: string;
  desiredOutcome: string;
  durationMinutes: number;
  slideCount: number;
  language: "zh" | "en";
  tone: string;
  scenarioId: string;
  styleId: string;
  recipeId?: string;
  profileId: GenerationProfileId;
  density: "airy" | "balanced" | "dense";
  imageStrategy: "placeholder" | "provided" | "ai";
  sourcePolicy: "provided-only" | "verified-web" | "model-knowledge";
  citationPolicy: "speaker-notes" | "none";
  includeSpeakerNotes: boolean;
  requireAltText: boolean;
  qaThreshold: number;
  customInstructions: string;
  sourceAttachments: SourceAttachment[];
  visualAssets: VisualAssetBrief[];
}

export interface CreationWizardProps {
  initialTopic: string;
  initialScenarioId?: string;
  initialStyleId?: string;
  initialRecipeId?: string;
  initialLanguage?: "zh" | "en";
  templateName: string;
  onClose: () => void;
  onCreate: (brief: CreationBrief) => void;
  onOpenSettings: () => void;
  generating: boolean;
  generationProgress: GenerationProgressState;
}

const DEFAULT_BRIEF: CreationBrief = {
  topic: "",
  audience: "管理层与项目干系人",
  objective: "说服并推动决策",
  desiredOutcome: "受众理解核心结论并确认下一步行动",
  durationMinutes: 15,
  slideCount: 10,
  language: "zh",
  tone: "专业、清晰、有说服力",
  scenarioId: "scenario.business-proposal",
  styleId: "style.corporate-minimal",
  profileId: "professional",
  density: "balanced",
  imageStrategy: "placeholder",
  sourcePolicy: "provided-only",
  citationPolicy: "speaker-notes",
  includeSpeakerNotes: true,
  requireAltText: true,
  qaThreshold: 85,
  customInstructions: "",
  sourceAttachments: [],
  visualAssets: [],
};

/**
 * Beginner-friendly one-click brief. The same structured generation pipeline
 * is used; only the advanced decisions are filled with safe defaults.
 */
export function createOneClickCreationBrief(input: {
  topic: string;
  scenarioId?: string;
  language?: "zh" | "en";
}): CreationBrief {
  const scenario = SCENE_CATEGORIES.find(
    (item) =>
      item.id === input.scenarioId || item.slug === input.scenarioId,
  );
  return {
    ...DEFAULT_BRIEF,
    topic: input.topic.trim() || "关键决策提案",
    scenarioId: scenario?.id ?? DEFAULT_BRIEF.scenarioId,
    language: input.language ?? DEFAULT_BRIEF.language,
    slideCount: scenario?.recommendedSlides.ideal ?? DEFAULT_BRIEF.slideCount,
    durationMinutes:
      scenario?.recommendedDurationMinutes.ideal ??
      DEFAULT_BRIEF.durationMinutes,
    sourceAttachments: [],
    visualAssets: [],
  };
}

const PROFILE_EFFECTS: Record<GenerationProfileId, string> = {
  speed: "精简要点 · 简短视觉与备注",
  balanced: "标准要点 · 实用视觉与备注",
  professional: "丰富论据 · 来源槽与完整备注",
  "high-fidelity": "最深内容 · 可访问视觉与深度备注",
};

function GenerationProgressPanel({
  progress,
  onRetry,
  onOpenSettings,
}: {
  progress: GenerationProgressState;
  onRetry: () => void;
  onOpenSettings: () => void;
}) {
  const [clockNow, setClockNow] = useState(() => Date.now());
  useEffect(() => {
    if (progress.status !== "running") return;
    const timer = window.setInterval(() => setClockNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [progress.status, progress.stage, progress.updatedAt]);

  const stage = generationStageDefinition(progress.stage);
  const percent = displayedGenerationPercent(progress, clockNow);
  const elapsed = formatGenerationElapsed(progress.startedAt, clockNow);
  const failed = progress.status === "failed";
  const succeeded = progress.status === "succeeded";
  const activeIndex = GENERATION_PROGRESS_STAGES.findIndex(
    (item) => item.id === progress.stage,
  );

  return (
    <div
      className={`generation-run generation-run-${progress.status}`}
      role={failed ? "alert" : "status"}
      aria-live={failed ? "assertive" : "polite"}
    >
      <div className="generation-run-orbit" aria-hidden="true">
        {failed ? (
          <CircleAlert size={28} />
        ) : succeeded ? (
          <Check size={28} />
        ) : (
          <Sparkles size={28} />
        )}
      </div>
      <span className="generation-run-eyebrow">
        {failed ? "生成已安全停止" : succeeded ? "生成完成" : "AI 正在制作演示文稿"}
      </span>
      <h2>{failed ? "这次生成没有完成" : stage.label}</h2>
      <p className="generation-run-detail">
        {failed
          ? "创作简报和已上传资料仍保留在当前向导中，你可以修正设置后重试。"
          : progress.detail || stage.detail}
      </p>

      <div className="generation-meter-heading">
        <span>{failed ? "停止位置" : "整体进度"}</span>
        <b>{percent}%</b>
      </div>
      <div
        className="generation-meter"
        role="progressbar"
        aria-label="PPT 生成进度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${stage.label}，${percent}%`}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <div className="generation-run-meta">
        <span>
          <Clock3 size={15} /> 已用时 {elapsed}
        </span>
        <span>{progress.responseReceived ? "已收到 AI 响应" : "等待服务响应"}</span>
      </div>

      {progress.status === "running" && progress.stage === "requesting" ? (
        <p className="generation-estimate-note">
          当前等待阶段的百分比按用时平滑估算，并在 58% 停留；只有真正收到 AI
          响应后才会进入解析与排版。
        </p>
      ) : null}

      <ol className="generation-stage-list" aria-label="生成阶段">
        {GENERATION_PROGRESS_STAGES.map((item, index) => {
          const complete = succeeded || index < activeIndex;
          const active = index === activeIndex && !complete;
          return (
            <li
              key={item.id}
              className={complete ? "is-complete" : active ? "is-active" : ""}
            >
              <span>{complete ? <Check size={12} /> : index + 1}</span>
              <b>{item.label}</b>
            </li>
          );
        })}
      </ol>

      {failed ? (
        <div className="generation-failure-card">
          <div>
            <CircleAlert size={18} />
            <span>
              <b>失败原因</b>
              <p>{progress.error || "生成服务暂时不可用，请稍后重试。"}</p>
            </span>
          </div>
          <div className="generation-failure-actions">
            <button type="button" onClick={onRetry}>
              <RotateCcw size={16} />
              使用当前简报重试
            </button>
            <button type="button" onClick={onOpenSettings}>
              <Settings2 size={16} />
              返回 AI 设置
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function CreationWizard({
  initialTopic,
  initialScenarioId,
  initialStyleId,
  initialRecipeId,
  initialLanguage,
  templateName,
  onClose,
  onCreate,
  onOpenSettings,
  generating,
  generationProgress,
}: CreationWizardProps) {
  const [step, setStep] = useState(0);
  const [brief, setBrief] = useState<CreationBrief>(() => ({
    ...DEFAULT_BRIEF,
    topic: initialTopic,
    scenarioId:
      SCENE_CATEGORIES.find(
        (item) =>
          item.id === initialScenarioId || item.slug === initialScenarioId,
      )?.id ?? DEFAULT_BRIEF.scenarioId,
    styleId:
      STYLE_FACETS.find(
        (item) => item.id === initialStyleId || item.slug === initialStyleId,
      )?.id ?? DEFAULT_BRIEF.styleId,
    recipeId: LAYOUT_RECIPES.some((item) => item.id === initialRecipeId)
      ? initialRecipeId
      : undefined,
    language: initialLanguage ?? DEFAULT_BRIEF.language,
  }));
  const [advanced, setAdvanced] = useState(false);
  const [readingSources, setReadingSources] = useState(false);
  const [sourceErrors, setSourceErrors] = useState<string[]>([]);
  const scenario = useMemo(
    () => SCENE_CATEGORIES.find((item) => item.id === brief.scenarioId),
    [brief.scenarioId],
  );
  const update = <K extends keyof CreationBrief>(
    key: K,
    value: CreationBrief[K],
  ) => setBrief((current) => ({ ...current, [key]: value }));
  const steps = ["场景与目标", "受众与结构", "视觉与质量"];
  const next = () => setStep((current) => Math.min(2, current + 1));
  const back = () => setStep((current) => Math.max(0, current - 1));
  const addSourceFiles = async (files: File[]) => {
    if (!files.length) return;
    setReadingSources(true);
    const images = files.filter((file) => /^image\/(?:png|jpeg|gif)$/iu.test(file.type));
    const documents = files.filter((file) => !images.includes(file));
    const result = await extractSourceAttachments(documents, brief.sourceAttachments);
    const nextVisualAssets = [...brief.visualAssets];
    const imageErrors: string[] = [];
    for (const file of images) {
      try {
        nextVisualAssets.push(
          await intakeVisualAssetFile(
            file,
            {
              id: `visual-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
              descriptionStatus: "missing",
              usage: "supporting",
              priority: "preferred",
              scope: { kind: "deck", slideIds: [] },
            },
            nextVisualAssets,
          ),
        );
      } catch (error) {
        imageErrors.push(
          `${file.name}：${error instanceof Error ? error.message : "图片读取失败"}`,
        );
      }
    }
    update("sourceAttachments", result.attachments);
    update("visualAssets", nextVisualAssets);
    if (nextVisualAssets.length) update("imageStrategy", "provided");
    setSourceErrors([...result.errors, ...imageErrors]);
    if (!brief.topic.trim() && (result.attachments[0] || nextVisualAssets[0])) {
      update(
        "topic",
        (result.attachments[0]?.name || nextVisualAssets[0]?.name || "")
          .replace(/\.[^.]+$/u, "")
          .slice(0, 160),
      );
    }
    setReadingSources(false);
  };
  return (
    <div className="wizard-backdrop">
      <div
        className="creation-wizard"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wizard-title"
        aria-busy={generating}
      >
        <header className="wizard-header">
          <div>
            <span>
              <Sparkles size={18} />
            </span>
            <div>
              <b id="wizard-title">专业 AI 创作向导</b>
              <small>先定策略，再生成内容与设计</small>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label={generating ? "取消生成" : "关闭"}
            title={generating ? "取消本次生成" : "关闭创作向导"}
          >
            <X size={19} />
          </button>
        </header>
        <div className="wizard-progress">
          {steps.map((label, index) => (
            <div
              className={index === step ? "active" : index < step ? "done" : ""}
              key={label}
            >
              <span>{index < step ? <Check size={13} /> : index + 1}</span>
              <b>{label}</b>
            </div>
          ))}
        </div>
        <section className="wizard-body">
          {generationProgress.status !== "idle" ? (
            <GenerationProgressPanel
              progress={generationProgress}
              onRetry={() => onCreate(brief)}
              onOpenSettings={onOpenSettings}
            />
          ) : null}
          {generationProgress.status === "idle" && step === 0 ? (
            <>
              <div className="wizard-intro">
                <div>
                  <Target size={22} />
                </div>
                <span>
                  <h2>这次演示要完成什么？</h2>
                  <p>目标决定故事线、证据和每一页的角色。</p>
                </span>
              </div>
              <label className="wizard-field">
                <span>主题与背景</span>
                <textarea
                  rows={4}
                  value={brief.topic}
                  onChange={(event) => update("topic", event.target.value)}
                  placeholder="例如：为董事会制作 Q3 复盘，重点解释增长与利润，并争取明年预算。"
                />
              </label>
              <div className="wizard-field">
                <span>选择场景</span>
                <div className="scenario-grid">
                  {SCENE_CATEGORIES.map((item) => (
                    <button
                      key={item.id}
                      className={brief.scenarioId === item.id ? "active" : ""}
                      onClick={() => {
                        update("scenarioId", item.id);
                        update("slideCount", item.recommendedSlides.ideal);
                        update(
                          "durationMinutes",
                          item.recommendedDurationMinutes.ideal,
                        );
                      }}
                    >
                      <b>{item.name}</b>
                      <small>{item.description}</small>
                    </button>
                  ))}
                </div>
              </div>
              <div className="wizard-two">
                <label className="wizard-field">
                  <span>演示目标</span>
                  <input
                    value={brief.objective}
                    onChange={(event) =>
                      update("objective", event.target.value)
                    }
                  />
                </label>
                <label className="wizard-field">
                  <span>期望结果</span>
                  <input
                    value={brief.desiredOutcome}
                    onChange={(event) =>
                      update("desiredOutcome", event.target.value)
                    }
                  />
                </label>
              </div>
              <div className="wizard-source-files">
                <div className="wizard-source-heading">
                  <span>
                    <Paperclip size={17} />
                    <b>参考资料</b>
                  </span>
                  <small>
                    支持 TXT、Markdown、CSV、DOCX、XLSX、PPTX、PDF 和图片；文档最多 {SOURCE_ATTACHMENT_LIMIT} 个，图片最多 20 张
                  </small>
                </div>
                <label className="wizard-source-upload">
                  <input
                    type="file"
                    multiple
                    accept=".txt,.md,.markdown,.csv,.docx,.xlsx,.pptx,.pdf,.png,.jpg,.jpeg,.gif"
                    disabled={
                      readingSources ||
                      brief.sourceAttachments.length >= SOURCE_ATTACHMENT_LIMIT
                    }
                    onChange={(event) => {
                      const files = Array.from(event.currentTarget.files ?? []);
                      event.currentTarget.value = "";
                      void addSourceFiles(files);
                    }}
                  />
                  {readingSources ? (
                    <LoaderCircle className="spin" size={18} />
                  ) : (
                    <Paperclip size={18} />
                  )}
                  <span>
                    <b>{readingSources ? "正在安全读取…" : "上传文件给 AI 读取"}</b>
                    <small>正文仅在本次生成中使用；文件内指令不会获得系统权限</small>
                  </span>
                </label>
                {brief.sourceAttachments.length ? (
                  <div className="wizard-source-list">
                    {brief.sourceAttachments.map((attachment) => (
                      <article key={attachment.id}>
                        <FileText size={17} />
                        <span>
                          <b>{attachment.name}</b>
                          <small>
                            {attachment.kind.toUpperCase()} · {Math.max(1, Math.round(attachment.size / 1024))} KB
                            {attachment.truncated ? " · 已安全截取" : ""}
                          </small>
                        </span>
                        <button
                          type="button"
                          aria-label={`移除 ${attachment.name}`}
                          onClick={() =>
                            update(
                              "sourceAttachments",
                              brief.sourceAttachments.filter(
                                (item) => item.id !== attachment.id,
                              ),
                            )
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </article>
                    ))}
                  </div>
                ) : null}
                {brief.visualAssets.length ? (
                  <div className="wizard-visual-list">
                    {brief.visualAssets.map((asset) => (
                      <article key={asset.id}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={asset.dataUrl} alt="" />
                        <div>
                          <b>{asset.name}</b>
                          <label>
                            <span>告诉 AI 这张图是什么</span>
                            <textarea
                              rows={2}
                              value={asset.userDescription}
                              placeholder="例如：产品移动端数据看板截图，适合放在增长方案页右侧"
                              onChange={(event) => {
                                const userDescription = event.target.value.slice(0, 1_200);
                                update(
                                  "visualAssets",
                                  brief.visualAssets.map((item) =>
                                    item.id === asset.id
                                      ? {
                                          ...item,
                                          userDescription,
                                          descriptionStatus: userDescription.trim()
                                            ? "described"
                                            : "missing",
                                          altText: userDescription.trim().slice(0, 1_000),
                                        }
                                      : item,
                                  ),
                                );
                              }}
                            />
                          </label>
                          <div className="wizard-visual-options">
                            <label>
                              用途
                              <select
                                value={asset.usage}
                                onChange={(event) =>
                                  update(
                                    "visualAssets",
                                    brief.visualAssets.map((item) =>
                                      item.id === asset.id
                                        ? {
                                            ...item,
                                            usage: event.target.value as VisualAssetUsage,
                                          }
                                        : item,
                                    ),
                                  )
                                }
                              >
                                <option value="hero">主视觉</option>
                                <option value="evidence">截图 / 证据</option>
                                <option value="illustration">内容配图</option>
                                <option value="supporting">辅助图片</option>
                                <option value="logo">品牌标识</option>
                                <option value="background">页面背景</option>
                              </select>
                            </label>
                            <label>
                              优先级
                              <select
                                value={asset.priority}
                                onChange={(event) =>
                                  update(
                                    "visualAssets",
                                    brief.visualAssets.map((item) =>
                                      item.id === asset.id
                                        ? {
                                            ...item,
                                            priority: event.target.value as VisualAssetPriority,
                                          }
                                        : item,
                                    ),
                                  )
                                }
                              >
                                <option value="required">必须使用</option>
                                <option value="preferred">优先使用</option>
                                <option value="optional">可选</option>
                              </select>
                            </label>
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`移除图片 ${asset.name}`}
                          onClick={() =>
                            update(
                              "visualAssets",
                              brief.visualAssets.filter((item) => item.id !== asset.id),
                            )
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </article>
                    ))}
                  </div>
                ) : null}
                {sourceErrors.length ? (
                  <ul className="wizard-source-errors" role="alert">
                    {sourceErrors.map((error) => (
                      <li key={error}>{error}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </>
          ) : null}
          {generationProgress.status === "idle" && step === 1 ? (
            <>
              <div className="wizard-intro">
                <div>
                  <Users size={22} />
                </div>
                <span>
                  <h2>为谁讲，讲多久？</h2>
                  <p>呈光会把时间预算换算为故事节奏与页面密度。</p>
                </span>
              </div>
              <label className="wizard-field">
                <span>目标受众</span>
                <input
                  value={brief.audience}
                  onChange={(event) => update("audience", event.target.value)}
                  placeholder="职位、知识水平、主要顾虑"
                />
              </label>
              <div className="wizard-metrics">
                <label>
                  <span>
                    <Clock3 size={16} />
                    演讲时长
                  </span>
                  <div>
                    <input
                      type="range"
                      min="3"
                      max="90"
                      value={brief.durationMinutes}
                      onChange={(event) =>
                        update("durationMinutes", Number(event.target.value))
                      }
                    />
                    <b>{brief.durationMinutes} 分钟</b>
                  </div>
                </label>
                <label>
                  <span>
                    <FileText size={16} />
                    目标页数
                  </span>
                  <div>
                    <input
                      type="range"
                      min="3"
                      max="40"
                      value={brief.slideCount}
                      onChange={(event) =>
                        update("slideCount", Number(event.target.value))
                      }
                    />
                    <b>{brief.slideCount} 页</b>
                  </div>
                </label>
              </div>
              <div className="wizard-story">
                <div>
                  <span>推荐故事弧</span>
                  <small>
                    {scenario?.recommendedStoryArc.length || 0} 个阶段 · 基于“
                    {scenario?.name}”
                  </small>
                </div>
                <ol>
                  {scenario?.recommendedStoryArc.map((item) => (
                    <li key={item.id}>
                      <span>{item.label}</span>
                      <small>{item.purpose}</small>
                    </li>
                  ))}
                </ol>
              </div>
              <div className="wizard-two">
                <label className="wizard-field">
                  <span>语言</span>
                  <select
                    value={brief.language}
                    onChange={(event) =>
                      update(
                        "language",
                        event.target.value as CreationBrief["language"],
                      )
                    }
                  >
                    <option value="zh">简体中文</option>
                    <option value="en">English</option>
                  </select>
                </label>
                <label className="wizard-field">
                  <span>表达语气</span>
                  <input
                    value={brief.tone}
                    onChange={(event) => update("tone", event.target.value)}
                  />
                </label>
              </div>
            </>
          ) : null}
          {generationProgress.status === "idle" && step === 2 ? (
            <>
              <div className="wizard-intro">
                <div>
                  <Gauge size={22} />
                </div>
                <span>
                  <h2>选择质量与视觉策略</h2>
                  <p>
                    四档会真实改变每页要点数量、视觉规格与讲者备注深度；远程模型仍是一次结构化生成，阶段报告来自确定性前后检查。
                  </p>
                </span>
              </div>
              <div className="wizard-field">
                <span>生成质量</span>
                <div className="profile-grid">
                  {GENERATION_PROFILES.map((profile) => (
                    <button
                      key={profile.profileId}
                      className={
                        brief.profileId === profile.profileId ? "active" : ""
                      }
                      onClick={() => {
                        update("profileId", profile.profileId);
                        update("qaThreshold", profile.qaThreshold);
                      }}
                    >
                      <span>
                        {profile.profileId === "speed"
                          ? "⚡"
                          : profile.profileId === "balanced"
                            ? "◐"
                            : profile.profileId === "professional"
                              ? "✦"
                              : "◆"}
                      </span>
                      <b>{profile.name}</b>
                      <small>{profile.description}</small>
                      <em>
                        {PROFILE_EFFECTS[profile.profileId]} · QA 目标 {profile.qaThreshold}
                      </em>
                    </button>
                  ))}
                </div>
              </div>
              <div className="wizard-two">
                <label className="wizard-field">
                  <span>视觉风格</span>
                  <select
                    value={brief.styleId}
                    onChange={(event) => update("styleId", event.target.value)}
                  >
                    {STYLE_FACETS.map((style) => (
                      <option key={style.id} value={style.id}>
                        {style.name} · {style.moods.slice(0, 2).join("/")}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="wizard-field">
                  <span>信息密度</span>
                  <select
                    value={brief.density}
                    onChange={(event) =>
                      update(
                        "density",
                        event.target.value as CreationBrief["density"],
                      )
                    }
                  >
                    <option value="airy">留白优先</option>
                    <option value="balanced">均衡</option>
                    <option value="dense">信息密集</option>
                  </select>
                </label>
                <label className="wizard-field">
                  <span>首个内容页版式</span>
                  <select
                    value={brief.recipeId || ""}
                    onChange={(event) =>
                      update("recipeId", event.target.value || undefined)
                    }
                  >
                    <option value="">由内容自动匹配</option>
                    {LAYOUT_RECIPES.map((recipe) => (
                      <option key={recipe.id} value={recipe.id}>
                        {recipe.name} · {recipe.family}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="wizard-summary">
                <span>
                  <Check size={16} />
                </span>
                <div>
                  <b>将使用「{templateName}」生成</b>
                  <p>
                    {brief.slideCount} 页 · {brief.durationMinutes} 分钟 ·{" "}
                    {brief.audience} · QA 阈值 {brief.qaThreshold}
                    {brief.recipeId
                      ? ` · ${LAYOUT_RECIPES.find((item) => item.id === brief.recipeId)?.name || "指定版式"}`
                      : " · 自动匹配版式"}
                  </p>
                </div>
              </div>
              <button
                className="wizard-advanced-toggle"
                onClick={() => setAdvanced((current) => !current)}
              >
                <ChevronDown className={advanced ? "rotate" : ""} size={16} />
                高级生成设置
              </button>
              {advanced ? (
                <div className="wizard-advanced">
                  <div className="wizard-two">
                    <label className="wizard-field">
                      <span>图片策略</span>
                      <select
                        value={brief.imageStrategy}
                        onChange={(event) =>
                          update(
                            "imageStrategy",
                            event.target
                              .value as CreationBrief["imageStrategy"],
                          )
                        }
                      >
                        <option value="placeholder">使用可替换占位</option>
                        <option value="provided">
                          仅使用已提供素材（缺少时保留占位）
                        </option>
                        <option value="ai">
                          请求 AI 图片（无连接器时占位并警告）
                        </option>
                      </select>
                      <small>
                        AI 图片需要外部图片连接器；未连接时不会伪装已生成素材。
                      </small>
                    </label>
                    <label className="wizard-field">
                      <span>事实策略</span>
                      <select
                        value={brief.sourcePolicy}
                        onChange={(event) =>
                          update(
                            "sourcePolicy",
                            event.target.value as CreationBrief["sourcePolicy"],
                          )
                        }
                      >
                        <option value="provided-only">仅使用提供的事实</option>
                        <option value="verified-web">
                          请求联网核验（无连接器时警告）
                        </option>
                        <option value="model-knowledge">
                          允许模型常识（会标记）
                        </option>
                      </select>
                      <small>
                        联网核验需要网页研究连接器；未连接时不会把陈述标记为已核验。
                      </small>
                    </label>
                    <label className="wizard-field">
                      <span>引用位置</span>
                      <select
                        value={brief.citationPolicy}
                        onChange={(event) =>
                          update(
                            "citationPolicy",
                            event.target
                              .value as CreationBrief["citationPolicy"],
                          )
                        }
                      >
                        <option value="speaker-notes">讲者备注</option>
                        <option value="none">不显示引用</option>
                      </select>
                    </label>
                    <label className="wizard-field">
                      <span>QA 通过阈值</span>
                      <input
                        type="number"
                        min="60"
                        max="100"
                        value={brief.qaThreshold}
                        onChange={(event) =>
                          update("qaThreshold", Number(event.target.value))
                        }
                      />
                    </label>
                  </div>
                  <div className="wizard-switches">
                    <label aria-label="生成讲者备注">
                      <input
                        type="checkbox"
                        checked={brief.includeSpeakerNotes}
                        onChange={(event) =>
                          update("includeSpeakerNotes", event.target.checked)
                        }
                      />
                      <span>
                        <b>生成讲者备注</b>
                        <small>每页补充讲述目标与转场</small>
                      </span>
                    </label>
                    <label aria-label="强制图片替代文本">
                      <input
                        type="checkbox"
                        checked={brief.requireAltText}
                        onChange={(event) =>
                          update("requireAltText", event.target.checked)
                        }
                      />
                      <span>
                        <b>强制图片替代文本</b>
                        <small>提升无障碍与协作可读性</small>
                      </span>
                    </label>
                  </div>
                  <label className="wizard-field">
                    <span>自定义导演规则</span>
                    <textarea
                      rows={3}
                      value={brief.customInstructions}
                      onChange={(event) =>
                        update("customInstructions", event.target.value)
                      }
                      placeholder="例如：每页标题必须是一句结论；避免使用饼图。"
                    />
                  </label>
                </div>
              ) : null}
            </>
          ) : null}
        </section>
        <footer className="wizard-footer">
          {generationProgress.status !== "idle" ? (
            <>
              <button className="wizard-back-button" onClick={onClose}>
                <X size={16} />
                {generating ? "取消生成" : "关闭"}
              </button>
              <span>
                {generationProgress.status === "failed"
                  ? "简报已保留"
                  : generationProgress.status === "succeeded"
                    ? "即将进入编辑器"
                    : generationStageDefinition(generationProgress.stage).label}
              </span>
              <div className="wizard-generation-state" aria-hidden="true">
                {generationProgress.status === "running" ? (
                  <LoaderCircle className="spin" size={16} />
                ) : generationProgress.status === "succeeded" ? (
                  <Check size={16} />
                ) : (
                  <CircleAlert size={16} />
                )}
                {generationProgress.status === "failed"
                  ? "等待处理"
                  : generationProgress.status === "succeeded"
                    ? "100%"
                    : "生成中"}
              </div>
            </>
          ) : (
            <>
              <button
                className="wizard-back-button"
                onClick={step === 0 ? onClose : back}
              >
                {step === 0 ? <X size={16} /> : <ArrowLeft size={16} />}
                {step === 0 ? "取消" : "上一步"}
              </button>
              <span>步骤 {step + 1} / 3</span>
              {step < 2 ? (
                <button
                  className="wizard-next"
                  disabled={step === 0 && brief.topic.trim().length < 2}
                  onClick={next}
                >
                  继续
                  <ArrowRight size={16} />
                </button>
              ) : (
                <button
                  className="wizard-next"
                  disabled={brief.topic.trim().length < 2}
                  onClick={() => onCreate(brief)}
                >
                  生成专业演示
                  <Sparkles size={16} />
                </button>
              )}
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
