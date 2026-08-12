"use client";

import {
  ArrowLeft,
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
  LayoutGrid,
  LoaderCircle,
  LockKeyhole,
  Menu,
  MonitorPlay,
  Palette,
  PanelRightClose,
  Plus,
  Search,
  Settings2,
  Share2,
  ShieldCheck,
  Sparkles,
  Upload,
  Undo2,
  WandSparkles,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { generatePptx } from "@/lib/presentation";
import { importPptxTemplate } from "@/lib/pptx-import";
import { createPublicTemplateManifest } from "@/lib/template-manifest";
import { BUILT_IN_TEMPLATES } from "@/lib/templates";
import type { DeckSlide, DeckSpec, Template } from "@/lib/types";

type View = "home" | "templates" | "library" | "settings" | "editor";
type Toast = { title: string; message: string; tone?: "success" | "warning" | "error" };

type ProviderSettings = {
  provider: "local" | "deepseek" | "openai" | "compatible" | "codex-bridge";
  apiKey: string;
  baseUrl: string;
  model: string;
};

const quickPrompts = ["产品发布", "季度复盘", "毕业答辩", "项目方案", "培训课件"];

const initialProvider: ProviderSettings = {
  provider: "local",
  apiKey: "",
  baseUrl: "",
  model: "",
};

const previewSlides = [
  { eyebrow: "FY 2026", title: "让增长变得可复制", metric: "+38%", caption: "核心业务同比增长" },
  { eyebrow: "MARKET", title: "一个更清晰的机会窗口", metric: "4.2×", caption: "重点市场增速" },
  { eyebrow: "ROADMAP", title: "把洞察变成行动", metric: "90 天", caption: "完成关键落地" },
];

const normaliseImportedTemplate = (template: Template, index: number): Template => ({
  ...template,
  id: template.id || `imported-${Date.now()}-${index}`,
  name: template.name || "我的 PPT 模板",
  description: template.description || "从现有演示中提取的主题与版式",
  author: template.author || "我的模板",
  tags: template.tags?.length ? template.tags : ["个人", "已提取"],
});

function Logo() {
  return (
    <span className="brand" aria-label="呈光 AI">
      <span className="brand-mark" aria-hidden="true"><Sparkles size={18} /></span>
      <span>呈光</span><span className="brand-ai">AI</span>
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

function TemplateArtwork({ template, large = false }: { template: Template; large?: boolean }) {
  const colors = template.colors;
  return (
    <div
      className={`template-art ${large ? "template-art-large" : ""}`}
      style={{
        background: colors.background,
        color: colors.text,
        ["--template-primary" as string]: colors.primary,
        ["--template-accent" as string]: colors.accent,
      }}
      aria-label={`${template.name} 模板预览`}
    >
      <div className="template-kicker">PRESENTATION / 01</div>
      <div className="template-art-main">
        <span className="template-rule" />
        <strong>让想法<br />被看见</strong>
        <p>Beautiful ideas, beautifully told.</p>
      </div>
      <div className="template-orbit" />
      <div className="template-number">01</div>
    </div>
  );
}

function Header({ view, onView, onSettings }: { view: View; onView: (view: View) => void; onSettings: () => void }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  return (
    <header className="app-header">
      <button className="brand-button" onClick={() => onView("home")}><Logo /></button>
      <nav className={mobileOpen ? "main-nav main-nav-open" : "main-nav"} aria-label="主导航">
        <button className={view === "home" ? "active" : ""} onClick={() => { onView("home"); setMobileOpen(false); }}>开始创作</button>
        <button className={view === "templates" ? "active" : ""} onClick={() => { onView("templates"); setMobileOpen(false); }}>模板市场</button>
        <button className={view === "library" ? "active" : ""} onClick={() => { onView("library"); setMobileOpen(false); }}>我的演示</button>
      </nav>
      <div className="header-actions">
        <button className="provider-chip" onClick={onSettings} aria-label="打开 AI 设置">
          <span className="status-dot" /> AI 已就绪
        </button>
        <button className="icon-button" onClick={onSettings} aria-label="设置"><Settings2 size={19} /></button>
        <button className="avatar" aria-label="个人账户">光</button>
        <button className="mobile-menu icon-button" onClick={() => setMobileOpen(!mobileOpen)} aria-label="打开菜单"><Menu size={20} /></button>
      </div>
    </header>
  );
}

function HomeView({
  topic,
  setTopic,
  onGenerate,
  onTemplates,
  onImport,
  generating,
  importedName,
}: {
  topic: string;
  setTopic: (value: string) => void;
  onGenerate: () => void;
  onTemplates: () => void;
  onImport: () => void;
  generating: boolean;
  importedName?: string;
}) {
  const [slideIndex, setSlideIndex] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const current = previewSlides[slideIndex];
  return (
    <main className="home-view">
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow"><span><Sparkles size={14} /></span> 从一句话到可交付演示稿</div>
          <h1>把想法说出来，<br /><span>演示稿就做好了</span></h1>
          <p className="hero-description">写主题、传材料或导入现有 PPT。AI 会完成故事线、文案、排版和校对，你只需做决定。</p>
          <div className="composer">
            <textarea
              value={topic}
              onChange={(event) => setTopic(event.target.value)}
              placeholder="例如：为下周董事会制作一份 12 页的 Q3 业务复盘，稳重、数据驱动，重点讲增长与利润。"
              aria-label="描述你想制作的演示稿"
              rows={4}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") onGenerate();
              }}
            />
            <div className="composer-tools">
              <div>
                <button onClick={() => fileRef.current?.click()}><FilePlus2 size={17} />添加材料</button>
                <button onClick={onImport}><Upload size={17} />导入 PPT</button>
                <button onClick={onTemplates}><Palette size={17} />选择模板</button>
              </div>
              <Button variant="primary" onClick={onGenerate} loading={generating} disabled={generating}>
                {generating ? "正在创作" : "一键生成"}<ArrowRight size={17} />
              </Button>
            </div>
            <input ref={fileRef} type="file" hidden multiple accept=".pdf,.docx,.txt,.md,.csv,.xlsx" onChange={(event) => event.target.files?.length && alert(`已添加 ${event.target.files.length} 份材料。首版会以文件名作为创作上下文。`)} />
          </div>
          <div className="suggestions">
            <span>试试：</span>
            {quickPrompts.map((prompt) => <button key={prompt} onClick={() => setTopic(`${prompt}：`)}>{prompt}</button>)}
          </div>
          <div className="privacy-note"><ShieldCheck size={16} />你的材料默认保持私有，只有主动发布的模板才会进入公开仓库。{importedName ? ` 已载入「${importedName}」。` : ""}</div>
        </div>
        <div className="hero-stage" aria-label="模板效果预览">
          <div className="stage-glow stage-glow-one" />
          <div className="stage-glow stage-glow-two" />
          <div className="preview-deck">
            <div className="preview-paper paper-back-two" />
            <div className="preview-paper paper-back-one" />
            <div className="preview-paper paper-main">
              <div className="preview-topline"><span>{current.eyebrow}</span><span>呈光 AI</span></div>
              <div className="preview-content">
                <div>
                  <span className="mini-label">EXECUTIVE STORY</span>
                  <h2>{current.title}</h2>
                  <p>让每一页都服务于同一个清晰结论。</p>
                </div>
                <div className="metric-card"><strong>{current.metric}</strong><span>{current.caption}</span></div>
              </div>
              <div className="preview-chart"><i /><i /><i /><i /><i /><i /></div>
              <div className="preview-footer"><span>内容、数据与图表均可编辑</span><b>01</b></div>
            </div>
          </div>
          <div className="template-match"><Check size={15} />已为你匹配「曜石商务」模板 · 16:9</div>
          <div className="preview-dots" role="tablist" aria-label="预览页面">
            {previewSlides.map((_, index) => <button key={index} className={index === slideIndex ? "active" : ""} onClick={() => setSlideIndex(index)} aria-label={`查看第 ${index + 1} 张预览`} />)}
          </div>
        </div>
      </section>
      <section className="proof-strip">
        <article><strong>3 步</strong><span>从主题到 PPTX</span></article>
        <article><strong>100%</strong><span>元素保持可编辑</span></article>
        <article><strong>本地</strong><span>模板提取更安心</span></article>
        <article><strong>开放</strong><span>GitHub 模板生态</span></article>
      </section>
      <section className="home-section">
        <div className="section-heading">
          <div><span className="section-kicker">CURATED FOR YOU</span><h2>从一套好模板开始</h2></div>
          <button onClick={onTemplates}>查看全部模板 <ArrowRight size={16} /></button>
        </div>
        <div className="template-row">
          {BUILT_IN_TEMPLATES.slice(0, 4).map((template) => (
            <button className="mini-template-card" key={template.id} onClick={onTemplates}>
              <TemplateArtwork template={template} />
        <span><b>{template.name}</b><small>{(template.tags || []).slice(0, 2).join(" · ")}</small></span>
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}

function TemplateMarket({
  templates,
  selectedId,
  onSelect,
  onUse,
  onDownload,
  onImportClick,
  onGithub,
}: {
  templates: Template[];
  selectedId: string;
  onSelect: (id: string) => void;
  onUse: (id: string) => void;
  onDownload: (template: Template) => void;
  onImportClick: () => void;
  onGithub: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("全部");
  const filtered = templates.filter((template) => {
    const matchesQuery = `${template.name} ${template.description} ${(template.tags || []).join(" ")}`.toLowerCase().includes(query.toLowerCase());
    const matchesFilter = filter === "全部" || (template.tags || []).includes(filter) || (filter === "我的" && template.source.kind !== "built-in");
    return matchesQuery && matchesFilter;
  });
  return (
    <main className="market-view page-shell">
      <div className="page-title-row">
        <div><div className="eyebrow"><LayoutGrid size={14} /> 开放模板生态</div><h1>找到与你的内容<br />真正匹配的模板</h1><p>官方与 GitHub 社区模板均可免费预览、下载和继续创作。</p></div>
        <div className="page-actions"><Button onClick={onImportClick}><Upload size={17} />创建我的模板</Button><Button variant="dark" onClick={onGithub}><Github size={17} />从 GitHub 导入</Button></div>
      </div>
      <div className="market-toolbar">
        <label className="search-box"><Search size={18} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索场景、风格或作者" /></label>
        <div className="filter-pills">{["全部", "商务", "创意", "简约", "我的"].map(item => <button className={filter === item ? "active" : ""} key={item} onClick={() => setFilter(item)}>{item}</button>)}</div>
      </div>
      <div className="market-grid">
        {filtered.map((template) => (
          <article className={`market-card ${selectedId === template.id ? "selected" : ""}`} key={template.id}>
            <button className="art-button" onClick={() => onSelect(template.id)}><TemplateArtwork template={template} large /></button>
            <div className="market-card-body">
              <div><h3>{template.name}</h3><p>{template.description}</p></div>
              <div className="template-meta"><span>by {template.author}</span><span>16:9</span></div>
              <div className="tag-row">{(template.tags || []).slice(0, 3).map(tag => <span key={tag}>{tag}</span>)}</div>
              <div className="card-actions"><Button onClick={() => onSelect(template.id)}>{selectedId === template.id ? <><Check size={16} />已选择</> : "预览"}</Button><Button onClick={() => onDownload(template)}><Download size={15} />免费下载</Button><Button variant="primary" onClick={() => onUse(template.id)}>用它生成</Button></div>
            </div>
          </article>
        ))}
      </div>
    </main>
  );
}

function Library({ projects, onOpen, onCreate }: { projects: DeckSpec[]; onOpen: (deck: DeckSpec) => void; onCreate: () => void }) {
  return (
    <main className="library-view page-shell">
      <div className="page-title-row compact">
        <div><div className="eyebrow"><Cloud size={14} /> 自动保存在此设备</div><h1>我的演示</h1><p>继续编辑最近的作品，或从一个新想法开始。</p></div>
        <Button variant="primary" onClick={onCreate}><Plus size={17} />新建演示</Button>
      </div>
      {projects.length ? <div className="project-grid">{projects.map((deck, index) => (
        <button key={`${deck.title}-${index}`} className="project-card" onClick={() => onOpen(deck)}>
          <div className="project-cover"><span>呈光 AI</span><h3>{deck.title}</h3><small>{deck.subtitle}</small></div>
          <div className="project-details"><div><b>{deck.title}</b><span>{deck.slides.length} 页 · 刚刚更新</span></div><ArrowRight size={18} /></div>
        </button>
      ))}</div> : <div className="empty-state"><div><FileText size={28} /></div><h2>还没有演示稿</h2><p>输入一句话，第一份作品很快就会出现在这里。</p><Button variant="primary" onClick={onCreate}>开始创作</Button></div>}
    </main>
  );
}

function SettingsView({ settings, onChange, onSave }: { settings: ProviderSettings; onChange: (settings: ProviderSettings) => void; onSave: () => void }) {
  const providers: Array<{ id: ProviderSettings["provider"]; name: string; description: string; icon: React.ReactNode }> = [
    { id: "local", name: "本地智能模式", description: "无需密钥，立即生成结构完整的演示稿", icon: <Sparkles size={22} /> },
    { id: "deepseek", name: "DeepSeek", description: "连接 DeepSeek 的 OpenAI 兼容接口", icon: <Zap size={22} /> },
    { id: "openai", name: "OpenAI", description: "使用 Responses API 与结构化输出", icon: <Bot size={22} /> },
    { id: "compatible", name: "兼容接口", description: "连接任意 OpenAI-compatible 服务", icon: <Code2 size={22} /> },
    { id: "codex-bridge", name: "Codex 本地桥接", description: "面向高级模板工程与自动化工作流", icon: <MonitorPlay size={22} /> },
  ];
  return (
    <main className="settings-view page-shell narrow-shell">
      <div className="page-title-row compact"><div><div className="eyebrow"><Bot size={14} /> BYO AI</div><h1>连接你的 AI</h1><p>使用内置模式，或连接 DeepSeek、OpenAI、Codex 与兼容接口。</p></div></div>
      <div className="settings-panel">
        <div className="provider-list">
          {providers.map(provider => (
            <button key={provider.id} className={settings.provider === provider.id ? "provider-card active" : "provider-card"} onClick={() => onChange({ ...settings, provider: provider.id, baseUrl: provider.id === "deepseek" ? "https://api.deepseek.com" : provider.id === "openai" ? "https://api.openai.com" : provider.id === "codex-bridge" ? "http://localhost:8788" : "", model: provider.id === "deepseek" ? "deepseek-v4-flash" : provider.id === "openai" ? "gpt-5.6-terra" : "" })}>
              <span className="provider-icon">{provider.icon}</span><span><b>{provider.name}</b><small>{provider.description}</small></span>{settings.provider === provider.id ? <Check size={19} /> : null}
            </button>
          ))}
        </div>
        <div className="connection-form">
          <div className="connection-heading"><span><LockKeyhole size={19} /></span><div><h2>{settings.provider === "local" ? "无需配置" : "连接设置"}</h2><p>{settings.provider === "local" ? "内容留在当前流程中，可随时切换云端模型。" : "密钥仅用于当前设备上的请求，不写入项目或模板。"}</p></div></div>
          {settings.provider !== "local" ? <>
            <label>API Key<input type="password" value={settings.apiKey} onChange={e => onChange({ ...settings, apiKey: e.target.value })} placeholder="sk-••••••••••••" autoComplete="off" /></label>
            <label>Base URL<input value={settings.baseUrl} onChange={e => onChange({ ...settings, baseUrl: e.target.value })} placeholder="https://api.example.com" /></label>
            <label>模型<input value={settings.model} onChange={e => onChange({ ...settings, model: e.target.value })} placeholder="模型名称" /></label>
          </> : <div className="local-mode-note"><ShieldCheck size={22} /><div><b>开箱即用</b><p>本地模式会根据主题、受众和页数构建专业故事线；接入模型后可获得更细致的行业文案。</p></div></div>}
          <Button variant="primary" onClick={onSave}><Check size={17} />保存并测试</Button>
        </div>
      </div>
    </main>
  );
}

function SlideCanvas({ slide, template }: { slide: DeckSlide; template: Template }) {
  const colors = template.colors;
  if (slide.type === "cover") {
    return <div className="slide-canvas slide-cover" style={{ background: colors.background, color: colors.text, ["--p" as string]: colors.primary, ["--a" as string]: colors.accent }}><div className="canvas-mark">呈光 AI</div><div className="canvas-cover-copy"><span>PRESENTATION / 2026</span><h1>{slide.title}</h1><p>{slide.subtitle}</p></div><div className="canvas-orbit" /><div className="canvas-page">01</div></div>;
  }
  if (slide.type === "data" || slide.type === "metrics") {
    const metric = slide.metrics?.[0];
    return <div className="slide-canvas slide-data" style={{ background: colors.background, color: colors.text, ["--p" as string]: colors.primary, ["--a" as string]: colors.accent }}><div className="canvas-mark">呈光 AI</div><div className="canvas-section-label">KEY METRIC</div><h2>{slide.title}</h2><div className="data-layout"><div className="data-metric"><strong>{metric?.value || "38%"}</strong><span>{metric?.label || slide.subtitle || "关键指标"}</span></div><div className="canvas-bars">{[44, 57, 50, 72, 78, 92].map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}</div></div><div className="canvas-bottom-rule" /></div>;
  }
  if (slide.type === "end" || slide.type === "closing") {
    return <div className="slide-canvas slide-closing" style={{ background: colors.primary, color: colors.background, ["--p" as string]: colors.primary, ["--a" as string]: colors.accent }}><div className="canvas-mark">呈光 AI</div><span className="large-quote">“</span><h2>{slide.title}</h2><p>{slide.subtitle || slide.callToAction}</p><div className="closing-orbit" /></div>;
  }
  const points = slide.type === "content" || slide.type === "section" || slide.type === "quote" ? (slide.content || slide.bullets || slide.columns?.flatMap(column => column.bullets || []) || []) : [];
  return <div className="slide-canvas slide-content" style={{ background: colors.background, color: colors.text, ["--p" as string]: colors.primary, ["--a" as string]: colors.accent }}><div className="canvas-mark">呈光 AI</div><div className="canvas-section-label">INSIGHT</div><h2>{slide.title}</h2>{slide.subtitle ? <p className="canvas-subtitle">{slide.subtitle}</p> : null}<div className="content-points">{points.slice(0, 4).map((item, index) => <div key={index}><span>0{index + 1}</span><p>{item}</p></div>)}</div><div className="canvas-page">{(slide.id || "02").replace(/\D/g, "") || "02"}</div></div>;
}

function Editor({
  deck,
  setDeck,
  template,
  onBack,
  onExport,
  exporting,
  onNotify,
}: {
  deck: DeckSpec;
  setDeck: (deck: DeckSpec) => void;
  template: Template;
  onBack: () => void;
  onExport: () => void;
  exporting: boolean;
  onNotify: (toast: Toast) => void;
}) {
  const [selected, setSelected] = useState(0);
  const [aiPanel, setAiPanel] = useState(true);
  const [aiInput, setAiInput] = useState("");
  const [history, setHistory] = useState<DeckSpec[]>([]);
  const slide = deck.slides[selected] || deck.slides[0];
  const updateSlide = (patch: Partial<DeckSlide>) => {
    const slides = deck.slides.map((item, index) => index === selected ? { ...item, ...patch } : item);
    setDeck({ ...deck, slides });
  };
  const applyAI = (action?: string) => {
    const instruction = action || aiInput;
    if (!instruction.trim()) return;
    let next = { ...slide };
    if (instruction.includes("精简") && slide.type === "content") next = { ...slide, bullets: (slide.bullets || []).map(item => item.length > 24 ? `${item.slice(0, 23)}…` : item).slice(0, 3) };
    else if (instruction.includes("数据")) next = { ...next, type: "data", metrics: "metrics" in next && next.metrics?.length ? next.metrics : [{ value: "38%", label: "核心变化" }] } as DeckSlide;
    else if (instruction.includes("总结")) {
      const newSlide: DeckSlide = { id: `slide-${deck.slides.length + 1}`, type: "closing", title: "把共识带向行动", subtitle: "谢谢", callToAction: "聚焦关键目标，从今天开始执行。", notes: "用一句话重申本次演示的核心主张。" };
      setHistory(current => [...current.slice(-19), deck]);
      setDeck({ ...deck, slides: [...deck.slides, newSlide] });
      setSelected(deck.slides.length);
      setAiInput("");
      onNotify({ title: "已补充总结页", message: "新页面已加入末尾，可继续修改。", tone: "success" });
      return;
    } else next.subtitle = `${slide.subtitle || ""} ${instruction}`.trim();
    setHistory(current => [...current.slice(-19), deck]);
    updateSlide(next);
    setAiInput("");
    onNotify({ title: "AI 修改已应用", message: "可随时点击顶部的撤销按钮恢复原稿。", tone: "success" });
  };
  const undoAIChange = () => {
    const previous = history.at(-1);
    if (!previous) return;
    setDeck(previous);
    setHistory(current => current.slice(0, -1));
    setSelected(current => Math.min(current, previous.slides.length - 1));
    onNotify({ title: "已恢复上一版", message: "刚才的 AI 修改已撤销。", tone: "success" });
  };
  return (
    <main className={`editor-view ${aiPanel ? "" : "editor-no-ai"}`}>
      <div className="editor-topbar">
        <button className="editor-back" onClick={onBack}><ArrowLeft size={18} />返回</button>
        <div className="document-name"><input value={deck.title} onChange={e => setDeck({ ...deck, title: e.target.value })} aria-label="演示稿名称" /><span><Cloud size={13} />已自动保存</span></div>
        <div className="editor-actions"><button className="icon-button" onClick={undoAIChange} disabled={!history.length} aria-label="撤销上一次 AI 修改" title="撤销上一次 AI 修改"><Undo2 size={18} /></button><button className="icon-button" onClick={() => onNotify({ title: "分享链接已准备", message: "云端分享将在绑定存储后启用。", tone: "warning" })} aria-label="分享演示"><Share2 size={18} /></button><Button onClick={() => setAiPanel(!aiPanel)}><PanelRightClose size={17} />AI 助手</Button><Button variant="primary" onClick={onExport} loading={exporting}><Download size={17} />导出 PPTX</Button></div>
      </div>
      <aside className="slide-nav">
        <div className="slide-nav-title"><b>{deck.slides.length} 页</b><button onClick={() => { const added: DeckSlide = { id: `slide-${deck.slides.length + 1}`, type: "content", title: "新页面", subtitle: "点击编辑标题与内容", bullets: ["第一条关键信息", "第二条关键信息"], notes: "" }; setDeck({ ...deck, slides: [...deck.slides, added] }); setSelected(deck.slides.length); }} aria-label="新建一页"><Plus size={16} /></button></div>
        <div className="slide-thumbnails">{deck.slides.map((item, index) => <button key={item.id || index} className={index === selected ? "slide-thumb active" : "slide-thumb"} onClick={() => setSelected(index)}><span>{index + 1}</span><div style={{ background: template.colors.background, color: template.colors.text, borderTopColor: template.colors.primary }}><b>{item.title}</b><small>{item.type === "content" ? item.bullets?.[0] : item.subtitle}</small></div></button>)}</div>
      </aside>
      <section className="canvas-area">
        <div className="canvas-toolbar"><span>页面 {selected + 1} / {deck.slides.length}</span><span>16:9 · {template.name}</span></div>
        <div className="canvas-frame"><SlideCanvas slide={slide} template={template} /></div>
        <div className="inline-editor">
          <label>页面标题<input value={slide.title} onChange={e => updateSlide({ title: e.target.value })} /></label>
          <label>副标题<input value={slide.subtitle || ""} onChange={e => updateSlide({ subtitle: e.target.value })} /></label>
        </div>
      </section>
      {aiPanel ? <aside className="ai-panel">
        <div className="ai-panel-title"><span><WandSparkles size={18} /></span><div><b>AI 助手</b><small>已带上当前页上下文</small></div><button onClick={() => setAiPanel(false)}><X size={17} /></button></div>
        <div className="ai-message"><span><Sparkles size={15} /></span><p>这一页的层级很清晰。我可以帮你精简文字、突出数据，或把它换成新的表达方式。</p></div>
        <div className="quick-actions">{["精简这一页", "让数据更突出", "补一张总结页"].map(action => <button key={action} onClick={() => applyAI(action)}>{action}<ArrowRight size={14} /></button>)}</div>
        <div className="ai-spacer" />
        <div className="ai-composer"><textarea value={aiInput} onChange={e => setAiInput(e.target.value)} placeholder="告诉 AI 想怎么改…" rows={3} /><button onClick={() => applyAI()} aria-label="发送修改"><ArrowRight size={18} /></button></div>
        <p className="ai-safety"><ShieldCheck size={13} />每次修改都会保留你的原稿</p>
      </aside> : null}
    </main>
  );
}

function ImportDialog({ onClose, onImported }: { onClose: () => void; onImported: (template: Template | null, warnings: string[]) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const handleFile = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const result = await importPptxTemplate(file);
      onImported(normaliseImportedTemplate(result.template, 0), result.warnings);
    } catch (error) {
      onImported(null, [error instanceof Error ? error.message : "模板读取失败"]);
    } finally { setBusy(false); }
  };
  return <div className="modal-backdrop" role="presentation" onMouseDown={e => e.target === e.currentTarget && onClose()}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="import-title"><button className="modal-close" onClick={onClose}><X size={19} /></button><div className="modal-icon"><Upload size={24} /></div><h2 id="import-title">从现有 PPT 提取模板</h2><p>系统会在本地读取版式、字体、配色和占位规则；正文与备注不会进入公开模板。</p><button className="dropzone" onClick={() => inputRef.current?.click()} disabled={busy}>{busy ? <LoaderCircle className="spin" size={26} /> : <FilePlus2 size={26} />}<b>{busy ? "正在安全分析…" : "选择 .pptx 文件"}</b><span>建议小于 15MB；暂不支持 PPTM、宏、OLE 和复杂动画</span></button><input ref={inputRef} hidden type="file" accept=".pptx" onChange={e => handleFile(e.target.files?.[0])} /><div className="modal-assurance"><ShieldCheck size={17} /><span>文件默认不上传，解析发生在你的浏览器中。</span></div></div></div>;
}

function GithubDialog({ onClose, onImported, onNotify }: { onClose: () => void; onImported: (templates: Template[]) => void; onNotify: (toast: Toast) => void }) {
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
      const payload = await response.json() as { templates?: Template[]; repository?: string; error?: string };
      if (!response.ok || !payload.templates?.length) throw new Error(payload.error || "仓库中没有可用模板。");
      onImported(payload.templates);
      onNotify({ title: "GitHub 模板已导入", message: `已从公开仓库安全读取 ${payload.templates.length} 套模板。`, tone: "success" });
      onClose();
    } catch (error) {
      onNotify({ title: "无法导入这个仓库", message: error instanceof Error ? error.message : "请检查仓库地址和模板协议。", tone: "error" });
    } finally { setBusy(false); }
  };
  return <div className="modal-backdrop" role="presentation" onMouseDown={e => e.target === e.currentTarget && onClose()}><div className="modal" role="dialog" aria-modal="true"><button className="modal-close" onClick={onClose}><X size={19} /></button><div className="modal-icon dark"><Github size={24} /></div><h2>连接 GitHub 模板仓库</h2><p>输入公开仓库地址即可读取并校验模板索引。发布模板时下载 PR-ready 包，不会直接改动主分支。</p><label className="modal-field">仓库地址<input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://github.com/owner/ppt-templates" /></label><div className="repo-example"><FileText size={17} /><span>期望包含 <code>catalog/index.json</code> 与 <code>templates/</code></span></div><Button variant="dark" disabled={!url.trim() || busy} loading={busy} onClick={connect}><Github size={17} />连接公开仓库</Button></div></div>;
}

function ToastView({ toast, onClose }: { toast: Toast; onClose: () => void }) {
  return <div className={`toast toast-${toast.tone || "success"}`} role="status"><span>{toast.tone === "warning" ? <CircleHelp size={18} /> : toast.tone === "error" ? <X size={18} /> : <Check size={18} />}</span><div><b>{toast.title}</b><p>{toast.message}</p></div><button onClick={onClose}><X size={16} /></button></div>;
}

export function ChenguangApp() {
  const [view, setView] = useState<View>("home");
  const [topic, setTopic] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState(BUILT_IN_TEMPLATES[0]?.id || "");
  const [customTemplates, setCustomTemplates] = useState<Template[]>(() => {
    if (typeof window === "undefined") return [];
    try { return JSON.parse(localStorage.getItem("chenguang-templates") || "[]") as Template[]; } catch { return []; }
  });
  const [deck, setDeck] = useState<DeckSpec | null>(null);
  const [projects, setProjects] = useState<DeckSpec[]>(() => {
    if (typeof window === "undefined") return [];
    try { return JSON.parse(localStorage.getItem("chenguang-projects") || "[]") as DeckSpec[]; } catch { return []; }
  });
  const [provider, setProvider] = useState<ProviderSettings>(() => {
    if (typeof window === "undefined") return initialProvider;
    try { return { ...initialProvider, ...JSON.parse(localStorage.getItem("chenguang-provider") || "{}"), apiKey: "" }; } catch { return initialProvider; }
  });
  const [generating, setGenerating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [githubOpen, setGithubOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const templates = useMemo(() => [...customTemplates, ...BUILT_IN_TEMPLATES], [customTemplates]);
  const selectedTemplate = templates.find(item => item.id === selectedTemplateId) || templates[0];

  useEffect(() => {
    if (!deck) return;
    const next = [deck, ...projects.filter(item => item.title !== deck.title)].slice(0, 12);
    localStorage.setItem("chenguang-projects", JSON.stringify(next));
    const timer = window.setTimeout(() => setProjects(next), 0);
    return () => window.clearTimeout(timer);
  }, [deck]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const generate = async () => {
    if (!topic.trim()) {
      setToast({ title: "先说说你想讲什么", message: "一句话就够，例如“为董事会做一份 Q3 复盘”。", tone: "warning" });
      return;
    }
    setGenerating(true);
    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(provider.apiKey ? { "x-ai-api-key": provider.apiKey } : {}),
        },
        body: JSON.stringify({
          topic,
          audience: "通用专业受众",
          pageCount: 8,
          language: "zh",
          provider: provider.provider,
          ...(provider.baseUrl || provider.model ? {
            providerConfig: {
              ...(provider.baseUrl ? { baseUrl: provider.baseUrl } : {}),
              ...(provider.model ? { model: provider.model } : {}),
            },
          } : {}),
        }),
      });
      const payload = await response.json() as DeckSpec | { deck?: DeckSpec; error?: string };
      if (!response.ok) throw new Error("error" in payload && payload.error ? payload.error : "生成服务暂时不可用");
      const rawDeck = "deck" in payload && payload.deck ? payload.deck : payload as DeckSpec;
      const nextDeck: DeckSpec = rawDeck;
      setDeck(nextDeck);
      setView("editor");
      setToast({ title: "演示稿准备好了", message: `已生成 ${nextDeck.slides.length} 页，可继续编辑或直接导出。`, tone: "success" });
    } catch (error) {
      setToast({ title: "这次生成没有完成", message: error instanceof Error ? error.message : "你的内容已保留，请稍后重试。", tone: "error" });
    } finally { setGenerating(false); }
  };

  const exportDeck = async () => {
    if (!deck || !selectedTemplate) return;
    setExporting(true);
    try {
      await generatePptx(deck, selectedTemplate, { fileName: `${deck.title.replace(/[\\/:*?"<>|]/g, "-")}.pptx` });
      setToast({ title: "PPTX 已导出", message: "所有文字与基础图形均可在 PowerPoint 中继续编辑。", tone: "success" });
    } catch (error) {
      setToast({ title: "导出失败", message: error instanceof Error ? error.message : "请稍后重试。", tone: "error" });
    } finally { setExporting(false); }
  };

  const downloadTemplate = (template: Template) => {
    const manifest = createPublicTemplateManifest(template);
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${template.id}-template.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    setToast({ title: "模板已下载", message: "JSON 模板包可直接保存、分享或提交到 GitHub 模板仓库。", tone: "success" });
  };

  const changeView = (next: View) => setView(next);
  const handleImported = (template: Template | null, warnings: string[]) => {
    if (!template) {
      setToast({ title: "模板读取失败", message: warnings.join("；") || "请选择有效的 PPTX 文件。", tone: "error" });
      return;
    }
    const next = [template, ...customTemplates.filter(item => item.id !== template.id)];
    setCustomTemplates(next);
    setSelectedTemplateId(template.id);
    localStorage.setItem("chenguang-templates", JSON.stringify(next));
    setImportOpen(false);
    setToast({ title: "模板提取完成", message: warnings.length ? `已创建个人模板；${warnings[0]}` : "已提取主题色、字体和页面比例。", tone: warnings.length ? "warning" : "success" });
  };

  const handleGithubImported = (incoming: Template[]) => {
    const incomingIds = new Set(incoming.map(item => item.id));
    const next = [...incoming, ...customTemplates.filter(item => !incomingIds.has(item.id))];
    setCustomTemplates(next);
    setSelectedTemplateId(incoming[0]?.id || selectedTemplateId);
    localStorage.setItem("chenguang-templates", JSON.stringify(next));
  };

  if (view === "editor" && deck && selectedTemplate) {
    return <><Editor deck={deck} setDeck={setDeck} template={selectedTemplate} onBack={() => setView("home")} onExport={exportDeck} exporting={exporting} onNotify={setToast} />{toast ? <ToastView toast={toast} onClose={() => setToast(null)} /> : null}</>;
  }

  return (
    <div className="app-shell">
      <Header view={view} onView={changeView} onSettings={() => setView("settings")} />
      {view === "home" ? <HomeView topic={topic} setTopic={setTopic} onGenerate={generate} onTemplates={() => setView("templates")} onImport={() => setImportOpen(true)} generating={generating} importedName={customTemplates[0]?.name} /> : null}
      {view === "templates" ? <TemplateMarket templates={templates} selectedId={selectedTemplateId} onSelect={setSelectedTemplateId} onDownload={downloadTemplate} onUse={id => { setSelectedTemplateId(id); setView("home"); setToast({ title: "模板已选择", message: "输入主题后即可用这套模板生成。", tone: "success" }); }} onImportClick={() => setImportOpen(true)} onGithub={() => setGithubOpen(true)} /> : null}
      {view === "library" ? <Library projects={projects} onOpen={item => { setDeck(item); setView("editor"); }} onCreate={() => setView("home")} /> : null}
      {view === "settings" ? <SettingsView settings={provider} onChange={setProvider} onSave={() => { localStorage.setItem("chenguang-provider", JSON.stringify({ ...provider, apiKey: "" })); setToast({ title: provider.provider === "local" ? "本地模式已启用" : "配置已保存", message: provider.provider === "local" ? "现在无需密钥即可开始。" : "密钥只保留在本次页面会话中。", tone: "success" }); }} /> : null}
      <footer className="site-footer"><Logo /><span>AI 驱动的开放式演示创作工作台</span><div><a href="https://github.com" target="_blank" rel="noreferrer"><Github size={15} />GitHub 模板协议</a><button onClick={() => setView("settings")}>AI 设置</button></div></footer>
      {importOpen ? <ImportDialog onClose={() => setImportOpen(false)} onImported={handleImported} /> : null}
      {githubOpen ? <GithubDialog onClose={() => setGithubOpen(false)} onImported={handleGithubImported} onNotify={setToast} /> : null}
      {toast ? <ToastView toast={toast} onClose={() => setToast(null)} /> : null}
    </div>
  );
}
