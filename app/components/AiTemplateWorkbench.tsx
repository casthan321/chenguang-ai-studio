"use client";

import {
  Bot,
  Check,
  ChevronDown,
  Palette,
  ShieldCheck,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import { useMemo, useState } from "react";

import {
  applyStyleProfileToTemplate,
  createDescriptionStyleProfile,
  descriptionEvidence,
  mergeAiTemplateStyleDraft,
} from "@/lib/template-style-intelligence";
import type {
  Template,
  TemplateStyleEvidenceBundle,
  TemplateStyleProfile,
} from "@/lib/types";

export interface TemplateAiProviderSettings {
  provider: "local" | "deepseek" | "openai" | "compatible" | "codex-bridge";
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
}

type AiStyleResponse = {
  draft?: unknown;
  error?: string;
  provider?: string;
  model?: string;
};

function displayColor(value: string): string {
  return `#${value.replace(/^#/, "")}`;
}

function updateHex(value: string, fallback: string): string {
  const normalized = value.replace(/^#/, "").toUpperCase();
  return /^[0-9A-F]{6}$/.test(normalized) ? normalized : fallback;
}

async function requestAiStyle(
  mode: "extract" | "describe",
  evidence: TemplateStyleEvidenceBundle,
  provider: TemplateAiProviderSettings,
  description?: string,
): Promise<AiStyleResponse> {
  const response = await fetch("/api/templates/style", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mode,
      description,
      evidence,
      provider: provider.provider,
      apiKey: provider.apiKey || undefined,
      baseUrl: provider.baseUrl || undefined,
      model: provider.model || undefined,
      timeoutMs: provider.timeoutMs,
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as AiStyleResponse;
  if (!response.ok || !payload.draft) {
    throw new Error(payload.error || "AI 没有返回可用的模板风格方案。");
  }
  return payload;
}

function StyleProvenance({ profile }: { profile: TemplateStyleProfile }) {
  return (
    <span className={`ai-template-provenance is-${profile.provenance}`}>
      {profile.provenance === "user" ? (
        <><Check size={14} />用户已确认</>
      ) : profile.provenance === "ai-suggested" ? (
        <><Bot size={14} />AI 建议，待确认</>
      ) : (
        <><Sparkles size={14} />本地智能推断，待确认</>
      )}
    </span>
  );
}

export function TemplateStyleProfileEditor({
  profile,
  evidence,
  provider,
  onChange,
}: {
  profile: TemplateStyleProfile;
  evidence: TemplateStyleEvidenceBundle;
  provider: TemplateAiProviderSettings;
  onChange: (profile: TemplateStyleProfile) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const patchProfile = (patch: Partial<TemplateStyleProfile>) =>
    onChange({ ...profile, ...patch, provenance: "user" });
  const requestStyleWithAi = async () => {
    if (provider.provider === "local") {
      setNotice("当前是本地模式：完整风格档案已生成，可直接编辑和保存；如需模型解读，请在设置中选择 DeepSeek、OpenAI 或兼容服务。");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const result = await requestAiStyle(
        evidence.source === "pptx" ? "extract" : "describe",
        evidence,
        provider,
        evidence.source === "description" ? profile.summary : undefined,
      );
      onChange(
        mergeAiTemplateStyleDraft(
          profile,
          result.draft,
          evidence,
          result.provider || provider.provider,
          result.model || provider.model,
        ),
      );
      setNotice("AI 已基于安全风格证据优化语义映射；请核对后再保存。原 PPTX、正文、备注和媒体没有发送。");
    } catch (error) {
      setNotice(`${error instanceof Error ? error.message : "AI 风格分析未完成。"} 本地分析结果仍可直接编辑和保存。`);
    } finally {
      setBusy(false);
    }
  };

  const paletteEntries = [
    ["primary", "主色"],
    ["secondary", "辅色"],
    ["accent", "强调色"],
    ["background", "背景"],
    ["surface", "卡片"],
    ["text", "正文"],
    ["muted", "弱化文字"],
  ] as const;

  return (
    <section className="ai-template-style-panel" aria-label="AI 模板风格助手">
      <header className="ai-template-style-header">
        <div>
          <span className="eyebrow"><WandSparkles size={14} />AI 风格系统</span>
          <h4>风格已经自动归纳，核对后即可保存</h4>
          <p>颜色、字体、间距、圆角、线条、背景、图表、图片与可复用装饰都在同一份可编辑档案中。</p>
        </div>
        <StyleProvenance profile={profile} />
      </header>

      <div className="ai-template-style-summary">
        <label>
          <span>风格名称</span>
          <input
            value={profile.name}
            maxLength={80}
            onChange={(event) => patchProfile({ name: event.target.value })}
          />
        </label>
        <label className="is-wide">
          <span>一句话风格说明</span>
          <textarea
            value={profile.summary}
            maxLength={500}
            rows={2}
            onChange={(event) => patchProfile({ summary: event.target.value })}
          />
        </label>
      </div>

      <div className="ai-template-palette-editor" aria-label="可编辑色板">
        {paletteEntries.map(([key, label]) => (
          <label key={key}>
            <input
              type="color"
              value={displayColor(profile.palette[key])}
              onChange={(event) =>
                patchProfile({
                  palette: {
                    ...profile.palette,
                    [key]: updateHex(event.target.value, profile.palette[key]),
                  },
                })
              }
              aria-label={label}
            />
            <span><b>{label}</b><small>#{profile.palette[key]}</small></span>
          </label>
        ))}
      </div>

      <details className="ai-template-advanced-editor">
        <summary><span><Palette size={16} />详细调整</span><small>字体、网格、形状、图片、图表和图标</small><ChevronDown size={16} /></summary>
        <div className="ai-template-field-grid">
          <label><span>标题字体</span><input value={profile.typography.headingFont} onChange={(event) => patchProfile({ typography: { ...profile.typography, headingFont: event.target.value } })} /></label>
          <label><span>正文字体</span><input value={profile.typography.bodyFont} onChange={(event) => patchProfile({ typography: { ...profile.typography, bodyFont: event.target.value } })} /></label>
          <label><span>标题字号</span><input type="number" min={22} max={64} value={profile.typography.titleSize} onChange={(event) => patchProfile({ typography: { ...profile.typography, titleSize: Number(event.target.value) } })} /></label>
          <label><span>正文字号</span><input type="number" min={14} max={32} value={profile.typography.bodySize} onChange={(event) => patchProfile({ typography: { ...profile.typography, bodySize: Number(event.target.value) } })} /></label>
          <label><span>安全边距（英寸）</span><input type="number" min={0.2} max={2} step={0.05} value={profile.geometry.safeMargin} onChange={(event) => patchProfile({ geometry: { ...profile.geometry, safeMargin: Number(event.target.value) } })} /></label>
          <label><span>内容沟槽（英寸）</span><input type="number" min={0.08} max={1.5} step={0.05} value={profile.geometry.gutter} onChange={(event) => patchProfile({ geometry: { ...profile.geometry, gutter: Number(event.target.value) } })} /></label>
          <label><span>圆角（英寸）</span><input type="number" min={0} max={0.8} step={0.02} value={profile.geometry.cornerRadius} onChange={(event) => patchProfile({ geometry: { ...profile.geometry, cornerRadius: Number(event.target.value) }, imageTreatment: { ...profile.imageTreatment, cornerRadius: Number(event.target.value) } })} /></label>
          <label><span>线条粗细</span><input type="number" min={0} max={8} step={0.25} value={profile.line.width} onChange={(event) => patchProfile({ line: { ...profile.line, width: Number(event.target.value) } })} /></label>
          <label><span>图片适配</span><select value={profile.imageTreatment.fit} onChange={(event) => patchProfile({ imageTreatment: { ...profile.imageTreatment, fit: event.target.value as "cover" | "contain" } })}><option value="cover">铺满裁切</option><option value="contain">完整显示</option></select></label>
          <label><span>图片聚焦</span><select value={profile.imageTreatment.focalPoint} onChange={(event) => patchProfile({ imageTreatment: { ...profile.imageTreatment, focalPoint: event.target.value as TemplateStyleProfile["imageTreatment"]["focalPoint"] } })}><option value="center">居中</option><option value="subject-aware">主体优先</option><option value="face-aware">人物优先</option></select></label>
          <label><span>图标风格</span><select value={profile.iconStyle.treatment} onChange={(event) => patchProfile({ iconStyle: { ...profile.iconStyle, treatment: event.target.value as TemplateStyleProfile["iconStyle"]["treatment"] } })}><option value="outline">线性</option><option value="filled">填充</option><option value="duotone">双色</option><option value="mixed">混合</option></select></label>
          <label><span>背景处理</span><select value={profile.background.treatment} onChange={(event) => patchProfile({ background: { ...profile.background, treatment: event.target.value as TemplateStyleProfile["background"]["treatment"] } })}><option value="solid">纯色</option><option value="alternating">交替背景</option><option value="gradient">渐变</option><option value="image-led">图片主导</option></select></label>
        </div>
        <div className="ai-template-rule-editor">
          <b>自动设计规则</b>
          {profile.rules.map((rule, index) => (
            <input
              key={`${index}-${rule.slice(0, 12)}`}
              value={rule}
              maxLength={240}
              onChange={(event) => {
                const rules = [...profile.rules];
                rules[index] = event.target.value;
                patchProfile({ rules });
              }}
            />
          ))}
        </div>
      </details>

      <div className="ai-template-evidence-summary">
        <span><ShieldCheck size={16} /><b>{evidence.items.filter((item) => item.provenance === "observed").length} 项已读取</b><small>来自主题、母版、版式和支持对象</small></span>
        <span><Sparkles size={16} /><b>{evidence.items.filter((item) => item.provenance === "inferred").length} 项已推断</b><small>不会冒充原稿视觉</small></span>
        <span><Palette size={16} /><b>{profile.reusableAssetRefs.length} 个装饰引用</b><small>只复用安全保留对象</small></span>
      </div>

      <div className="ai-template-style-actions">
        <button type="button" className="button" onClick={() => void requestStyleWithAi()} disabled={busy}>
          <Bot size={16} />
          {busy ? "AI 正在解读风格…" : provider.provider === "local" ? "查看 AI 优化方式" : "让 AI 优化风格"}
        </button>
        <small>AI 只收到颜色、字体、几何和对象计数等安全证据，不会收到原包、正文、备注或媒体。</small>
      </div>
      {notice ? <div className="ai-template-notice" role="status">{notice}</div> : null}
    </section>
  );
}

export function AiTemplateCreator({
  baseTemplate,
  provider,
  onCreate,
}: {
  baseTemplate: Template;
  provider: TemplateAiProviderSettings;
  onCreate: (template: Template) => void;
}) {
  const [description, setDescription] = useState("现代、专业、有视觉冲击力的科技产品发布模板，深色背景，适合大图与数据图表");
  const [profile, setProfile] = useState<TemplateStyleProfile | null>(null);
  const evidence = useMemo(() => descriptionEvidence(description), [description]);
  const generate = () => setProfile(createDescriptionStyleProfile(description, baseTemplate));
  const save = () => {
    if (!profile) return;
    const template = applyStyleProfileToTemplate(baseTemplate, profile, {
      id: `personal-ai-${Date.now()}`,
      name: profile.name,
      userConfirmed: true,
    });
    onCreate(template);
    setProfile(null);
  };
  return (
    <section className="ai-template-creator" aria-label="AI 生成个人模板">
      <header>
        <span className="eyebrow"><WandSparkles size={14} />一句话生成模板</span>
        <h2>说出想要的风格，立即得到可编辑模板</h2>
        <p>不需要写提示词：颜色、字体、图片、图表、图标、间距与背景规则会一起生成。</p>
      </header>
      <div className="ai-template-creator-input">
        <textarea
          value={description}
          maxLength={1_000}
          rows={3}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="例如：为新能源汽车发布会设计高端、克制、深色、强调大图和关键数据的模板"
        />
        <button type="button" className="button button-primary" onClick={generate} disabled={description.trim().length < 4}>
          <Sparkles size={17} />一键生成模板
        </button>
      </div>
      {profile ? (
        <>
          <TemplateStyleProfileEditor profile={profile} evidence={evidence} provider={provider} onChange={setProfile} />
          <div className="ai-template-confirm-row">
            <span><ShieldCheck size={16} />保存即表示确认这些推断风格；之后仍可在模板设计器中逐项修改。</span>
            <button type="button" className="button button-primary" onClick={save}><Check size={17} />确认并保存个人模板</button>
          </div>
        </>
      ) : null}
    </section>
  );
}
