import {
  DeckSpecSchema,
  type DeckSlide,
  type DeckSpec,
  type GenerateRequest,
} from "./ai-schema";

type OutlineInput = Pick<
  GenerateRequest,
  | "topic"
  | "audience"
  | "scenario"
  | "objective"
  | "desiredOutcome"
  | "durationMinutes"
  | "tone"
  | "density"
  | "includeSpeakerNotes"
  | "profileId"
  | "storyArc"
  | "pageCount"
  | "language"
  | "theme"
  | "sourceContext"
  | "sourceNames"
>;

const zhContent = [
  {
    title: "为什么现在值得关注",
    points: ["明确变化背景与真实需求", "识别最关键的机会窗口", "建立全篇共同判断基线"],
    visual: "趋势时间轴，突出当前转折点",
  },
  {
    title: "目标与成功标准",
    points: ["把主题转化为清晰、可衡量的目标", "兼顾用户价值、执行效率与长期影响", "以少而关键的指标校准进展"],
    visual: "三层目标金字塔或同心圆",
  },
  {
    title: "现状洞察",
    points: ["梳理受众最常见的痛点与阻力", "区分表面症状和根本原因", "找到可以优先撬动的关键环节"],
    visual: "现状诊断矩阵，标注痛点强弱",
  },
  {
    title: "核心策略",
    points: ["聚焦一个清晰主张，避免资源分散", "用标准化流程降低理解与执行成本", "持续通过反馈迭代内容和体验"],
    visual: "三支柱策略图，中心突出主题",
  },
  {
    title: "方案全景",
    points: ["从输入、设计到交付形成完整闭环", "关键节点设置质量检查与责任人", "让成果可复用、可扩展、可追踪"],
    visual: "端到端流程图，展示闭环关系",
  },
  {
    title: "重点行动",
    points: ["先完成最小可用版本并快速验证", "围绕高价值场景集中投入", "将有效做法沉淀为模板和规范"],
    visual: "优先级路线图，标记三个行动波次",
  },
  {
    title: "衡量与反馈",
    points: ["结果指标衡量最终价值", "过程指标及时暴露风险", "定期复盘并根据证据调整路径"],
    visual: "指标仪表盘，结果与过程指标并列",
  },
  {
    title: "风险与应对",
    points: ["用小步试点控制不确定性", "提前明确资源、边界与依赖", "设置回退方案和升级机制"],
    visual: "风险矩阵，按概率与影响分区",
  },
  {
    title: "实施路线图",
    points: ["近期：对齐目标并完成验证", "中期：规模化复制有效方案", "长期：形成持续优化的能力体系"],
    visual: "三阶段横向路线图",
  },
  {
    title: "预期价值",
    points: ["让决策更聚焦、沟通更高效", "缩短从想法到成果的周期", "积累可持续复用的组织资产"],
    visual: "价值阶梯，从效率延伸至长期能力",
  },
];

const enContent = [
  {
    title: "Why this matters now",
    points: ["Frame the shift and the underlying need", "Identify the most valuable window of opportunity", "Create a shared baseline for the discussion"],
    visual: "A clean trend timeline highlighting the inflection point",
  },
  {
    title: "Goals and success criteria",
    points: ["Translate the topic into measurable outcomes", "Balance user value, execution speed, and lasting impact", "Use a small set of decisive indicators"],
    visual: "A three-level goal pyramid or concentric rings",
  },
  {
    title: "Current-state insights",
    points: ["Map the audience's most common friction points", "Separate visible symptoms from root causes", "Find the leverage point worth addressing first"],
    visual: "A diagnostic matrix with pain-point intensity",
  },
  {
    title: "Core strategy",
    points: ["Anchor the work around one clear proposition", "Standardize the path to reduce cognitive load", "Improve continuously through measurable feedback"],
    visual: "A three-pillar strategy diagram",
  },
  {
    title: "Solution blueprint",
    points: ["Connect inputs, design, delivery, and learning", "Add ownership and quality gates at key moments", "Make every output reusable, scalable, and traceable"],
    visual: "An end-to-end loop with clear handoffs",
  },
  {
    title: "Priority actions",
    points: ["Ship a useful first version and validate quickly", "Concentrate investment on high-value scenarios", "Turn proven practices into reusable standards"],
    visual: "A prioritized roadmap with three action waves",
  },
  {
    title: "Measurement and feedback",
    points: ["Use outcome metrics to prove value", "Use leading indicators to surface risk early", "Review evidence regularly and adjust the path"],
    visual: "A dashboard separating outcome and leading metrics",
  },
  {
    title: "Risks and responses",
    points: ["Use small pilots to contain uncertainty", "Clarify resources, boundaries, and dependencies", "Prepare fallback paths and escalation triggers"],
    visual: "A probability-impact risk matrix",
  },
  {
    title: "Implementation roadmap",
    points: ["Near term: align and validate", "Mid term: scale what works", "Long term: build a continuous improvement system"],
    visual: "A three-phase horizontal roadmap",
  },
  {
    title: "Expected value",
    points: ["Sharper decisions and clearer communication", "A shorter path from idea to outcome", "A reusable foundation for durable advantage"],
    visual: "A value staircase from efficiency to capability",
  },
];

function clip(text: string, maxLength: number): string {
  const value = text.trim();
  return value.length <= maxLength
    ? value
    : `${value.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

function uniquePoints(values: Array<string | undefined>, limit: number): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (!value) continue;
    const point = clip(value, 320);
    const key = point.toLocaleLowerCase();
    if (!point || seen.has(key)) continue;
    seen.add(key);
    result.push(point);
    if (result.length >= limit) break;
  }
  return result;
}

function sourceEvidencePoints(input: OutlineInput): string[] {
  if (!input.sourceContext) return [];
  const names = new Set(input.sourceNames ?? []);
  // Image metadata guides visual planning, but must never be promoted into a
  // slide as documentary evidence. Remote prompts still receive that bounded
  // manifest; the deterministic fallback keeps it out of body copy.
  const evidenceContext = input.sourceContext.split(
    /\n*\[用户图片素材文本清单[^\]]*\]\n?/u,
  )[0];
  const raw = evidenceContext
    .split(/\n+/u)
    .map((line) => line.replace(/^\[[^\]]+\]\s*/u, "").trim())
    .filter(
      (line) =>
        line.length >= 6 &&
        !line.startsWith("[") &&
        !names.has(line) &&
        !/^(附件|类型|用户说明|指定用途|优先级|素材ID)[=:：]/u.test(line),
    )
    .map((line) => clip(line.replace(/\t+/gu, " · "), 220));
  const informative = raw.filter((line) =>
    /[\d%％¥￥$€]|结论|目标|增长|下降|问题|风险|计划|建议|预算|成本|收入|客户|用户|市场|result|goal|risk|plan|budget|cost|revenue|customer|market/iu.test(
      line,
    ),
  );
  return [...new Set([...informative, ...raw])].slice(0, 12);
}

function contentPointLimit(input: OutlineInput): number {
  const densityLimit =
    input.density === "airy" ? 2 : input.density === "dense" ? 4 : 3;
  const profileAdjustment =
    input.profileId === "speed"
      ? -1
      : input.profileId === "professional"
        ? 1
        : input.profileId === "high-fidelity"
          ? 2
          : 0;
  return Math.max(2, Math.min(6, densityLimit + profileAdjustment));
}

function effectiveProfile(
  input: OutlineInput,
): NonNullable<GenerateRequest["profileId"]> {
  return input.profileId ?? "balanced";
}

function speakerNotesForProfile(
  input: OutlineInput,
  parts: Array<string | undefined>,
): string | undefined {
  if (input.includeSpeakerNotes === false) return undefined;
  const depth = {
    speed: 1,
    balanced: 2,
    professional: 4,
    "high-fidelity": 6,
  }[effectiveProfile(input)];
  return clip(parts.filter((part): part is string => Boolean(part)).slice(0, depth).join(" "), 2_000);
}

function visualHintForProfile(
  input: OutlineInput,
  base: string,
  isEnglish: boolean,
): string {
  const profile = effectiveProfile(input);
  const direction = isEnglish
    ? {
        speed: "Keep the composition simple and fully editable",
        balanced: "Use one focal takeaway and native editable objects",
        professional:
          "Define the focal hierarchy and reserve editable source and alt-text fields",
        "high-fidelity":
          "Specify hierarchy, alignment, labels, source status, alt text, and native editable object roles",
      }[profile]
    : {
        speed: "采用简洁且完全可编辑的构图",
        balanced: "突出一个焦点结论并使用原生可编辑对象",
        professional: "明确焦点层级，并预留可编辑的来源与替代文本字段",
        "high-fidelity":
          "完整规定层级、对齐、标签、来源状态、替代文本与原生可编辑对象角色",
      }[profile];
  return clip(`${base}; ${direction}`, 320);
}

function buildMiddleSlide(
  index: number,
  middleCount: number,
  input: OutlineInput,
  isEnglish: boolean,
): DeckSlide {
  const library = isEnglish ? enContent : zhContent;
  const item = library[index % library.length];
  const storyStep = input.storyArc?.[index];
  const number = index + 2;
  const type = index === 0 ? "section" : index % 4 === 2 ? "data" : "content";
  const context = isEnglish
    ? `Apply this lens directly to ${input.topic} for ${input.audience}.`
    : `将这一视角直接应用于“${input.topic}”，并围绕${input.audience}展开。`;
  const briefPoint =
    index === 0
      ? input.objective
      : index === middleCount - 1
        ? input.desiredOutcome
        : undefined;
  const sourcePoint = sourceEvidencePoints(input)[index];
  const points = uniquePoints(
    [storyStep?.purpose, sourcePoint, briefPoint, ...item.points, context],
    contentPointLimit(input),
  );
  const noteParts = isEnglish
    ? [
        `Keep this page anchored to the central topic: ${input.topic}.`,
        `Make the relevance clear to ${input.audience}.`,
        input.scenario ? `Presentation scenario: ${input.scenario}.` : undefined,
        input.tone ? `Delivery tone: ${input.tone}.` : undefined,
        "Separate supplied evidence from points that still require verification.",
        "Rehearse the transition, source status, and accessibility cue before delivery.",
      ]
    : [
        `讲解时紧扣“${input.topic}”的主线。`,
        `明确说明本页对${input.audience}的意义。`,
        input.scenario ? `演示场景：${input.scenario}。` : undefined,
        input.tone ? `表达语气：${input.tone}。` : undefined,
        "区分用户已提供的证据与仍待核验的内容。",
        "交付前演练页面转场、来源状态与可访问性提示。",
      ];

  const evidenceBoundary =
    type === "data"
      ? isEnglish
        ? "show only user-supplied or subsequently verified evidence, with no prefilled values"
        : "仅展示用户提供或后续核验的证据，不预填数值"
      : undefined;

  return {
    id: `slide-${String(number).padStart(2, "0")}`,
    type,
    title: clip(storyStep?.label ?? item.title, 160),
    subtitle: index === 0 ? (isEnglish ? "From context to action" : "从背景判断走向具体行动") : undefined,
    content: points,
    notes: speakerNotesForProfile(input, noteParts),
    visualHint: visualHintForProfile(
      input,
      evidenceBoundary ? `${item.visual}; ${evidenceBoundary}` : item.visual,
      isEnglish,
    ),
  };
}

export function createLocalDeckSpec(input: OutlineInput): DeckSpec {
  const language = input.language.startsWith("en") ? "en" : "zh";
  const isEnglish = language === "en";
  const pageCount = Math.max(3, Math.min(40, input.pageCount));
  const middleCount = pageCount - 2;

  const slides: DeckSlide[] = [
    {
      id: "slide-01",
      type: "cover",
      title: input.topic,
      subtitle: clip(
        input.objective ??
          (isEnglish
            ? `A practical briefing for ${input.audience}`
            : `面向${input.audience}的清晰洞察与行动方案`),
        240,
      ),
      content: [],
      notes: speakerNotesForProfile(input, [
        input.desiredOutcome
          ? isEnglish
            ? `Open with the intended outcome: ${input.desiredOutcome}.`
            : `开场先说明期望结果：${input.desiredOutcome}。`
          : isEnglish
            ? "Open with the desired outcome."
            : "开场先说明希望达成的结果。",
        isEnglish
          ? "Explain in one sentence why the topic matters now."
          : "再用一句话解释为什么此刻值得讨论。",
        isEnglish
          ? "Preview the decision or action the audience will reach."
          : "预告希望受众最终确认的决策或行动。",
        isEnglish
          ? "Identify which context came from the supplied brief and which points remain assumptions."
          : "说明哪些背景来自用户需求，哪些内容仍是假设。",
        isEnglish
          ? "Set up a clean verbal transition into the first section."
          : "设计一句自然衔接首个章节的转场。",
        isEnglish
          ? "Confirm the opening visual has a meaningful alt-text plan."
          : "确认开场视觉具有明确的替代文本规划。",
      ]),
      visualHint: visualHintForProfile(
        input,
        isEnglish
          ? "Editorial hero composition with one symbolic focal image and generous whitespace"
          : "编辑感主视觉，使用一个象征性焦点画面与充足留白",
        isEnglish,
      ),
    },
  ];

  for (let index = 0; index < middleCount; index += 1) {
    slides.push(buildMiddleSlide(index, middleCount, input, isEnglish));
  }

  slides.push({
    id: `slide-${String(pageCount).padStart(2, "0")}`,
    type: "closing",
    title: isEnglish ? "Turn the idea into the next move" : "让共识变成下一步行动",
    subtitle: input.topic,
    content: uniquePoints(
      isEnglish
        ? [
            input.desiredOutcome,
            "Agree on the first decision",
            "Assign one accountable owner",
            "Set a near-term review point",
          ]
        : [
            input.desiredOutcome,
            "确认第一个关键决策",
            "明确唯一责任人",
            "设定近期复盘节点",
          ],
      contentPointLimit(input),
    ),
    notes: speakerNotesForProfile(input, [
      isEnglish
        ? "Close by asking for one concrete commitment, not a general expression of support."
        : "结尾推动一个具体承诺，而不是停留在原则性认可。",
      isEnglish
        ? "Confirm the accountable owner and the next review point."
        : "确认责任人与下一次复盘节点。",
      input.desiredOutcome
        ? isEnglish
          ? `Tie the final ask back to the intended outcome: ${input.desiredOutcome}.`
          : `将最终行动与期望结果“${input.desiredOutcome}”重新连接。`
        : undefined,
      isEnglish
        ? "Call out any evidence or dependency that still needs verification."
        : "指出仍需核验的证据或依赖。",
      isEnglish
        ? "Rehearse the final handoff and leave the decision visible on screen."
        : "演练最终交接，并让待确认决策持续显示在屏幕上。",
      isEnglish
        ? "Confirm contact information and accessibility labels before export."
        : "导出前确认联系信息与可访问性标签。",
    ]),
    visualHint: visualHintForProfile(
      input,
      isEnglish
        ? "Minimal closing page with a bold call to action"
        : "极简收束页，以醒目的行动号召作为视觉中心",
      isEnglish,
    ),
  });

  return DeckSpecSchema.parse({
    title: input.topic,
    subtitle: clip(
      input.desiredOutcome ??
        input.objective ??
        (isEnglish ? "Insight, strategy, and action" : "洞察、策略与行动"),
      240,
    ),
    audience: input.audience,
    language,
    theme: input.theme ?? (isEnglish ? "Editorial clarity" : "现代编辑感"),
    slides,
  });
}
