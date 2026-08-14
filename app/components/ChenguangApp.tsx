"use client";

import {
  ArrowRight,
  Bot,
  Check,
  CircleHelp,
  Cloud,
  Code2,
  Download,
  FilePlus2,
  FileText,
  Github,
  Grid3X3,
  History,
  LayoutGrid,
  ListTree,
  LoaderCircle,
  Menu,
  MonitorPlay,
  Palette,
  Plus,
  RotateCcw,
  Search,
  Save,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  WandSparkles,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { GenerationPipelineReport } from "@/lib/generation-pipeline";
import {
  advanceGenerationProgress,
  failGenerationProgress,
  IDLE_GENERATION_PROGRESS,
  startGenerationProgress,
  type GenerationProgressState,
} from "@/lib/generation-progress";
import { buildGenerationSourcePayload } from "@/lib/generation-source-context";
import { officialProviderHostname } from "@/lib/provider-diagnostics";
import type { PptxDocumentFidelityReport } from "@/lib/pptx-document-import";
import {
  createProjectStore,
  PROJECT_VERSION_LIMIT,
  type ProjectSummary,
  type ProjectVersionSummary,
  type StoredProject,
} from "@/lib/project-store";
import {
  createStudioPublicTemplateManifest,
  studioDocumentToTemplate,
} from "@/lib/studio-template";
import {
  runStudioQa,
  applyStudioOperations,
  createStudioDocument,
  normalizeStudioDocument,
} from "@/lib/studio-core";
import {
  LAYOUT_RECIPES,
  SCENE_CATEGORIES,
  searchCatalog,
  STYLE_FACETS,
  type StudioCatalogSearchResult,
} from "@/lib/studio-catalog";
import {
  applyStyleFacetToTemplate,
  resolveTemplatePreset,
  TEMPLATE_CATALOG_PROFILES,
} from "@/lib/studio-presets";
import { createLayoutRecipeOperations } from "@/lib/studio-editing";
import { createPublicTemplateManifest } from "@/lib/template-manifest";
import { BUILT_IN_TEMPLATES } from "@/lib/templates";
import type { StudioDocument, StudioQaReport } from "@/lib/studio-types";
import type {
  DeckSpec,
  ImportedPptxMetadata,
  ImportedTemplateResult,
  Template,
} from "@/lib/types";
import {
  enrichDeckWithSourceBackedVisuals,
  hydratePremiumMedia,
} from "@/lib/visual-composer";
import { planVisualAssetPlacements } from "@/lib/visual-assets";
import {
  CLEAN_SAVE_STATE,
  createRestoredWorkingCopy,
  dirtySaveState,
  failedSaveState,
  hasUnsavedDocumentChanges,
  LatestRequestGate,
  savedSaveState,
  savingSaveState,
  type DocumentSaveState,
} from "@/lib/ux-reliability";
import {
  createOneClickCreationBrief,
  CreationWizard,
  type CreationBrief,
} from "./CreationWizard";
import {
  AiTemplateCreator,
  type TemplateAiProviderSettings,
} from "./AiTemplateWorkbench";
import {
  StudioEditor,
  type StudioProviderSettings,
  type StudioToast,
} from "./StudioEditor";
import { TemplateDesigner } from "./TemplateDesigner";
import {
  TemplateImportWorkbench,
  TemplateStructuralPreview,
} from "./TemplateImportWorkbench";
import { WorkbookStudio } from "./WorkbookStudio";

type View =
  | "home"
  | "templates"
  | "library"
  | "workbook"
  | "settings"
  | "editor"
  | "template-designer";
type Toast = StudioToast;

type ProjectStorageState = {
  mode: "loading" | "persistent" | "session";
  warning?: string;
};

type PreparedPptxImport = {
  kind: "document" | "template";
  template: Template;
  document?: StudioDocument;
  /** Editable, isolated source reference used only to compare extraction fidelity. */
  sourceDocument?: StudioDocument;
  metadata: ImportedPptxMetadata;
  warnings: string[];
  fidelity?: PptxDocumentFidelityReport;
  templateResult?: ImportedTemplateResult;
};

const waitForGenerationPaint = () =>
  new Promise<void>((resolve) => {
    if (typeof window === "undefined" || !window.requestAnimationFrame) {
      resolve();
      return;
    }
    window.requestAnimationFrame(() => resolve());
  });

const waitForGenerationCompletion = (reducedMotion: boolean) =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, reducedMotion ? 120 : 420);
  });

type ProviderSettings = StudioProviderSettings & {
  timeoutMs: number;
  reasoningEffort: "none" | "low" | "medium" | "high" | "xhigh" | "max";
  reasoningMode: "standard" | "pro";
  privacyMode: "session" | "strict";
  autoSave: boolean;
  reducedMotion: boolean;
  defaultLanguage: "zh" | "en";
  exportNotes: boolean;
  blockExportOnQa: boolean;
  experimentalWorkbook: boolean;
};

const initialProvider: ProviderSettings = {
  provider: "local",
  apiKey: "",
  baseUrl: "",
  model: "",
  timeoutMs: 45_000,
  reasoningEffort: "medium",
  reasoningMode: "standard",
  privacyMode: "session",
  autoSave: true,
  reducedMotion: false,
  defaultLanguage: "zh",
  exportNotes: true,
  blockExportOnQa: true,
  experimentalWorkbook: false,
};

const quickPrompts = [
  "产品发布",
  "季度复盘",
  "融资路演",
  "毕业答辩",
  "培训课件",
];
const homeSignals = [
  { value: "对象级", label: "页面、区块与元素都可编辑" },
  { value: "12 类", label: "AI 动作覆盖每个细节" },
  { value: "18 项", label: "专业生成参数可逐项控制" },
  { value: "开放", label: "GitHub 模板协议与匿名下载" },
];

function safeParse<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    return JSON.parse(localStorage.getItem(key) || "") as T;
  } catch {
    return fallback;
  }
}

function persistPersonalTemplates(templates: Template[]): string | undefined {
  try {
    localStorage.setItem("chenguang-templates", JSON.stringify(templates));
    return undefined;
  } catch {
    return "模板包含较大的品牌素材，已保留在当前会话但未能写入浏览器模板库；请立即下载投稿包备份。";
  }
}

function normalizeImportedTemplate(
  template: Template,
  index: number,
): Template {
  return {
    ...template,
    id: template.id || `imported-${Date.now()}-${index}`,
    name: template.name || "我的 PPT 模板",
    description: template.description || "从现有演示中提取的主题与版式",
    author: template.author || "我的模板",
    tags: template.tags?.length ? template.tags : ["个人", "已提取"],
  };
}

function Logo() {
  return (
    <span className="brand" aria-label="呈光 AI">
      <span className="brand-mark" aria-hidden="true">
        <Sparkles size={18} />
      </span>
      <span>呈光</span>
      <span className="brand-ai">AI</span>
    </span>
  );
}

function Button({
  children,
  variant = "secondary",
  className = "",
  loading = false,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "dark";
  loading?: boolean;
}) {
  return (
    <button className={`button button-${variant} ${className}`} {...props}>
      {loading ? <LoaderCircle className="spin" size={17} /> : null}
      {children}
    </button>
  );
}

function TemplateArtwork({
  template,
  large = false,
}: {
  template: Template;
  large?: boolean;
}) {
  const importedLayout = template.studioDesignSystem?.layouts?.[0];
  const importedMaster = importedLayout?.masterId
    ? template.studioDesignSystem?.importedMasters?.find(
        (master) => master.id === importedLayout.masterId,
      )
    : template.studioDesignSystem?.importedMasters?.[0];
  if (template.pageSize && (importedLayout || importedMaster)) {
    return (
      <div
        className={`template-art template-art-structural ${large ? "template-art-large" : ""}`}
        aria-label={`${template.name} 已提取结构预览`}
      >
        <TemplateStructuralPreview
          pageSize={template.pageSize}
          master={importedMaster}
          layout={importedLayout}
          label={`${template.name} 的实际母版与版式结构`}
        />
        <span className="template-art-structure-label">
          {importedLayout?.name || importedMaster?.name || "已提取结构"}
        </span>
      </div>
    );
  }
  return (
    <div
      className={`template-art ${large ? "template-art-large" : ""}`}
      style={{
        background: `#${template.colors.background.replace(/^#/, "")}`,
        color: `#${template.colors.text.replace(/^#/, "")}`,
        ["--template-primary" as string]: `#${template.colors.primary.replace(/^#/, "")}`,
        ["--template-accent" as string]: `#${template.colors.accent.replace(/^#/, "")}`,
      }}
      aria-label={`${template.name} 模板预览`}
    >
      <div className="template-kicker">演示模板 / 01</div>
      <div className="template-art-main">
        <span className="template-rule" />
        <strong>
          让想法
          <br />
          被看见
        </strong>
        <p>让好想法被清晰、漂亮地表达。</p>
      </div>
      <div className="template-orbit" />
      <div className="template-number">01</div>
    </div>
  );
}

function Header({
  view,
  onView,
  onSettings,
}: {
  view: View;
  onView: (view: View) => void;
  onSettings: () => void;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  return (
    <header className="app-header">
      <button className="brand-button" onClick={() => onView("home")}>
        <Logo />
      </button>
      <nav
        className={mobileOpen ? "main-nav main-nav-open" : "main-nav"}
        aria-label="主导航"
      >
        <button
          className={view === "home" ? "active" : ""}
          onClick={() => {
            onView("home");
            setMobileOpen(false);
          }}
        >
          创作中心
        </button>
        <button
          className={view === "templates" ? "active" : ""}
          onClick={() => {
            onView("templates");
            setMobileOpen(false);
          }}
        >
          模板与版式
        </button>
        <button
          className={view === "library" ? "active" : ""}
          onClick={() => {
            onView("library");
            setMobileOpen(false);
          }}
        >
          我的演示
        </button>
        <button
          className={view === "workbook" ? "active" : ""}
          onClick={() => {
            onView("workbook");
            setMobileOpen(false);
          }}
        >
          Excel 工作簿
        </button>
      </nav>
      <div className="header-actions">
        <button
          className="provider-chip"
          onClick={onSettings}
          aria-label="打开 AI 设置"
        >
          <span className="status-dot" />
          AI 导演已就绪
        </button>
        <button className="icon-button" onClick={onSettings} aria-label="设置">
          <Settings2 size={19} />
        </button>
        <button className="avatar" aria-label="个人账户">
          光
        </button>
        <button
          className="mobile-menu icon-button"
          onClick={() => setMobileOpen(!mobileOpen)}
          aria-label="打开菜单"
        >
          <Menu size={20} />
        </button>
      </div>
    </header>
  );
}

function HomeView({
  topic,
  setTopic,
  selectedScenario,
  setSelectedScenario,
  onCreate,
  onOneClickCreate,
  onTemplates,
  onImport,
  onWorkbook,
  importedName,
}: {
  topic: string;
  setTopic: (value: string) => void;
  selectedScenario: string;
  setSelectedScenario: (value: string) => void;
  onCreate: () => void;
  onOneClickCreate: () => void;
  onTemplates: () => void;
  onImport: () => void;
  onWorkbook: () => void;
  importedName?: string;
}) {
  return (
    <main className="home-view home-pro">
      <section className="hero-pro">
        <div className="hero-pro-copy">
          <div className="eyebrow">
            <span>
              <Sparkles size={14} />
            </span>
            AI 原生专业演示创作平台
          </div>
          <h1>
            <span className="hero-title-line">从故事线到每个元素，</span>
            <span className="hero-title-line hero-title-accent">
              都由你和 AI 共同决定
            </span>
          </h1>
          <p>
            不是再做一个“一键生成器”。先确定受众、目标与证据，再在对象级画布里编辑文字、数据、图表、版式和品牌。
          </p>
          <div className="home-create-card">
            <div className="home-create-tabs">
              <button className="active">
                <WandSparkles size={15} />
                AI 创建
              </button>
              <button onClick={onTemplates}>
                <LayoutGrid size={15} />
                从模板开始
              </button>
              <button onClick={onImport}>
                <Upload size={15} />
                导入 PPTX
              </button>
              <button onClick={onWorkbook}>
                <Grid3X3 size={15} />
                Excel 工作簿
              </button>
            </div>
            <textarea
              value={topic}
              onChange={(event) => setTopic(event.target.value)}
              placeholder="例如：为董事会制作一份 12 分钟的 Q3 业务复盘，受众关心利润，现有事实是收入增长 18%……"
              rows={4}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter")
                  onCreate();
              }}
            />
            <div className="home-create-footer">
              <div>
                <span>场景</span>
                <select
                  value={selectedScenario}
                  onChange={(event) => setSelectedScenario(event.target.value)}
                >
                  {SCENE_CATEGORIES.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                variant="primary"
                onClick={onOneClickCreate}
                disabled={!topic.trim()}
              >
                一键生成完整 PPT
                <Sparkles size={17} />
              </Button>
              <Button variant="secondary" onClick={onCreate}>
                高级设置
                <ArrowRight size={17} />
              </Button>
            </div>
          </div>
          <div className="suggestions">
            <span>快速开始：</span>
            {quickPrompts.map((prompt) => (
              <button key={prompt} onClick={() => setTopic(`${prompt}：`)}>
                {prompt}
              </button>
            ))}
          </div>
          <div className="privacy-note">
            <ShieldCheck size={16} />
            默认仅保存在当前设备；AI 修改先显示差异，确认后才写入。
            {importedName ? ` 已载入「${importedName}」。` : ""}
          </div>
        </div>
        <div className="hero-pro-stage">
          <div className="studio-preview-shell">
            <div className="studio-preview-top">
              <i />
              <i />
              <i />
              <span>呈光编辑工作台</span>
              <b>质检 92</b>
            </div>
            <div className="studio-preview-grid">
              <aside>
                <small>故事线</small>
                {["结论", "市场", "洞察", "策略", "行动"].map((item, index) => (
                  <div className={index === 2 ? "active" : ""} key={item}>
                    <span>{index + 1}</span>
                    <b>{item}</b>
                  </div>
                ))}
              </aside>
              <main>
                <div className="preview-canvas-pro">
                  <span className="preview-label">关键洞察</span>
                  <h2>增长来自更清晰的选择</h2>
                  <p>把复杂信息转化为一个可执行的结论。</p>
                  <div className="preview-metric">
                    <strong>38%</strong>
                    <small>核心业务增幅</small>
                  </div>
                  <div className="preview-bars">
                    {[44, 58, 52, 72, 81, 94].map((height, index) => (
                      <i style={{ height: `${height}%` }} key={index} />
                    ))}
                  </div>
                  <div className="preview-selected">
                    <span>图表 · 可编辑</span>
                    <i />
                    <i />
                    <i />
                    <i />
                  </div>
                </div>
              </main>
              <aside className="preview-inspector">
                <small>元素属性</small>
                <div className="preview-inspector-field">
                  位置
                  <div>
                    <span>X 0.85</span>
                    <span>Y 1.72</span>
                  </div>
                </div>
                <div className="preview-inspector-field">
                  数据颜色
                  <i style={{ background: "#655ceb" }} />
                  <i style={{ background: "#19b8aa" }} />
                </div>
                <button>
                  <Sparkles size={13} />让 AI 优化此图表
                </button>
              </aside>
            </div>
          </div>
          <div className="preview-float-card float-ai">
            <Sparkles size={16} />
            <span>
              <b>AI 提案已准备</b>
              <small>3 项变更 · 应用前预览</small>
            </span>
          </div>
          <div className="preview-float-card float-qa">
            <Check size={16} />
            <span>
              <b>导出质检通过</b>
              <small>无越界 · 无低对比度</small>
            </span>
          </div>
        </div>
      </section>
      <section className="proof-strip proof-pro">
        {homeSignals.map((signal) => (
          <article key={signal.value}>
            <strong>{signal.value}</strong>
            <span>{signal.label}</span>
          </article>
        ))}
      </section>
      <section className="feature-system">
        <div className="section-heading">
          <div>
            <span className="section-kicker">一套系统，掌控每个细节</span>
            <h2>新手够简单，专家够深入</h2>
          </div>
        </div>
        <div className="feature-system-grid">
          <article>
            <span>
              <ListTree />
            </span>
            <b>故事与页面系统</b>
            <p>先构建目标、受众、故事弧和页面角色，再进入设计。</p>
            <em>章节 · 页面 · 讲者备注</em>
          </article>
          <article>
            <span>
              <Layers3Icon />
            </span>
            <b>对象级专业画布</b>
            <p>从区块到文本、形状、图表和表格，每个细节都能选择与精调。</p>
            <em>拖拽 · 属性 · 撤销/重做</em>
          </article>
          <article>
            <span>
              <Bot />
            </span>
            <b>上下文 AI 导演</b>
            <p>整稿、页面、区块或元素都能请求 AI，变更先显示差异与风险。</p>
            <em>12 类动作 · 结构化提案</em>
          </article>
          <article>
            <span>
              <Palette />
            </span>
            <b>模板设计系统</b>
            <p>编辑主题令牌、母版、版式、组件、品牌和约束。</p>
            <em>可复用 · 可导出 · 可投稿</em>
          </article>
        </div>
      </section>
    </main>
  );
}

function Layers3Icon() {
  return <Grid3X3 />;
}

function TemplateMarket({
  templates,
  selectedId,
  provider,
  onSelect,
  onUse,
  onTemplateCreated,
  onDownload,
  onCatalogUse,
  onImportClick,
  onGithub,
}: {
  templates: Template[];
  selectedId: string;
  provider: TemplateAiProviderSettings;
  onSelect: (id: string) => void;
  onUse: (id: string) => void;
  onTemplateCreated: (template: Template) => void;
  onDownload: (template: Template) => void;
  onCatalogUse: (result: StudioCatalogSearchResult) => void;
  onImportClick: () => void;
  onGithub: () => void;
}) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<
    "templates" | "scenes" | "layouts" | "styles"
  >("templates");
  const [filter, setFilter] = useState("全部");
  const catalogResults = useMemo(
    () => searchCatalog(query).slice(0, 48),
    [query],
  );
  const filteredTemplates = templates.filter(
    (template) =>
      `${template.name} ${template.description} ${template.category} ${(template.tags || []).join(" ")}`
        .toLowerCase()
        .includes(query.toLowerCase()) &&
      (filter === "全部" ||
        template.category === filter ||
        template.tags.includes(filter) ||
        (filter === "我的" && template.source.kind !== "built-in")),
  );
  const categories = [
    "全部",
    ...new Set(templates.map((template) => template.category)),
    "我的",
  ];
  const renderCatalogCard = (result: StudioCatalogSearchResult) => (
    <article className="catalog-meta-card" key={result.item.id}>
      <span>
        {result.item.kind === "scenario"
          ? "场景"
          : result.item.kind === "recipe"
            ? "版式"
            : result.item.kind === "style"
              ? "风格"
              : result.item.kind}
      </span>
      <h3>{result.item.name}</h3>
      <p>{result.item.description}</p>
      <div>
        {result.item.tags.slice(0, 4).map((tag) => (
          <em key={tag}>{tag}</em>
        ))}
      </div>
      <button onClick={() => onCatalogUse(result)}>
        {result.item.kind === "scenario"
          ? "用此场景创作"
          : result.item.kind === "style"
            ? "用此风格创作"
            : "应用此版式创作"}
        <ArrowRight size={14} />
      </button>
    </article>
  );
  const visibleCatalog = catalogResults.filter((result) =>
    kind === "scenes"
      ? result.item.kind === "scenario"
      : kind === "styles"
        ? result.item.kind === "style"
        : result.item.kind === "recipe" &&
          result.item.source.kind === "recipe" &&
          result.item.source.recipeKind === "layout",
  );
  return (
    <main className="market-view page-shell">
      <div className="page-title-row">
        <div>
          <div className="eyebrow">
            <LayoutGrid size={14} />
            分类、模板、版式与组件
          </div>
          <h1>
            按内容关系选择设计，
            <br />
            而不是只挑一张封面
          </h1>
          <p>10 类场景、8 种风格、16 套专业版式和开放 GitHub 模板生态。</p>
        </div>
        <div className="page-actions">
          <Button onClick={onImportClick}>
            <Upload size={17} />
            提取我的模板
          </Button>
          <Button variant="dark" onClick={onGithub}>
            <Github size={17} />从 GitHub 导入
          </Button>
        </div>
      </div>
      <div className="catalog-kind-tabs">
        <button
          className={kind === "templates" ? "active" : ""}
          onClick={() => setKind("templates")}
        >
          模板
        </button>
        <button
          className={kind === "scenes" ? "active" : ""}
          onClick={() => setKind("scenes")}
        >
          场景
        </button>
        <button
          className={kind === "layouts" ? "active" : ""}
          onClick={() => setKind("layouts")}
        >
          版式与组件
        </button>
        <button
          className={kind === "styles" ? "active" : ""}
          onClick={() => setKind("styles")}
        >
          视觉风格
        </button>
      </div>
      {kind === "templates" && templates.length ? (
        <AiTemplateCreator
          baseTemplate={
            templates.find((template) => template.id === selectedId) ||
            templates[0]
          }
          provider={provider}
          onCreate={onTemplateCreated}
        />
      ) : null}
      <div className="market-toolbar">
        <label className="search-box">
          <Search size={18} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索中文、英文、拼音、行业或用途"
          />
        </label>
        {kind === "templates" ? (
          <div className="filter-pills">
            {categories.map((item) => (
              <button
                className={filter === item ? "active" : ""}
                key={item}
                onClick={() => setFilter(item)}
              >
                {item}
              </button>
            ))}
          </div>
        ) : (
          <span className="catalog-result-count">
            {visibleCatalog.length} 个匹配结果
          </span>
        )}
      </div>
      {kind === "templates" ? (
        <div className="market-grid">
          {filteredTemplates.map((template) => (
            <article
              className={`market-card ${selectedId === template.id ? "selected" : ""}`}
              key={template.id}
            >
              <button
                className="art-button"
                onClick={() => onSelect(template.id)}
              >
                <TemplateArtwork template={template} large />
              </button>
              <div className="market-card-body">
                <div>
                  <h3>{template.name}</h3>
                  <p>{template.description}</p>
                </div>
                <div className="template-meta">
                  <span>by {template.author}</span>
                  <span>16:9 · {template.category}</span>
                </div>
                <div className="tag-row">
                  {template.tags.slice(0, 4).map((tag) => (
                    <span key={tag}>{tag}</span>
                  ))}
                </div>
                <div className="card-actions">
                  <Button onClick={() => onSelect(template.id)}>
                    {selectedId === template.id ? (
                      <>
                        <Check size={16} />
                        已选择
                      </>
                    ) : (
                      "预览"
                    )}
                  </Button>
                  <Button onClick={() => onDownload(template)}>
                    <Download size={15} />
                    模板包
                  </Button>
                  <Button variant="primary" onClick={() => onUse(template.id)}>
                    用它创作
                  </Button>
                </div>
              </div>
            </article>
          ))}
          {!filteredTemplates.length ? (
            <div className="empty-state">
              <Search size={26} />
              <h2>没有匹配的模板</h2>
              <p>清空搜索词或切换分类，也可以导入自己的 PPTX 模板。</p>
              <Button onClick={() => {
                setQuery("");
                setFilter("全部");
              }}>
                清空筛选
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="catalog-meta-grid">
          {visibleCatalog.map(renderCatalogCard)}
          {!visibleCatalog.length ? (
            <div className="empty-state">
              <Search size={26} />
              <h2>没有匹配内容</h2>
              <p>换一个关键词，或清空搜索查看全部可直接应用的选项。</p>
              <Button onClick={() => setQuery("")}>查看全部</Button>
            </div>
          ) : null}
        </div>
      )}
    </main>
  );
}

function Library({
  projects,
  loading,
  autoSaveEnabled,
  storage,
  onOpen,
  onDelete,
  onVersions,
  onCreate,
}: {
  projects: ProjectSummary[];
  loading: boolean;
  autoSaveEnabled: boolean;
  storage: ProjectStorageState;
  onOpen: (project: ProjectSummary) => void;
  onDelete: (project: ProjectSummary) => void;
  onVersions: (project: ProjectSummary) => void;
  onCreate: () => void;
}) {
  return (
    <main className="library-view page-shell">
      <div className="page-title-row compact">
        <div>
          <div className="eyebrow">
            <Cloud size={14} />
            {storage.mode === "loading"
              ? "正在检查设备存储"
              : storage.mode === "session"
                ? "仅保留在当前页面会话"
                : autoSaveEnabled
                  ? "自动保存在此设备"
                  : "手动保存到此设备"}
          </div>
          <h1>我的演示</h1>
          <p>
            {storage.warning ||
              (autoSaveEnabled
                ? "每个项目保留对象模型、模板、品牌、AI 上下文和修改历史。"
                : "自动保存已关闭；请在编辑器中手动保存后再离开。")}
          </p>
        </div>
        <Button variant="primary" onClick={onCreate}>
          <Plus size={17} />
          新建演示
        </Button>
      </div>
      {loading ? (
        <div className="empty-state" role="status" aria-live="polite">
          <div>
            <LoaderCircle className="spin" size={28} />
          </div>
          <h2>正在载入设备项目</h2>
          <p>正在确认持久化能力并读取完整项目，不会把载入中误报为空项目库。</p>
        </div>
      ) : projects.length ? (
        <div className="project-grid">
          {projects.map((project) => (
            <article key={project.id} className="project-card">
              <button className="project-open" onClick={() => onOpen(project)}>
                <div className="project-cover">
                  <span>呈光编辑工作台</span>
                  <h3>{project.title}</h3>
                  <small>{project.centralTakeaway}</small>
                  <em>质量 {project.qaScore}</em>
                </div>
                <div className="project-details">
                  <div>
                    <b>{project.title}</b>
                    <span>
                      {project.slideCount} 页 ·{" "}
                      {new Date(project.updatedAt).toLocaleString("zh-CN", {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  <ArrowRight size={18} />
                </div>
              </button>
              <button
                className="project-delete"
                aria-label={`删除${project.title}`}
                title="删除设备项目"
                onClick={() => onDelete(project)}
              >
                <Trash2 size={15} />
              </button>
              <button
                className="project-delete"
                style={{ right: 55 }}
                aria-label={`查看${project.title}的版本历史`}
                title="版本历史"
                onClick={() => onVersions(project)}
              >
                <History size={15} />
              </button>
            </article>
          ))}
        </div>
      ) : (
        <div className="empty-state">
          <div>
            <FileText size={28} />
          </div>
          <h2>还没有演示稿</h2>
          <p>使用专业向导创建第一份作品，或导入现有 PPTX 提取模板。</p>
          <Button variant="primary" onClick={onCreate}>
            开始创作
          </Button>
        </div>
      )}
    </main>
  );
}

function SettingsView({
  settings,
  onChange,
  onSave,
}: {
  settings: ProviderSettings;
  onChange: (settings: ProviderSettings) => void;
  onSave: () => void;
}) {
  const [tab, setTab] = useState<
    "ai" | "generation" | "privacy" | "export" | "experimental"
  >("ai");
  const [testingProvider, setTestingProvider] = useState(false);
  const [probingProvider, setProbingProvider] = useState(false);
  const [providerTest, setProviderTest] = useState<{
    tone: "success" | "error" | "warning";
    message: string;
  } | null>(null);
  const testProviderConnection = async (probe = false) => {
    if (probe) setProbingProvider(true);
    else setTestingProvider(true);
    setProviderTest(null);
    try {
      const response = await fetch("/api/providers/test", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(settings.apiKey ? { "x-ai-api-key": settings.apiKey } : {}),
        },
        body: JSON.stringify({
          provider: settings.provider,
          ...(settings.baseUrl ? { baseUrl: settings.baseUrl } : {}),
          ...(settings.model ? { model: settings.model } : {}),
          probe,
        }),
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        models?: string[];
        modelAvailable?: boolean;
        latencyMs?: number;
        providerHost?: string;
        generationProbe?: {
          performed: true;
          ok: true;
          model: string;
          latencyMs: number;
        };
        error?: string;
      };
      if (!response.ok || !payload.ok)
        throw new Error(payload.error || "连接测试失败。");
      const selected = settings.model.trim();
      const unavailable = selected && payload.modelAvailable === false;
      const generationProbe = payload.generationProbe;
      setProviderTest({
        tone: unavailable ? "warning" : "success",
        message: unavailable
          ? `服务连接成功，但模型「${selected}」不在当前账户返回的模型列表中。`
          : generationProbe?.performed && generationProbe.ok
            ? `实际生成成功 · ${generationProbe.model} · ${generationProbe.latencyMs} ms。该探针只要求最多 16 个输出 token。`
            : `连接成功${payload.latencyMs ? ` · ${payload.latencyMs} ms` : ""}${
                payload.models?.length ? ` · 可用模型 ${payload.models.length} 个` : ""
              }。`,
      });
    } catch (error) {
      setProviderTest({
        tone: "error",
        message: error instanceof Error ? error.message : "连接测试失败，请稍后重试。",
      });
    } finally {
      if (probe) setProbingProvider(false);
      else setTestingProvider(false);
    }
  };
  const providers: Array<{
    id: ProviderSettings["provider"];
    name: string;
    description: string;
    icon: React.ReactNode;
  }> = [
    {
      id: "local",
      name: "本地智能模式",
      description: "无需密钥；所有 AI 动作均有确定性提案",
      icon: <Sparkles size={22} />,
    },
    {
      id: "deepseek",
      name: "DeepSeek",
      description: "OpenAI 兼容接口，严格结构化响应",
      icon: <Zap size={22} />,
    },
    {
      id: "openai",
      name: "OpenAI",
      description: "Responses API、结构化输出与可选推理档位",
      icon: <Bot size={22} />,
    },
    {
      id: "compatible",
      name: "兼容接口",
      description: "连接任意安全的 OpenAI-compatible 服务",
      icon: <Code2 size={22} />,
    },
    {
      id: "codex-bridge",
      name: "Codex 本地桥接",
      description: "仅本地运行或自托管服务端可用；托管站无法访问你的电脑",
      icon: <MonitorPlay size={22} />,
    },
  ];
  const tabs = [
    { id: "ai" as const, label: "AI 与模型" },
    { id: "generation" as const, label: "生成偏好" },
    { id: "privacy" as const, label: "隐私与保存" },
    { id: "export" as const, label: "导出" },
    { id: "experimental" as const, label: "扩展能力" },
  ];
  return (
    <main className="settings-view page-shell settings-pro">
      <div className="page-title-row compact">
        <div>
          <div className="eyebrow">
            <Settings2 size={14} />
            专业设置
          </div>
          <h1>工作台设置</h1>
          <p>控制模型、质量、隐私、无障碍、导出和未来 Artifact。</p>
        </div>
        <Button variant="primary" onClick={onSave}>
          <Check size={17} />
          保存设置
        </Button>
      </div>
      <div className="settings-pro-grid">
        <nav>
          {tabs.map((item) => (
            <button
              key={item.id}
              className={tab === item.id ? "active" : ""}
              onClick={() => setTab(item.id)}
            >
              {item.label}
              <ArrowRight size={14} />
            </button>
          ))}
        </nav>
        <section>
          {tab === "ai" ? (
            <>
              <div className="settings-section-title">
                <h2>AI 提供商</h2>
                <p>密钥不写入项目、模板或持久化设置。</p>
              </div>
              <div className="provider-grid-pro">
                {providers.map((item) => (
                  <button
                    className={settings.provider === item.id ? "active" : ""}
                    key={item.id}
                    onClick={() =>
                      onChange({
                        ...settings,
                        provider: item.id,
                        baseUrl:
                          item.id === "deepseek"
                            ? "https://api.deepseek.com"
                            : item.id === "openai"
                              ? "https://api.openai.com/v1"
                              : item.id === "codex-bridge"
                                ? "http://127.0.0.1:8765/v1"
                                : "",
                        model:
                          item.id === "deepseek"
                            ? "deepseek-v4-flash"
                            : item.id === "openai"
                              ? "gpt-5.6-terra"
                              : "",
                      })
                    }
                  >
                    <span>{item.icon}</span>
                    <div>
                      <b>{item.name}</b>
                      <small>{item.description}</small>
                    </div>
                    {settings.provider === item.id ? <Check size={17} /> : null}
                  </button>
                ))}
              </div>
              {settings.provider !== "local" ? (
                <div className="settings-form-grid">
                  <label>
                    API Key
                    <input
                      type="password"
                      value={settings.apiKey}
                      onChange={(event) =>
                        onChange({ ...settings, apiKey: event.target.value })
                      }
                      placeholder="仅保留在当前页面会话"
                      autoComplete="off"
                    />
                  </label>
                  <label>
                    Base URL
                    <input
                      value={settings.baseUrl}
                      onChange={(event) =>
                        onChange({ ...settings, baseUrl: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    模型
                    <input
                      list={
                        settings.provider === "deepseek"
                          ? "deepseek-model-options"
                          : undefined
                      }
                      value={settings.model}
                      onChange={(event) =>
                        onChange({ ...settings, model: event.target.value })
                      }
                    />
                    {settings.provider === "deepseek" ? (
                      <>
                        <datalist id="deepseek-model-options">
                          <option value="deepseek-v4-flash">
                            V4 Flash · 默认 / 省额度
                          </option>
                          <option value="deepseek-v4-pro">
                            V4 Pro · 质量优先
                          </option>
                        </datalist>
                        <small>
                          默认使用 V4 Flash；也可选择 V4 Pro 或输入服务端支持的自定义模型 ID。
                        </small>
                      </>
                    ) : null}
                  </label>
                  <label>
                    超时（毫秒）
                    <input
                      type="number"
                      min="3000"
                      max="120000"
                      value={settings.timeoutMs}
                      onChange={(event) =>
                        onChange({
                          ...settings,
                          timeoutMs: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  {settings.provider === "openai" ? (
                    <>
                      <label>
                        推理档位
                        <select
                          value={settings.reasoningEffort}
                          onChange={(event) =>
                            onChange({
                              ...settings,
                              reasoningEffort: event.target
                                .value as ProviderSettings["reasoningEffort"],
                            })
                          }
                        >
                          {([
                            ["none", "关闭"],
                            ["low", "较低"],
                            ["medium", "均衡"],
                            ["high", "较高"],
                            ["xhigh", "超高"],
                            ["max", "最高"],
                          ] as const).map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        推理模式
                        <select
                          value={settings.reasoningMode}
                          onChange={(event) =>
                            onChange({
                              ...settings,
                              reasoningMode: event.target
                                .value as ProviderSettings["reasoningMode"],
                            })
                          }
                        >
                          <option value="standard">标准</option>
                          <option value="pro">Pro（质量优先）</option>
                        </select>
                      </label>
                    </>
                  ) : null}
                  <div className="provider-test-row">
                    <Button
                      onClick={() => void testProviderConnection()}
                      disabled={testingProvider || probingProvider}
                    >
                      {testingProvider ? (
                        <LoaderCircle className="spin" size={16} />
                      ) : (
                        <Zap size={16} />
                      )}
                      {testingProvider ? "正在测试…" : "测试连接与模型"}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => void testProviderConnection(true)}
                      disabled={testingProvider || probingProvider}
                    >
                      {probingProvider ? (
                        <LoaderCircle className="spin" size={16} />
                      ) : (
                        <WandSparkles size={16} />
                      )}
                      {probingProvider ? "正在实际生成…" : "低成本生成探针"}
                    </Button>
                    <small>
                      “测试连接”只读取模型列表；“生成探针”会真实调用当前模型，最多使用 16 个输出 token。
                    </small>
                  </div>
                  {providerTest ? (
                    <div
                      className={`provider-test-result ${providerTest.tone}`}
                      role="status"
                    >
                      {providerTest.tone === "success" ? (
                        <Check size={16} />
                      ) : (
                        <CircleHelp size={16} />
                      )}
                      <span>{providerTest.message}</span>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="local-mode-note">
                  <ShieldCheck size={22} />
                  <div>
                    <b>无需配置即可完整使用编辑器</b>
                    <p>
                      本地模式支持整稿、故事、页面、区块和元素层级的 12
                      类结构化提案；连接模型后获得更深入的行业文案和设计判断。
                    </p>
                  </div>
                </div>
              )}
            </>
          ) : null}
          {tab === "generation" ? (
            <>
              <div className="settings-section-title">
                <h2>生成偏好</h2>
                <p>专业向导会以这些值作为默认设置，你仍可逐次覆盖。</p>
              </div>
              <div className="settings-form-grid">
                <label>
                  默认语言
                  <select
                    value={settings.defaultLanguage}
                    onChange={(event) =>
                      onChange({
                        ...settings,
                        defaultLanguage: event.target
                          .value as ProviderSettings["defaultLanguage"],
                      })
                    }
                  >
                    <option value="zh">简体中文</option>
                    <option value="en">English</option>
                  </select>
                </label>
                <label>
                  减少动效
                  <select
                    value={settings.reducedMotion ? "yes" : "no"}
                    onChange={(event) =>
                      onChange({
                        ...settings,
                        reducedMotion: event.target.value === "yes",
                      })
                    }
                  >
                    <option value="no">跟随系统</option>
                    <option value="yes">始终减少</option>
                  </select>
                </label>
              </div>
            </>
          ) : null}
          {tab === "privacy" ? (
            <>
              <div className="settings-section-title">
                <h2>隐私与保存</h2>
                <p>当前版本不绑定云存储，项目保存在浏览器本地。</p>
              </div>
              <div className="settings-options">
                <label aria-label="本地自动保存">
                  <input
                    type="checkbox"
                    checked={settings.autoSave}
                    onChange={(event) =>
                      onChange({ ...settings, autoSave: event.target.checked })
                    }
                  />
                  <span>
                    <b>本地自动保存</b>
                    <small>在对象模型发生变化时写入本设备项目库</small>
                  </span>
                </label>
                <label aria-label="严格隐私模式">
                  <input
                    type="checkbox"
                    checked={settings.privacyMode === "strict"}
                    onChange={(event) =>
                      onChange({
                        ...settings,
                        privacyMode: event.target.checked
                          ? "strict"
                          : "session",
                      })
                    }
                  />
                  <span>
                    <b>严格隐私模式</b>
                    <small>只允许本地 AI；第三方提供商在此模式下不会调用</small>
                  </span>
                </label>
              </div>
            </>
          ) : null}
          {tab === "export" ? (
            <>
              <div className="settings-section-title">
                <h2>导出默认值</h2>
                <p>导出始终保留可编辑对象，并运行质量检查。</p>
              </div>
              <div className="settings-options">
                <label aria-label="保留讲者备注">
                  <input
                    type="checkbox"
                    checked={settings.exportNotes}
                    onChange={(event) =>
                      onChange({
                        ...settings,
                        exportNotes: event.target.checked,
                      })
                    }
                  />
                  <span>
                    <b>保留讲者备注</b>
                    <small>写入每页 PowerPoint Notes</small>
                  </span>
                </label>
                <label aria-label="阻断严重质量问题">
                  <input
                    type="checkbox"
                    checked={settings.blockExportOnQa}
                    onChange={(event) =>
                      onChange({
                        ...settings,
                        blockExportOnQa: event.target.checked,
                      })
                    }
                  />
                  <span>
                    <b>阻断严重质量问题</b>
                    <small>存在越界、低对比度或空关键对象时要求确认</small>
                  </span>
                </label>
              </div>
            </>
          ) : null}
          {tab === "experimental" ? (
            <>
              <div className="settings-section-title">
                <h2>Artifact 扩展</h2>
                <p>稳定注册接口已预留；未实现的生成器不会伪装成可用。</p>
              </div>
              <div className="artifact-roadmap">
                <article className="ready">
                  <span>
                    <FileText />
                  </span>
                  <div>
                    <b>演示文稿</b>
                    <small>生成、校验与导出已启用；对象编辑器提供实时预览</small>
                  </div>
                  <em>已启用</em>
                </article>
                <article className="ready">
                  <span>
                    <Grid3X3 />
                  </span>
                  <div>
                    <b>工作簿 / Excel</b>
                    <small>预算、项目计划与数据分析已接入；可编辑单元格、公式、图表并导出 XLSX</small>
                  </div>
                  <em>已启用</em>
                </article>
                <article>
                  <span>
                    <FilePlus2 />
                  </span>
                  <div>
                    <b>文档 / 报告</b>
                    <small>共用 Artifact 注册、校验与导出契约；后续可独立接入文档生成器</small>
                  </div>
                  <em>架构就绪</em>
                </article>
              </div>
            </>
          ) : null}
        </section>
      </div>
    </main>
  );
}

function ImportDialog({
  onClose,
  onImported,
  provider,
}: {
  onClose: () => void;
  onImported: (result: PreparedPptxImport, openDocument: boolean) => void;
  provider: TemplateAiProviderSettings;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const requestEpochRef = useRef(0);
  const [mode, setMode] = useState<"document" | "template">("document");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [prepared, setPrepared] = useState<PreparedPptxImport | null>(null);
  const requestClose = () => {
    requestEpochRef.current += 1;
    onClose();
  };
  const handleFile = async (file?: File) => {
    if (!file) return;
    const epoch = ++requestEpochRef.current;
    setBusy(true);
    setError("");
    setPrepared(null);
    try {
      if (mode === "document") {
        const { importPptxDocument } = await import(
          "@/lib/pptx-document-import"
        );
        const result = await importPptxDocument(file);
        if (epoch !== requestEpochRef.current) return;
        setPrepared({
          kind: "document",
          template: normalizeImportedTemplate(result.template, 0),
          document: result.document,
          metadata: result.templateResult.metadata,
          warnings: [
            ...new Set([
              ...result.templateResult.warnings,
              ...result.fidelity.warnings.map((warning) => warning.message),
            ]),
          ],
          fidelity: result.fidelity,
          templateResult: result.templateResult,
        });
      } else {
        let result: ImportedTemplateResult;
        let sourceDocument: StudioDocument | undefined;
        let previewWarning = "";
        try {
          // Document import already returns the same safely extracted template.
          // Reuse that result instead of starting a second top-level template
          // import after the source-reference document has been prepared.
          const { importPptxDocument } = await import(
            "@/lib/pptx-document-import"
          );
          const source = await importPptxDocument(file);
          result = source.templateResult;
          sourceDocument = source.document;
        } catch (previewError) {
          // A source-page preview is useful evidence, but it must never make an
          // otherwise safe template extraction unavailable.
          const { importPptxTemplate } = await import("@/lib/pptx-import");
          result = await importPptxTemplate(file);
          previewWarning = `源页面参考暂时无法生成：${
            previewError instanceof Error
              ? previewError.message
              : "不支持的页面对象"
          }；仍可核对母版、版式与四类试套用结果。`;
        }
        if (epoch !== requestEpochRef.current) return;
        setPrepared({
          kind: "template",
          template: normalizeImportedTemplate(result.template, 0),
          sourceDocument,
          metadata: result.metadata,
          warnings: previewWarning
            ? [...result.warnings, previewWarning]
            : result.warnings,
          templateResult: result,
        });
      }
    } catch (error) {
      if (epoch !== requestEpochRef.current) return;
      setError(error instanceof Error ? error.message : "PPTX 读取失败");
    } finally {
      if (epoch === requestEpochRef.current) setBusy(false);
    }
  };
  const switchMode = (next: "document" | "template") => {
    requestEpochRef.current += 1;
    setMode(next);
    setBusy(false);
    setError("");
    setPrepared(null);
    if (inputRef.current) inputRef.current.value = "";
  };
  const metadata = prepared?.metadata;
  const fidelity = prepared?.fidelity;
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) =>
        event.target === event.currentTarget && requestClose()
      }
    >
      <div
        className={`modal ${mode === "template" ? "modal-template-workbench" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-title"
      >
        <button className="modal-close" onClick={requestClose} aria-label="关闭导入">
          <X size={19} />
        </button>
        <div className="modal-icon">
          <Upload size={24} />
        </div>
        <h2 id="import-title">导入 PPTX</h2>
        <p>
          “导入整稿编辑”保留页面内容进入编辑器；“提取为模板”只读取可复用设计结构，并在保存前完成四类代表页试套用。
        </p>
        <div className="pptx-import-mode" role="tablist" aria-label="PPTX 导入方式">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "document"}
            className={mode === "document" ? "active" : ""}
            onClick={() => switchMode("document")}
          >
            <FileText size={18} />
            <span><b>导入整稿编辑</b><small>页面、备注与可支持对象进入项目</small></span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "template"}
            className={mode === "template" ? "active" : ""}
            onClick={() => switchMode("template")}
          >
            <LayoutGrid size={18} />
            <span><b>提取为模板</b><small>母版、版式、占位区与主题令牌</small></span>
          </button>
        </div>
        {!prepared ? (
          <button
            className="dropzone"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
          >
            {busy ? (
              <LoaderCircle className="spin" size={26} />
            ) : (
              <FilePlus2 size={26} />
            )}
            <b>
              {busy
                ? mode === "document"
                  ? "正在导入整稿并建立可编辑对象…"
                  : "正在提取母版、版式与主题…"
                : mode === "document"
                  ? "选择要导入编辑的 .pptx"
                  : "选择要提取为模板的 .pptx"}
            </b>
            <span>拒绝 PPTM、宏、OLE、ActiveX 与异常压缩包；不支持对象会在报告中列明</span>
          </button>
        ) : null}
        <input
          ref={inputRef}
          hidden
          type="file"
          accept=".pptx"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            void handleFile(file);
          }}
        />
        {error ? (
          <div className="wizard-summary" role="alert">
            <X size={18} />
            <div>
              <b>无法导入此 PPTX</b>
              <p>{error}</p>
            </div>
          </div>
        ) : null}
        {prepared?.kind === "document" && metadata ? (
          <div style={{ maxHeight: "min(52vh, 460px)", overflow: "auto" }}>
            <div className="wizard-summary" role="status">
              <Check size={18} />
              <div>
                <b>安全分析完成，可在确认后写入项目</b>
                <p>
                  {metadata.fileName} · {metadata.slideCount} 页 ·{" "}
                  {metadata.pageSize.width.toFixed(2)} ×{" "}
                  {metadata.pageSize.height.toFixed(2)} 英寸
                </p>
              </div>
            </div>
            <div className="repo-example">
              <div>
                <b>设计系统</b>
                <p>
                  {metadata.themeName || "未命名主题"} ·{" "}
                  {Object.keys(metadata.themeColors).length} 个主题色 ·{" "}
                  {metadata.inferredLayouts.length} 个推断版式
                </p>
                <p>
                  标题字体：{metadata.headingFont || "未识别"}；正文字体：
                  {metadata.bodyFont || "未识别"}
                </p>
              </div>
            </div>
            {fidelity ? (
              <div className="repo-example">
                <div>
                  <b>可编辑对象与保真边界</b>
                  <p>
                    已导入 {fidelity.importedSlideCount}/{fidelity.sourceSlideCount} 页，
                    {fidelity.editableObjectCount} 个可编辑对象；文字{" "}
                    {fidelity.editableObjects.text}、形状 {fidelity.editableObjects.shape}、
                    图片 {fidelity.editableObjects.image}、图表{" "}
                    {fidelity.editableObjects.chart}、表格 {fidelity.editableObjects.table}。
                  </p>
                  <p>
                    备注 {fidelity.notesSlideCount} 页 · 隐藏页{" "}
                    {fidelity.hiddenSlideCount} · 超链接 {fidelity.hyperlinkCount} ·
                    保留在源文件但不可编辑的对象 {fidelity.opaqueObjectCount}
                  </p>
                </div>
              </div>
            ) : null}
            {prepared.warnings.length ? (
              <details open>
                <summary>完整边界报告（{prepared.warnings.length} 项）</summary>
                <ul>
                  {prepared.warnings.map((warning, index) => (
                    <li key={`${index}-${warning}`}>{warning}</li>
                  ))}
                </ul>
              </details>
            ) : (
              <div className="modal-assurance">
                <Check size={17} />
                <span>未发现需要人工确认的导入边界。</span>
              </div>
            )}
            {fidelity?.unsupported.length ? (
              <details>
                <summary>不支持的能力（{fidelity.unsupported.length} 项）</summary>
                <ul>
                  {fidelity.unsupported.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        ) : null}
        {prepared?.kind === "template" && prepared.templateResult ? (
          <div className="template-import-scroll">
            <div className="page-actions template-reselect-action">
              <Button onClick={() => inputRef.current?.click()}>
                <Upload size={16} />
                重新选择文件
              </Button>
            </div>
            <TemplateImportWorkbench
              imported={prepared.templateResult}
              sourceDocument={prepared.sourceDocument}
              provider={provider}
              onSave={(template) =>
                onImported(
                  {
                    ...prepared,
                    template: normalizeImportedTemplate(template, 0),
                  },
                  false,
                )
              }
            />
          </div>
        ) : null}
        {prepared?.kind === "document" ? (
          <div className="page-actions" style={{ marginTop: 18 }}>
            <Button onClick={() => inputRef.current?.click()}>重新选择</Button>
            {prepared.document ? (
              <Button variant="primary" onClick={() => onImported(prepared, true)}>
                打开整稿编辑
              </Button>
            ) : null}
          </div>
        ) : null}
        <div className="modal-assurance">
          <ShieldCheck size={17} />
          <span>解析发生在你的浏览器中，原始文件默认不上传。</span>
        </div>
      </div>
    </div>
  );
}

function GithubDialog({
  onClose,
  onImported,
  onNotify,
}: {
  onClose: () => void;
  onImported: (templates: Template[]) => void;
  onNotify: (toast: Toast) => void;
}) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const connect = async () => {
    if (!url.trim()) return;
    setBusy(true);
    try {
      const response = await fetch("/api/templates/github", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
      });
      const payload = (await response.json()) as {
        templates?: Template[];
        error?: string;
      };
      if (!response.ok || !payload.templates?.length)
        throw new Error(payload.error || "仓库中没有可用模板。");
      onImported(payload.templates);
      onNotify({
        title: "GitHub 模板已导入",
        message: `已从公开仓库安全读取 ${payload.templates.length} 套模板。`,
        tone: "success",
      });
      onClose();
    } catch (error) {
      onNotify({
        title: "无法导入这个仓库",
        message:
          error instanceof Error ? error.message : "请检查仓库地址和模板协议。",
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="modal" role="dialog" aria-modal="true">
        <button className="modal-close" onClick={onClose}>
          <X size={19} />
        </button>
        <div className="modal-icon dark">
          <Github size={24} />
        </div>
        <h2>连接公开 GitHub 模板仓库</h2>
        <p>
          输入公开仓库地址即可匿名读取并校验模板索引。只有通过协议和安全检查的版本会出现在市场。
        </p>
        <label className="modal-field">
          仓库地址
          <input
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://github.com/owner/ppt-templates"
          />
        </label>
        <div className="repo-example">
          <FileText size={17} />
          <span>
            期望包含 <code>catalog/index.json</code> 与 <code>templates/</code>
          </span>
        </div>
        <Button
          variant="dark"
          disabled={!url.trim() || busy}
          loading={busy}
          onClick={connect}
        >
          <Github size={17} />
          连接公开仓库
        </Button>
      </div>
    </div>
  );
}

function ExportDialog({
  report,
  exporting,
  blockOnErrors,
  includeSpeakerNotes,
  onClose,
  onExport,
}: {
  report: StudioQaReport;
  exporting: boolean;
  blockOnErrors: boolean;
  includeSpeakerNotes: boolean;
  onClose: () => void;
  onExport: () => void;
}) {
  return (
    <div className="modal-backdrop">
      <div className="modal export-dialog" role="dialog" aria-modal="true">
        <button className="modal-close" onClick={onClose}>
          <X size={19} />
        </button>
        <div className={`export-score ${report.passed ? "passed" : "warning"}`}>
          <strong>{report.score}</strong>
          <span>导出质检</span>
        </div>
        <h2>{report.passed ? "演示稿可以交付" : "导出前建议处理问题"}</h2>
        <p>
          已检查边界、重叠风险、字号、密度、对比度、标题、空内容和图片替代文本。
        </p>
        <div className="export-summary">
          <span>
            <b>{report.summary.errors}</b>阻断项
          </span>
          <span>
            <b>{report.summary.warnings}</b>警告
          </span>
          <span>
            <b>{report.summary.info}</b>建议
          </span>
        </div>
        {report.issues.length ? (
          <div className="export-issue-list">
            {report.issues.slice(0, 5).map((issue) => (
              <div key={issue.id}>
                <span className={issue.severity}>
                  {issue.severity === "error" ? "!" : "△"}
                </span>
                <p>{issue.message}</p>
              </div>
            ))}
          </div>
        ) : (
          <div className="export-clean">
            <Check size={17} />
            对象级质量检查未发现问题
          </div>
        )}
        <div className="export-assurances">
          <span>
            <Check size={14} />
            16:9 宽屏
          </span>
          <span>
            <Check size={14} />
            原生文本与图表
          </span>
          <span>
            <Check size={14} />
            {includeSpeakerNotes ? "讲者备注" : "已按设置省略备注"}
          </span>
          <span>
            <Check size={14} />
            无宏与 OLE
          </span>
        </div>
        <Button
          variant="primary"
          loading={exporting}
          disabled={exporting || (blockOnErrors && report.summary.errors > 0)}
          onClick={onExport}
        >
          <Download size={17} />
          {blockOnErrors && report.summary.errors
            ? "请先修复阻断项"
            : report.summary.errors
              ? "了解风险并导出 PPTX"
              : "导出可编辑 PPTX"}
        </Button>
      </div>
    </div>
  );
}

function ToastView({ toast, onClose }: { toast: Toast; onClose: () => void }) {
  return (
    <div className={`toast toast-${toast.tone || "success"}`} role="status">
      <span>
        {toast.tone === "warning" ? (
          <CircleHelp size={18} />
        ) : toast.tone === "error" ? (
          <X size={18} />
        ) : (
          <Check size={18} />
        )}
      </span>
      <div>
        <b>{toast.title}</b>
        <p>{toast.message}</p>
      </div>
      <button onClick={onClose}>
        <X size={16} />
      </button>
    </div>
  );
}

function SaveStatusView({
  state,
  autoSaveEnabled,
  onSave,
}: {
  state: DocumentSaveState;
  autoSaveEnabled: boolean;
  onSave: () => void;
}) {
  const error = state.phase === "error";
  const saving = state.phase === "saving";
  const dirty = state.phase === "dirty";
  const [expanded, setExpanded] = useState(error || dirty);

  if (state.phase === "clean") return null;

  const title = error
    ? "修改尚未安全保存"
    : saving
      ? "正在保存到设备"
      : dirty
        ? autoSaveEnabled
          ? "等待自动保存"
          : "有未保存修改"
        : "已保存到此设备";
  const message = error
    ? state.message || "请重试保存，或先导出 PPTX 备份。"
    : saving
      ? "正在写入完整对象、素材与讲者备注。"
      : dirty
        ? autoSaveEnabled
          ? "停止编辑约 1 秒后会自动保存；现在也可手动保存。"
          : "请手动保存后再离开编辑器。"
        : state.lastSavedAt
          ? `保存于 ${new Date(state.lastSavedAt).toLocaleTimeString("zh-CN", {
              hour: "2-digit",
              minute: "2-digit",
            })}`
          : "完整项目已写入设备项目库。";
  return (
    <div
      className={`studio-save-status studio-save-status-${
        error ? "error" : dirty ? "warning" : saving ? "saving" : "success"
      } ${expanded ? "is-expanded" : ""}`}
      role={error ? "alert" : "status"}
      aria-live={error ? "assertive" : "polite"}
      data-save-phase={state.phase}
    >
      <span className="studio-save-status-icon" aria-hidden="true">
        {saving ? (
          <LoaderCircle className="spin" size={18} />
        ) : error || dirty ? (
          <CircleHelp size={18} />
        ) : (
          <Check size={18} />
        )}
      </span>
      <button
        type="button"
        className="studio-save-status-summary"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        title={expanded ? "收起保存详情" : "查看保存详情"}
      >
        <b>{title}</b>
        <span className="studio-save-status-message">{message}</span>
        <span className="studio-save-status-disclosure" aria-hidden="true">
          {expanded ? "收起" : "详情"}
        </span>
      </button>
      {error || dirty ? (
        <button
          type="button"
          className="studio-save-status-action"
          onClick={onSave}
          title="立即保存"
          aria-label="立即保存当前项目"
        >
          <Save size={17} />
          <span>保存</span>
        </button>
      ) : null}
    </div>
  );
}

function LeaveEditorDialog({
  saving,
  onSaveAndLeave,
  onDiscard,
  onCancel,
}: {
  saving: boolean;
  onSaveAndLeave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="leave-editor-title"
      >
        <div className="modal-icon">
          <Save size={23} />
        </div>
        <h2 id="leave-editor-title">先保存本次修改？</h2>
        <p>
          当前项目还有未安全写入设备的修改。保存成功后再离开，或明确放弃本次修改。
        </p>
        <div className="page-actions">
          <Button onClick={onCancel} disabled={saving}>继续编辑</Button>
          <Button onClick={onDiscard} disabled={saving}>放弃修改</Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={saving}
            onClick={onSaveAndLeave}
          >
            保存并离开
          </Button>
        </div>
      </div>
    </div>
  );
}

function VersionHistoryDialog({
  project,
  versions,
  loading,
  storage,
  onRestore,
  onClose,
}: {
  project: ProjectSummary;
  versions: ProjectVersionSummary[];
  loading: boolean;
  storage: ProjectStorageState;
  onRestore: (version: ProjectVersionSummary) => void;
  onClose: () => void;
}) {
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="version-history-title"
      >
        <button className="modal-close" onClick={onClose} aria-label="关闭版本历史">
          <X size={19} />
        </button>
        <div className="modal-icon">
          <History size={23} />
        </div>
        <h2 id="version-history-title">「{project.title}」版本历史</h2>
        <p>
          每次手动保存都会创建检查点；每个项目最多保留最近{" "}
          {PROJECT_VERSION_LIMIT} 个。恢复后会成为未保存工作副本，不会直接覆盖当前版本。
        </p>
        {storage.mode === "session" ? (
          <div className="wizard-summary" role="alert">
            <CircleHelp size={18} />
            <div>
              <b>设备版本库不可用</b>
              <p>{storage.warning || "本次会话中的检查点关闭页面后会丢失。"}</p>
            </div>
          </div>
        ) : null}
        <div style={{ maxHeight: "min(52vh, 430px)", overflow: "auto" }}>
          {loading ? (
            <div className="repo-example" role="status">
              <LoaderCircle className="spin" size={18} />
              正在读取版本检查点…
            </div>
          ) : versions.length ? (
            versions.map((version) => (
              <div className="repo-example" key={version.id}>
                <div style={{ flex: 1 }}>
                  <b>{version.label}</b>
                  <p>
                    {new Date(version.createdAt).toLocaleString("zh-CN")} ·{" "}
                    {version.slideCount} 页 ·{" "}
                    {version.byteSize < 1_048_576
                      ? `${Math.max(1, Math.round(version.byteSize / 1024))} KB`
                      : `${(version.byteSize / 1_048_576).toFixed(1)} MB`}
                  </p>
                </div>
                <Button onClick={() => onRestore(version)}>
                  <RotateCcw size={15} />
                  恢复
                </Button>
              </div>
            ))
          ) : (
            <div className="empty-state" style={{ minHeight: 220 }}>
              <History size={26} />
              <h2>还没有版本检查点</h2>
              <p>打开项目并点击“保存”，即可创建第一个持久版本。</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ChenguangApp() {
  const [view, setView] = useState<View>("home");
  const [topic, setTopic] = useState("");
  const [selectedScenario, setSelectedScenario] = useState("business-proposal");
  const [selectedStyleId, setSelectedStyleId] = useState<string>();
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>();
  const [selectedTemplateId, setSelectedTemplateId] = useState(
    BUILT_IN_TEMPLATES[0]?.id || "",
  );
  // Keep the server render and the browser's first render identical. Device
  // templates are restored after hydration; reading localStorage here would
  // make the client render extra cards/text that the server never rendered.
  const [customTemplates, setCustomTemplates] = useState<Template[]>([]);
  const [studioDocument, setStudioDocument] = useState<StudioDocument | null>(
    null,
  );
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectStoreReady, setProjectStoreReady] = useState(false);
  const [projectStorage, setProjectStorage] = useState<ProjectStorageState>({
    mode: "loading",
  });
  const [saveState, setSaveState] =
    useState<DocumentSaveState>(CLEAN_SAVE_STATE);
  const [pendingLeaveView, setPendingLeaveView] = useState<View | null>(null);
  const studioDocumentRef = useRef<StudioDocument | null>(null);
  const saveStateRef = useRef<DocumentSaveState>(CLEAN_SAVE_STATE);
  const revisionSequenceRef = useRef(0);
  const saveSequenceRef = useRef(0);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastStorageWarningRef = useRef("");
  const generationAbortRef = useRef<AbortController | null>(null);
  const generationGateRef = useRef(new LatestRequestGate());
  const [projectStore] = useState(() =>
    createProjectStore({
      summarize: (project) => ({
        id: project.id,
        title: project.title,
        updatedAt: project.updatedAt,
        templateId: project.templateId,
        slideCount: project.document.slides.length,
        centralTakeaway: project.document.generation.centralTakeaway,
        qaScore: runStudioQa(project.document).score,
      }),
    }),
  );
  const [provider, setProvider] = useState<ProviderSettings>({
    ...initialProvider,
  });
  const [generating, setGenerating] = useState(false);
  const [generationProgress, setGenerationProgress] =
    useState<GenerationProgressState>(IDLE_GENERATION_PROGRESS);
  const [exporting, setExporting] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [githubOpen, setGithubOpen] = useState(false);
  const [exportReport, setExportReport] = useState<StudioQaReport | null>(null);
  const [versionProject, setVersionProject] = useState<ProjectSummary | null>(
    null,
  );
  const [versionSummaries, setVersionSummaries] = useState<
    ProjectVersionSummary[]
  >([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const templates = useMemo(() => {
    const variants = TEMPLATE_CATALOG_PROFILES.flatMap((profile) =>
      profile.variants.flatMap((variant) => {
        const resolved = resolveTemplatePreset({
          templateId: profile.templateId,
          variantId: variant.id,
        });
        return resolved ? [resolved.template] : [];
      }),
    );
    return [...customTemplates, ...BUILT_IN_TEMPLATES, ...variants];
  }, [customTemplates]);
  const selectedTemplate =
    templates.find((item) => item.id === selectedTemplateId) || templates[0];

  const commitSaveState = (next: DocumentSaveState) => {
    saveStateRef.current = next;
    setSaveState(next);
  };
  const markDocumentChanged = (next: StudioDocument) => {
    studioDocumentRef.current = next;
    setStudioDocument(next);
    const revision = `${next.updatedAt}:${++revisionSequenceRef.current}`;
    commitSaveState(dirtySaveState(revision, saveStateRef.current));
  };
  const markDocumentLoaded = (next: StudioDocument, persistent = true) => {
    studioDocumentRef.current = next;
    setStudioDocument(next);
    const revision = `${next.updatedAt}:${++revisionSequenceRef.current}`;
    commitSaveState(
      persistent
        ? savedSaveState(revision, true, next.updatedAt)
        : {
            phase: "clean",
            revision,
            persistent: false,
            message: projectStorage.warning,
          },
    );
  };
  const clearCurrentDocument = () => {
    saveSequenceRef.current += 1;
    studioDocumentRef.current = null;
    setStudioDocument(null);
    commitSaveState(CLEAN_SAVE_STATE);
  };

  useEffect(() => {
    let cancelled = false;
    // Defer browser-only persistence reads until after hydration. This also
    // keeps corrupt storage from blocking the home screen.
    void Promise.resolve().then(() => {
      if (cancelled) return;
      const storedTemplates = safeParse<unknown>("chenguang-templates", []);
      if (Array.isArray(storedTemplates)) {
        setCustomTemplates(
          storedTemplates.filter(
            (value): value is Template =>
              typeof value === "object" &&
              value !== null &&
              typeof (value as Partial<Template>).id === "string" &&
              typeof (value as Partial<Template>).name === "string",
          ),
        );
      }
      const storedProvider = safeParse<Partial<ProviderSettings>>(
        "chenguang-provider-v2",
        {},
      );
      setProvider({
        ...initialProvider,
        ...storedProvider,
        apiKey: "",
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void projectStore
      .initialize()
      .then((result) => {
        if (cancelled) return;
        setProjects(result.summaries);
        setProjectStoreReady(true);
        setProjectStorage({
          mode: result.persistent ? "persistent" : "session",
          warning: result.warning,
        });
        if (result.warning) {
          lastStorageWarningRef.current = result.warning;
          setToast({
            title: result.persistent ? "旧项目迁移提示" : "设备项目库不可用",
            message: result.warning,
            tone: "warning",
          });
        } else if (result.migrated) {
          setToast({
            title: "旧项目已安全迁移",
            message: `已将 ${result.migrated} 个项目迁移到设备项目库，素材与完整对象结构均已保留。`,
            tone: "success",
          });
        }
      })
      .catch((error) => {
        if (cancelled) return;
        setProjectStoreReady(true);
        setProjectStorage({
          mode: "session",
          warning:
            error instanceof Error
              ? error.message
              : "设备项目库不可用，本次编辑仅保留在当前页面会话。",
        });
        setToast({
          title: "项目库初始化失败",
          message:
            error instanceof Error
              ? error.message
              : "项目仍可继续编辑，但本次会话可能无法自动保存。",
          tone: "error",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [projectStore]);
  useEffect(() => {
    if (
      !studioDocument ||
      !provider.autoSave ||
      !projectStoreReady ||
      saveState.phase !== "dirty" ||
      !saveState.revision
    )
      return;
    const autoSaveDocument = studioDocument;
    const sequence = ++saveSequenceRef.current;
    const revision = saveState.revision;
    const project: StoredProject = {
      id: studioDocument.id,
      title: studioDocument.title,
      updatedAt: studioDocument.updatedAt,
      document: studioDocument,
      templateId: selectedTemplateId,
    };
    const timer = window.setTimeout(() => {
      if (saveStateRef.current.revision !== revision) return;
      const saving = savingSaveState(revision, saveStateRef.current);
      saveStateRef.current = saving;
      setSaveState(saving);
      saveQueueRef.current = saveQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          try {
            const result = await projectStore.save(project);
            if (
              sequence !== saveSequenceRef.current ||
              saveStateRef.current.revision !== revision ||
              studioDocumentRef.current !== autoSaveDocument
            )
              return;
            setProjects(projectStore.list());
            setProjectStorage({
              mode: result.persistent ? "persistent" : "session",
              warning: result.warning,
            });
            const saved = savedSaveState(
              revision,
              result.persistent,
              new Date().toISOString(),
              result.warning,
            );
            saveStateRef.current = saved;
            setSaveState(saved);
            if (
              result.warning &&
              result.warning !== lastStorageWarningRef.current
            ) {
              lastStorageWarningRef.current = result.warning;
              setToast({
                title: "自动保存已降级",
                message: result.warning,
                tone: "warning",
              });
            }
          } catch (error) {
            if (
              sequence !== saveSequenceRef.current ||
              saveStateRef.current.revision !== revision ||
              studioDocumentRef.current !== autoSaveDocument
            )
              return;
            const message =
              error instanceof Error
                ? error.message
                : "请先导出 PPTX，避免本次会话中的修改丢失。";
            const failed = failedSaveState(
              revision,
              message,
              saveStateRef.current,
            );
            saveStateRef.current = failed;
            setSaveState(failed);
            setProjectStorage({ mode: "session", warning: message });
            setToast({
              title: "自动保存失败",
              message,
              tone: "error",
            });
          }
        });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [
    projectStoreReady,
    projectStore,
    provider.autoSave,
    saveState.phase,
    saveState.revision,
    selectedTemplateId,
    studioDocument,
  ]);
  useEffect(() => {
    if (!hasUnsavedDocumentChanges(saveState)) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [saveState]);
  useEffect(
    () => () => {
      generationAbortRef.current?.abort();
      generationGateRef.current.cancel();
    },
    [],
  );
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4600);
    return () => window.clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    document.documentElement?.classList.toggle(
      "force-reduced-motion",
      provider.reducedMotion,
    );
  }, [provider.reducedMotion]);

  const generate = async (brief: CreationBrief) => {
    if (!selectedTemplate) return;
    const startedProgress = startGenerationProgress();
    setGenerationProgress(startedProgress);
    setGenerating(true);
    const requestedProvider = provider.provider;
    if (requestedProvider !== "local" && provider.privacyMode === "strict") {
      const message =
        "当前已选择远程模型，但严格隐私模式只允许本地生成。请在设置中关闭严格隐私模式，或明确切换为本地智能模式。";
      setGenerationProgress(failGenerationProgress(startedProgress, message));
      setGenerating(false);
      return;
    }
    if (requestedProvider !== "local" && !provider.apiKey.trim()) {
      const message =
        "当前远程模型缺少 API Key。请先在“设置 → AI 与模型”中填写密钥并测试连接；系统不会用本地内容冒充远程 AI 结果。";
      setGenerationProgress(failGenerationProgress(startedProgress, message));
      setGenerating(false);
      return;
    }
    generationAbortRef.current?.abort();
    const controller = new AbortController();
    generationAbortRef.current = controller;
    const requestEpoch = generationGateRef.current.begin();
    try {
      const selectedScenarioCategory = SCENE_CATEGORIES.find(
        (item) => item.id === brief.scenarioId,
      );
      const effectiveProvider = requestedProvider;
      const generationSources = buildGenerationSourcePayload(
        brief.sourceAttachments,
        brief.visualAssets,
      );
      setGenerationProgress((current) =>
        advanceGenerationProgress(current, "requesting"),
      );
      const response = await fetch("/api/generate", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          ...(provider.apiKey && effectiveProvider !== "local"
            ? { "x-ai-api-key": provider.apiKey }
            : {}),
        },
        body: JSON.stringify({
          topic: brief.topic.trim(),
          audience: brief.audience,
          scenario: selectedScenarioCategory?.name || brief.scenarioId,
          objective: brief.objective.trim() || undefined,
          desiredOutcome: brief.desiredOutcome.trim() || undefined,
          durationMinutes: brief.durationMinutes,
          tone: brief.tone.trim() || undefined,
          density: brief.density,
          includeSpeakerNotes: brief.includeSpeakerNotes,
          storyArc: selectedScenarioCategory?.recommendedStoryArc.map(
            ({ id, label, purpose }) => ({ id, label, purpose }),
          ),
          pageCount: brief.slideCount,
          language: brief.language,
          theme: `${selectedTemplate.name} / ${STYLE_FACETS.find((item) => item.id === brief.styleId)?.name || brief.styleId}`,
          profileId: brief.profileId,
          imageStrategy: brief.imageStrategy,
          sourcePolicy: brief.sourcePolicy,
          citationPolicy: brief.citationPolicy,
          qaThreshold: brief.qaThreshold,
          customInstructions: brief.customInstructions || undefined,
          sourceContext: generationSources.sourceContext,
          sourceNames: generationSources.sourceNames,
          reasoning: {
            effort: provider.reasoningEffort,
            mode: provider.reasoningMode,
          },
          provider: effectiveProvider,
          ...(provider.baseUrl || provider.model || provider.timeoutMs
            ? {
                providerConfig: {
                  ...(provider.baseUrl ? { baseUrl: provider.baseUrl } : {}),
                  ...(provider.model ? { model: provider.model } : {}),
                  timeoutMs: provider.timeoutMs,
                },
              }
            : {}),
        }),
      });
      setGenerationProgress((current) =>
        advanceGenerationProgress(current, "parsing"),
      );
      const payload = (await response.json()) as
        | (DeckSpec & { pipeline?: GenerationPipelineReport })
        | { deck?: DeckSpec; error?: string };
      if (
        controller.signal.aborted ||
        !generationGateRef.current.isCurrent(requestEpoch)
      )
        return;
      if (!response.ok)
        throw new Error(
          "error" in payload && payload.error
            ? payload.error
            : "生成服务暂时不可用",
        );
      const deck =
        "deck" in payload && payload.deck
          ? payload.deck
          : (payload as DeckSpec);
      const pipeline = "pipeline" in payload ? payload.pipeline : undefined;
      const responseProvider = response.headers.get("x-deck-provider")?.trim();
      const responseModel = response.headers.get("x-deck-model")?.trim();
      const responseProviderHost = response.headers
        .get("x-deck-provider-host")
        ?.trim()
        .toLowerCase();
      const generatedProvider =
        pipeline?.effectiveProvider || responseProvider || effectiveProvider;
      if (
        responseProvider &&
        pipeline?.effectiveProvider &&
        responseProvider !== pipeline.effectiveProvider
      ) {
        throw new Error(
          "生成服务返回了互相矛盾的模型来源，结果未写入项目，请重试。",
        );
      }
      if (
        effectiveProvider !== "local" &&
        generatedProvider !== effectiveProvider
      ) {
        throw new Error(
          `请求的 ${effectiveProvider} 没有完成生成；服务实际返回 ${generatedProvider}。系统已阻止把回退内容标记为 AI 成果。`,
        );
      }
      if (effectiveProvider !== "local" && !responseProviderHost) {
        throw new Error("生成服务没有返回可验证的服务主机，结果未写入项目。");
      }
      if (
        (generatedProvider === "deepseek" || generatedProvider === "openai") &&
        responseProviderHost !== officialProviderHostname(generatedProvider)
      ) {
        throw new Error(
          `${generatedProvider} 的服务主机与官方来源不一致，结果未写入项目。`,
        );
      }
      const generatedModel =
        generatedProvider === "local"
          ? undefined
          : responseModel ||
            (generatedProvider === effectiveProvider
              ? provider.model || undefined
              : undefined);
      setGenerationProgress((current) =>
        advanceGenerationProgress(current, "layout"),
      );
      await waitForGenerationPaint();
      if (
        controller.signal.aborted ||
        !generationGateRef.current.isCurrent(requestEpoch)
      )
        return;
      const styledTemplate = applyStyleFacetToTemplate(
        selectedTemplate,
        brief.styleId,
      );
      const sourceEnrichedDeck = enrichDeckWithSourceBackedVisuals(
        deck,
        generationSources.sourceContext,
        generationSources.sourceNames,
      );
      const studio = await hydratePremiumMedia(
        createStudioDocument(sourceEnrichedDeck, styledTemplate),
      );
      studio.generation = {
        ...studio.generation,
        audience: brief.audience,
        desiredOutcome: brief.desiredOutcome,
        centralTakeaway: deck.subtitle || brief.objective,
        language: brief.language === "zh" ? "zh-CN" : "en-US",
        tone: brief.tone,
        slideCount: brief.slideCount,
        contentDensity:
          brief.density === "airy"
            ? "low"
            : brief.density === "dense"
              ? "high"
              : "balanced",
        visualStyle:
          STYLE_FACETS.find((item) => item.id === brief.styleId)?.name ||
          brief.styleId,
        includeSpeakerNotes: brief.includeSpeakerNotes,
        imageStrategy: brief.imageStrategy,
        sourcePolicy: brief.sourcePolicy,
        citationStyle: brief.citationPolicy,
        qaThreshold: brief.qaThreshold,
        accessibility: {
          ...studio.generation.accessibility,
          requireAltText: brief.requireAltText,
        },
        provider: generatedProvider,
        model: generatedModel,
        providerHost: responseProviderHost,
        skills: [
          ...new Set([
            ...studio.generation.skills,
            "direct-presentations",
            brief.profileId,
          ]),
        ],
        customInstructions: brief.customInstructions || undefined,
      };
      studio.storySections = studio.storySections.map((section, index) => ({
        ...section,
        name:
          SCENE_CATEGORIES.find((item) => item.id === brief.scenarioId)
            ?.recommendedStoryArc[index]?.label || section.name,
        objective:
          SCENE_CATEGORIES.find((item) => item.id === brief.scenarioId)
            ?.recommendedStoryArc[index]?.purpose || section.objective,
      }));
      let normalized = normalizeStudioDocument(studio);
      let recipeWarning = "";
      let visualAssetNotice = "";
      let visualAssetWarning =
        typeof normalized.theme.metadata?.premiumMediaWarning === "string"
          ? normalized.theme.metadata.premiumMediaWarning
          : "";
      const recipe = brief.recipeId
        ? LAYOUT_RECIPES.find((item) => item.id === brief.recipeId)
        : undefined;
      const recipeSlide = normalized.slides.find(
        (slide) => slide.type !== "cover" && slide.type !== "closing",
      );
      const recipeBlock = recipeSlide?.sections
        .flatMap((section) => section.blocks)
        .find((block) => !block.locked && block.visible);
      if (recipe && recipeSlide && recipeBlock) {
        try {
          const operations = createLayoutRecipeOperations(
            normalized,
            recipeSlide.id,
            recipeBlock.id,
            recipe,
            (prefix, index) =>
              `${prefix}-${requestEpoch}-${index}-${Date.now()}`,
          );
          normalized = applyStudioOperations(normalized, operations).document;
        } catch (error) {
          recipeWarning =
            error instanceof Error
              ? `指定版式未能应用：${error.message}`
              : "指定版式未能应用，已保留自动版式。";
        }
      }
      setGenerationProgress((current) =>
        advanceGenerationProgress(current, "assets"),
      );
      await waitForGenerationPaint();
      if (
        controller.signal.aborted ||
        !generationGateRef.current.isCurrent(requestEpoch)
      )
        return;
      if (brief.visualAssets.length) {
        const visualProposal = planVisualAssetPlacements(
          normalized,
          brief.visualAssets,
          { mode: "new-deck", maxAssetsPerSlide: 2 },
        );
        const ready = visualProposal.placements.filter(
          (placement) => placement.status === "ready",
        );
        const missingDescription = visualProposal.placements.filter(
          (placement) => placement.status === "needs-description",
        );
        const blocked = visualProposal.placements.filter(
          (placement) => placement.status === "blocked",
        );
        if (ready.length && visualProposal.operations.length) {
          try {
            normalized = applyStudioOperations(
              normalized,
              visualProposal.operations,
            ).document;
            visualAssetNotice = `已按用户说明自动放置 ${ready.length} 张图片`;
          } catch (error) {
            visualAssetWarning = `图片自动放置未能安全应用：${
              error instanceof Error ? error.message : "请在编辑器中预览后确认"
            }`;
          }
        }
        const boundaryWarnings = [
          missingDescription.length
            ? `${missingDescription.length} 张图片缺少说明，未自动放置`
            : "",
          blocked.length
            ? `${blocked.length} 张图片没有不遮挡内容的安全位置，未自动放置`
            : "",
        ].filter(Boolean);
        if (boundaryWarnings.length) {
          visualAssetWarning = [visualAssetWarning, ...boundaryWarnings]
            .filter(Boolean)
            .join("；");
        }
      }
      if (
        controller.signal.aborted ||
        !generationGateRef.current.isCurrent(requestEpoch)
      )
        return;
      setGenerationProgress((current) =>
        advanceGenerationProgress(current, "qa"),
      );
      await waitForGenerationPaint();
      const clientQa = runStudioQa(normalized);
      const clientQaWarning = clientQa.issues.find(
        (issue) => issue.severity === "error" || issue.severity === "warning",
      )?.message;
      setGenerationProgress((current) =>
        advanceGenerationProgress(
          current,
          "complete",
          Date.now(),
          `${normalized.slides.length} 页已生成；质量检查 ${clientQa.score} 分。`,
        ),
      );
      await waitForGenerationCompletion(provider.reducedMotion);
      if (
        controller.signal.aborted ||
        !generationGateRef.current.isCurrent(requestEpoch)
      )
        return;
      markDocumentChanged(normalized);
      setWizardOpen(false);
      setGenerationProgress(IDLE_GENERATION_PROGRESS);
      setView("editor");
      const generationWarning =
        recipeWarning ||
        visualAssetWarning ||
        pipeline?.warnings[0] ||
        clientQaWarning ||
        "";
      const generationNotice = visualAssetNotice
        ? `；${visualAssetNotice}`
        : "";
      const providerNotice =
        generatedProvider === "local"
          ? "本地智能模式"
          : `${generatedProvider}${generatedModel ? ` / ${generatedModel}` : ""}`;
      setToast({
        title: generationWarning
          ? "专业创作项目已建立，仍有边界提示"
          : "专业创作项目已建立",
        message: generationWarning
          ? `${providerNotice} 已生成 ${normalized.slides.length} 页并进入对象级工作台${generationNotice}；${generationWarning}`
          : `${providerNotice} 已生成 ${normalized.slides.length} 页并进入对象级工作台${generationNotice}；可继续编辑每个区块与元素。`,
        tone: generationWarning ? "warning" : "success",
      });
    } catch (error) {
      if (
        controller.signal.aborted ||
        !generationGateRef.current.isCurrent(requestEpoch) ||
        (error instanceof DOMException && error.name === "AbortError")
      )
        return;
      const message =
        error instanceof Error
          ? error.message
          : "你的创作简报已保留，请稍后重试。";
      setGenerationProgress((current) =>
        failGenerationProgress(current, message),
      );
    } finally {
      if (generationGateRef.current.isCurrent(requestEpoch)) {
        generationAbortRef.current = null;
        setGenerating(false);
      }
    }
  };

  const cancelGeneration = () => {
    generationAbortRef.current?.abort();
    generationAbortRef.current = null;
    generationGateRef.current.cancel();
    setGenerating(false);
    setGenerationProgress(IDLE_GENERATION_PROGRESS);
    setWizardOpen(false);
  };

  const openGenerationSettings = () => {
    generationAbortRef.current?.abort();
    generationAbortRef.current = null;
    generationGateRef.current.cancel();
    setGenerating(false);
    setGenerationProgress(IDLE_GENERATION_PROGRESS);
    setWizardOpen(false);
    setView("settings");
  };

  const exportDeck = async () => {
    if (!studioDocument) return;
    setExporting(true);
    try {
      const { generateStudioPptx } = await import("@/lib/studio-presentation");
      await generateStudioPptx(studioDocument, {
        fileName: `${studioDocument.title.replace(/[\\/:*?"<>|]/g, "-")}.pptx`,
        includeSpeakerNotes:
          provider.exportNotes && studioDocument.generation.includeSpeakerNotes,
      });
      setExportReport(null);
      setToast({
        title: "PPTX 已导出",
        message:
          provider.exportNotes && studioDocument.generation.includeSpeakerNotes
          ? "文字、基础形状、表格、图表和备注可在 PowerPoint 中继续编辑。"
          : "文字、基础形状、表格和图表可继续编辑；已按设置省略讲者备注。",
        tone: "success",
      });
    } catch (error) {
      setToast({
        title: "导出失败",
        message: error instanceof Error ? error.message : "请稍后重试。",
        tone: "error",
      });
    } finally {
      setExporting(false);
    }
  };

  const persistProjectDocument = async (
    document: StudioDocument,
    notify = true,
    checkpointLabel?: string,
  ): Promise<boolean> => {
    const revision = `${document.updatedAt}:${++revisionSequenceRef.current}`;
    const sequence = ++saveSequenceRef.current;
    const saving = savingSaveState(revision, saveStateRef.current);
    saveStateRef.current = saving;
    setSaveState(saving);
    try {
      const savePromise = saveQueueRef.current
        .catch(() => undefined)
        .then(() =>
          projectStore.save({
            id: document.id,
            title: document.title,
            updatedAt: document.updatedAt,
            document,
            templateId: selectedTemplateId,
          }),
        );
      saveQueueRef.current = savePromise.then(
        () => undefined,
        () => undefined,
      );
      const result = await savePromise;
      const versionResult = checkpointLabel
        ? await projectStore.createVersion(
            {
              id: document.id,
              title: document.title,
              updatedAt: document.updatedAt,
              document,
              templateId: selectedTemplateId,
            },
            checkpointLabel,
          )
        : undefined;
      const stillCurrent =
        sequence === saveSequenceRef.current &&
        saveStateRef.current.revision === revision &&
        studioDocumentRef.current === document;
      setProjects(projectStore.list());
      setProjectStorage({
        mode: result.persistent ? "persistent" : "session",
        warning: result.warning,
      });
      if (stillCurrent) {
        const saved = savedSaveState(
          revision,
          result.persistent,
          new Date().toISOString(),
          result.warning,
        );
        saveStateRef.current = saved;
        setSaveState(saved);
      }
      if (notify && stillCurrent) {
        setToast({
          title: result.persistent
            ? versionResult?.persistent === false
              ? "项目已保存，版本检查点仅在当前会话"
              : checkpointLabel
                ? "项目与版本检查点已保存"
                : "项目已保存到设备"
            : "项目未能安全保存",
          message:
            result.warning || versionResult?.warning ||
            "完整对象、素材与讲者备注已写入本设备项目库。",
          tone:
            result.warning || versionResult?.warning ? "warning" : "success",
        });
      }
      return result.persistent && stillCurrent;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "请先导出 PPTX，避免本次修改丢失。";
      if (
        sequence === saveSequenceRef.current &&
        saveStateRef.current.revision === revision
      ) {
        const failed = failedSaveState(
          revision,
          message,
          saveStateRef.current,
        );
        saveStateRef.current = failed;
        setSaveState(failed);
        setProjectStorage({ mode: "session", warning: message });
      }
      if (notify) {
        setToast({
          title: "保存失败",
          message,
          tone: "error",
        });
      }
      return false;
    }
  };

  const saveCurrentProject = async (): Promise<boolean> => {
    const current = studioDocumentRef.current || studioDocument;
    if (!current) return false;
    return persistProjectDocument(current, true, "手动保存");
  };

  const downloadTemplate = (template: Template) => {
    const manifest = createPublicTemplateManifest(template);
    const blob = new Blob([JSON.stringify(manifest, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${template.id}-template.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    setToast({
      title: "模板协议包已下载",
      message: "可保存、分享或提交到公开 GitHub 模板仓库。",
      tone: "success",
    });
  };

  const savePersonalTemplate = (sourceDocument: StudioDocument) => {
    const template = studioDocumentToTemplate(sourceDocument);
    const next = [
      template,
      ...customTemplates.filter((item) => item.id !== template.id),
    ];
    setCustomTemplates(next);
    setSelectedTemplateId(template.id);
    const warning = persistPersonalTemplates(next);
    setToast({
      title: warning ? "模板仅保留在当前会话" : "个人模板已保存",
      message:
        warning ||
        "设计系统已进入模板市场的“我的”分类，可继续复用或导出投稿包。",
      tone: warning ? "warning" : "success",
    });
  };

  const downloadStudioTemplatePackage = (sourceDocument: StudioDocument) => {
    const manifest = createStudioPublicTemplateManifest(sourceDocument);
    const blob = new Blob([JSON.stringify(manifest, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${manifest.id}-1.0.0-manifest.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    setToast({
      title: "GitHub 投稿包已下载",
      message:
        "包含主题、品牌、母版、版式和组件扩展；可按开放模板协议提交 Pull Request。",
      tone: "success",
    });
  };

  const handleImported = (
    imported: PreparedPptxImport,
    openDocument: boolean,
  ) => {
    const { template, warnings } = imported;
    const next = [
      template,
      ...customTemplates.filter((item) => item.id !== template.id),
    ];
    setCustomTemplates(next);
    setSelectedTemplateId(template.id);
    const persistenceWarning = persistPersonalTemplates(next);
    setImportOpen(false);
    if (openDocument && imported.document) {
      markDocumentChanged(normalizeStudioDocument(imported.document));
      setView("editor");
    }
    setToast({
      title: persistenceWarning
        ? "设计系统已提取，当前仅保留在会话"
        : openDocument
          ? "演示与设计系统已导入"
          : "设计系统提取完成",
      message: persistenceWarning
        ? persistenceWarning
        : warnings.length
          ? `已创建可详细调整的个人模板；完整报告含 ${warnings.length} 项边界提示。`
          : openDocument
            ? `已导入 ${imported.document?.slides.length || imported.metadata.slideCount} 页可编辑内容、主题色、字体和版式。`
            : "已提取主题色、字体和页面比例。",
      tone: persistenceWarning || warnings.length ? "warning" : "success",
    });
  };
  const handleGithubImported = (incoming: Template[]) => {
    const incomingIds = new Set(incoming.map((item) => item.id));
    const next = [
      ...incoming,
      ...customTemplates.filter((item) => !incomingIds.has(item.id)),
    ];
    setCustomTemplates(next);
    setSelectedTemplateId(incoming[0]?.id || selectedTemplateId);
    const warning = persistPersonalTemplates(next);
    if (warning) {
      setToast({
        title: "GitHub 模板仅保留在当前会话",
        message: warning,
        tone: "warning",
      });
    }
  };
  const handleAiTemplateCreated = (template: Template) => {
    const next = [
      template,
      ...customTemplates.filter((item) => item.id !== template.id),
    ];
    setCustomTemplates(next);
    setSelectedTemplateId(template.id);
    const warning = persistPersonalTemplates(next);
    setToast({
      title: warning ? "模板已生成，当前仅保留在会话" : "AI 个人模板已保存",
      message:
        warning ||
        "完整风格档案已进入“我的模板”：颜色、字体、间距、图片、图表和图标规则都可继续编辑。",
      tone: warning ? "warning" : "success",
    });
  };

  if (view === "template-designer" && studioDocument)
    return (
      <>
        <TemplateDesigner
          document={studioDocument}
          onClose={() => setView("editor")}
          onSave={async (next, message) => {
            markDocumentChanged(next);
            const persistent = await persistProjectDocument(
              next,
              false,
              "模板系统更新",
            );
            setToast({
              title: persistent ? message : "模板修改未能安全保存",
              message: persistent
                ? "主题、母版、版式、组件与品牌设置已写入设备项目。"
                : saveStateRef.current.message ||
                  "修改仍保留在当前页面；请重试或下载投稿包备份。",
              tone: persistent ? "success" : "warning",
            });
            return persistent;
          }}
          onSavePersonalTemplate={savePersonalTemplate}
          onDownloadPackage={downloadStudioTemplatePackage}
        />
        {toast ? (
          <ToastView toast={toast} onClose={() => setToast(null)} />
        ) : null}
      </>
    );
  if (view === "editor" && studioDocument && selectedTemplate)
    return (
      <>
        <StudioEditor
          document={studioDocument}
          template={selectedTemplate}
          provider={
            provider.privacyMode === "strict"
              ? {
                  ...provider,
                  provider: "local",
                  apiKey: "",
                  baseUrl: "",
                  model: "",
                }
              : provider
          }
          exporting={exporting}
          autoSaveEnabled={provider.autoSave}
          onChange={markDocumentChanged}
          onSave={() => void saveCurrentProject()}
          onBack={() => {
            if (hasUnsavedDocumentChanges(saveStateRef.current)) {
              setPendingLeaveView("library");
              return;
            }
            setView("library");
          }}
          onExport={(report) => setExportReport(report)}
          onOpenTemplateDesigner={() => setView("template-designer")}
          onNotify={setToast}
          saveStatus={
            saveState.phase === "clean" ? undefined : (
              <SaveStatusView
                key={saveState.phase}
                state={saveState}
                autoSaveEnabled={provider.autoSave}
                onSave={() => void saveCurrentProject()}
              />
            )
          }
        />
        {exportReport ? (
          <ExportDialog
            report={exportReport}
            exporting={exporting}
            blockOnErrors={provider.blockExportOnQa}
            includeSpeakerNotes={
              provider.exportNotes && studioDocument.generation.includeSpeakerNotes
            }
            onClose={() => setExportReport(null)}
            onExport={exportDeck}
          />
        ) : null}
        {pendingLeaveView ? (
          <LeaveEditorDialog
            saving={saveState.phase === "saving"}
            onCancel={() => setPendingLeaveView(null)}
            onDiscard={() => {
              const target = pendingLeaveView;
              setPendingLeaveView(null);
              clearCurrentDocument();
              setView(target);
            }}
            onSaveAndLeave={() => {
              const target = pendingLeaveView;
              const current = studioDocumentRef.current;
              if (!current) return;
              void persistProjectDocument(
                current,
                true,
                "保存并离开",
              ).then((persistent) => {
                if (!persistent) return;
                setPendingLeaveView(null);
                setView(target);
              });
            }}
          />
        ) : null}
        {toast ? (
          <ToastView toast={toast} onClose={() => setToast(null)} />
        ) : null}
      </>
    );
  if (view === "workbook")
    return (
      <>
        <WorkbookStudio
          onBack={() => setView("home")}
          onNotify={(message, tone = "info") =>
            setToast({
              title: tone === "error" ? "Excel 操作未完成" : "Excel 工作簿",
              message,
              tone: tone === "info" ? undefined : tone,
            })
          }
        />
        {toast ? (
          <ToastView toast={toast} onClose={() => setToast(null)} />
        ) : null}
      </>
    );

  return (
    <div className="app-shell">
      <Header
        view={view}
        onView={setView}
        onSettings={() => setView("settings")}
      />
      {view === "home" ? (
        <HomeView
          topic={topic}
          setTopic={setTopic}
          selectedScenario={selectedScenario}
          setSelectedScenario={setSelectedScenario}
          onCreate={() => {
            if (!topic.trim()) setTopic("关键决策提案");
            setWizardOpen(true);
          }}
          onOneClickCreate={() => {
            if (!topic.trim()) return;
            setWizardOpen(true);
            void generate(
              createOneClickCreationBrief({
                topic,
                scenarioId: selectedScenario,
                language: provider.defaultLanguage,
              }),
            );
          }}
          onTemplates={() => setView("templates")}
          onImport={() => setImportOpen(true)}
          onWorkbook={() => setView("workbook")}
          importedName={customTemplates[0]?.name}
        />
      ) : null}
      {view === "templates" ? (
        <TemplateMarket
          templates={templates}
          selectedId={selectedTemplateId}
          provider={
            provider.privacyMode === "strict"
              ? { provider: "local" }
              : provider
          }
          onSelect={setSelectedTemplateId}
          onTemplateCreated={handleAiTemplateCreated}
          onDownload={downloadTemplate}
          onUse={(id) => {
            setSelectedTemplateId(id);
            setSelectedStyleId(undefined);
            setSelectedRecipeId(undefined);
            setView("home");
            setWizardOpen(true);
          }}
          onCatalogUse={(result) => {
            if (result.item.kind === "scenario") {
              setSelectedScenario(result.item.id);
            } else if (result.item.kind === "style") {
              setSelectedStyleId(result.item.id);
            } else if (result.item.kind === "recipe") {
              setSelectedRecipeId(result.item.id);
            }
            setView("home");
            setWizardOpen(true);
          }}
          onImportClick={() => setImportOpen(true)}
          onGithub={() => setGithubOpen(true)}
        />
      ) : null}
      {view === "library" ? (
        <Library
          projects={projects}
          loading={!projectStoreReady}
          autoSaveEnabled={provider.autoSave}
          storage={projectStorage}
          onOpen={(project) => {
            void projectStore
              .get(project.id)
              .then((saved) => {
                if (!saved) throw new Error("设备项目记录不存在或已被清理。");
                markDocumentLoaded(
                  normalizeStudioDocument(saved.document),
                  projectStorage.mode === "persistent",
                );
                setSelectedTemplateId(saved.templateId);
                setView("editor");
              })
              .catch((error) => {
                setToast({
                  title: "项目无法打开",
                  message:
                    error instanceof Error
                      ? error.message
                      : "本地项目结构已损坏。",
                  tone: "error",
                });
              });
          }}
          onDelete={(project) => {
            if (
              !window.confirm(`确定删除「${project.title}」？此操作无法撤销。`)
            )
              return;
            void projectStore
              .delete(project.id)
              .then((result) => {
                setProjects(projectStore.list());
                if (result.deleted && studioDocument?.id === project.id)
                  clearCurrentDocument();
                setToast({
                  title: result.deleted
                    ? result.persistent
                      ? "项目已删除"
                      : "已从当前会话移除"
                    : "项目删除失败",
                  message:
                    result.warning ||
                    `「${project.title}」已从设备项目库删除。`,
                  tone: result.deleted
                    ? result.warning
                      ? "warning"
                      : "success"
                    : "error",
                });
              })
              .catch((error) => {
                setToast({
                  title: "项目删除失败",
                  message:
                    error instanceof Error ? error.message : "请稍后重试。",
                  tone: "error",
                });
              });
          }}
          onVersions={(project) => {
            setVersionProject(project);
            setVersionSummaries([]);
            setVersionsLoading(true);
            void projectStore
              .listVersions(project.id)
              .then(setVersionSummaries)
              .catch((error) => {
                setToast({
                  title: "版本历史无法读取",
                  message:
                    error instanceof Error ? error.message : "请稍后重试。",
                  tone: "error",
                });
              })
              .finally(() => setVersionsLoading(false));
          }}
          onCreate={() => {
            setView("home");
            setWizardOpen(true);
          }}
        />
      ) : null}
      {view === "settings" ? (
        <SettingsView
          settings={provider}
          onChange={setProvider}
          onSave={() => {
            try {
              localStorage.setItem(
                "chenguang-provider-v2",
                JSON.stringify({ ...provider, apiKey: "" }),
              );
              setToast({
                title: "设置已保存",
                message:
                  provider.privacyMode === "strict"
                    ? "严格隐私模式已启用，只使用本地 AI。"
                    : "密钥只保留在当前页面会话中。",
                tone: "success",
              });
            } catch (error) {
              setToast({
                title: "设置未能写入设备",
                message:
                  error instanceof Error
                    ? error.message
                    : "设置仅在当前页面有效，请检查浏览器存储权限。",
                tone: "error",
              });
            }
          }}
        />
      ) : null}
      <footer className="site-footer">
        <Logo />
        <span>AI 原生、对象级可控的演示与工作簿工作台</span>
        <div>
          <a
            href="/templates/README"
            onClick={(event) => {
              event.preventDefault();
              setView("templates");
            }}
          >
            <Github size={15} />
            开放模板协议
          </a>
          <button onClick={() => setView("settings")}>专业设置</button>
        </div>
      </footer>
      {wizardOpen && selectedTemplate ? (
        <CreationWizard
          initialTopic={topic}
          initialScenarioId={selectedScenario}
          initialStyleId={selectedStyleId}
          initialRecipeId={selectedRecipeId}
          initialLanguage={provider.defaultLanguage}
          templateName={selectedTemplate.name}
          onClose={cancelGeneration}
          onCreate={generate}
          onOpenSettings={openGenerationSettings}
          generating={generating}
          generationProgress={generationProgress}
        />
      ) : null}
      {importOpen ? (
        <ImportDialog
          onClose={() => setImportOpen(false)}
          onImported={handleImported}
          provider={
            provider.privacyMode === "strict"
              ? { provider: "local" }
              : provider
          }
        />
      ) : null}
      {githubOpen ? (
        <GithubDialog
          onClose={() => setGithubOpen(false)}
          onImported={handleGithubImported}
          onNotify={setToast}
        />
      ) : null}
      {versionProject ? (
        <VersionHistoryDialog
          project={versionProject}
          versions={versionSummaries}
          loading={versionsLoading}
          storage={projectStorage}
          onClose={() => setVersionProject(null)}
          onRestore={(version) => {
            setVersionsLoading(true);
            void projectStore
              .getVersion(version.id)
              .then((checkpoint) => {
                if (!checkpoint)
                  throw new Error("此版本检查点不存在或已被容量策略清理。");
                setSelectedTemplateId(checkpoint.templateId);
                const restored = normalizeStudioDocument(
                  checkpoint.document,
                );
                const restoredCopy = createRestoredWorkingCopy(restored, {
                  nonce:
                    globalThis.crypto?.randomUUID?.() ??
                    `${Date.now()}-${Math.random().toString(36).slice(2)}`,
                });
                markDocumentChanged(restoredCopy);
                setVersionProject(null);
                setView("editor");
                setToast({
                  title: "版本已恢复为工作副本",
                  message:
                    "已创建独立项目副本，自动保存也不会覆盖原项目；检查后可点击保存建立新检查点。",
                  tone: "success",
                });
              })
              .catch((error) => {
                setToast({
                  title: "版本恢复失败",
                  message:
                    error instanceof Error ? error.message : "请稍后重试。",
                  tone: "error",
                });
              })
              .finally(() => setVersionsLoading(false));
          }}
        />
      ) : null}
      {toast ? (
        <ToastView toast={toast} onClose={() => setToast(null)} />
      ) : null}
    </div>
  );
}
