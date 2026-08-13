export const GENERATION_PROGRESS_STAGES = [
  {
    id: "preparing",
    percent: 4,
    label: "整理创作简报",
    detail: "正在核对主题、模板、资料与生成参数。",
  },
  {
    id: "requesting",
    percent: 10,
    label: "等待 AI 生成内容",
    detail: "请求已发出，正在等待模型返回完整演示结构。",
  },
  {
    id: "parsing",
    percent: 64,
    label: "解析 AI 返回结果",
    detail: "已收到服务响应，正在验证页面数量与内容结构。",
  },
  {
    id: "layout",
    percent: 74,
    label: "应用模板与排版",
    detail: "正在把内容转换为可编辑页面、区块与元素。",
  },
  {
    id: "assets",
    percent: 84,
    label: "处理图片与视觉",
    detail: "正在按语义放置图片并检查安全边界。",
  },
  {
    id: "qa",
    percent: 94,
    label: "执行生成质量检查",
    detail: "正在检查版面、可编辑性、可访问性与演示完整度。",
  },
  {
    id: "complete",
    percent: 100,
    label: "演示文稿已完成",
    detail: "全部页面已经生成，即将进入对象级编辑器。",
  },
] as const;

export type GenerationProgressStage =
  (typeof GENERATION_PROGRESS_STAGES)[number]["id"];
export type GenerationProgressStatus =
  | "idle"
  | "running"
  | "succeeded"
  | "failed";

export interface GenerationProgressState {
  status: GenerationProgressStatus;
  stage: GenerationProgressStage;
  percent: number;
  startedAt: number;
  updatedAt: number;
  responseReceived: boolean;
  detail?: string;
  error?: string;
}

export const IDLE_GENERATION_PROGRESS: GenerationProgressState = {
  status: "idle",
  stage: "preparing",
  percent: 0,
  startedAt: 0,
  updatedAt: 0,
  responseReceived: false,
};

const stageIndex = (stage: GenerationProgressStage) =>
  GENERATION_PROGRESS_STAGES.findIndex((item) => item.id === stage);

export function generationStageDefinition(stage: GenerationProgressStage) {
  return (
    GENERATION_PROGRESS_STAGES.find((item) => item.id === stage) ??
    GENERATION_PROGRESS_STAGES[0]
  );
}

export function startGenerationProgress(
  now = Date.now(),
): GenerationProgressState {
  const stage = generationStageDefinition("preparing");
  return {
    status: "running",
    stage: stage.id,
    percent: stage.percent,
    startedAt: now,
    updatedAt: now,
    responseReceived: false,
  };
}

export function advanceGenerationProgress(
  current: GenerationProgressState,
  stageId: GenerationProgressStage,
  now = Date.now(),
  detail?: string,
): GenerationProgressState {
  if (current.status === "failed" || current.status === "succeeded") {
    return current;
  }
  const requested = generationStageDefinition(stageId);
  const currentIndex = stageIndex(current.stage);
  const requestedIndex = stageIndex(stageId);
  if (requestedIndex < currentIndex) return current;
  return {
    ...current,
    status: stageId === "complete" ? "succeeded" : "running",
    stage: stageId,
    percent: Math.max(current.percent, requested.percent),
    updatedAt: now,
    responseReceived: current.responseReceived || requestedIndex >= stageIndex("parsing"),
    detail,
    error: undefined,
  };
}

export function failGenerationProgress(
  current: GenerationProgressState,
  error: string,
  now = Date.now(),
): GenerationProgressState {
  const base = current.status === "idle" ? startGenerationProgress(now) : current;
  const visiblePercent = displayedGenerationPercent(base, now);
  return {
    ...base,
    status: "failed",
    percent: Math.min(98, Math.max(4, base.percent, visiblePercent)),
    updatedAt: now,
    detail: undefined,
    error,
  };
}

/**
 * Smoothly advances only the indeterminate network wait. It deliberately caps
 * at 58%, below the first response-backed stage, so the UI never implies that
 * the server has returned before `fetch` actually resolves.
 */
export function displayedGenerationPercent(
  state: GenerationProgressState,
  now = Date.now(),
): number {
  if (state.status !== "running" || state.stage !== "requesting") {
    return state.percent;
  }
  const elapsed = Math.max(0, now - state.updatedAt);
  const ranges = [
    { until: 2_000, from: 10, to: 18 },
    { until: 8_000, from: 18, to: 30 },
    { until: 20_000, from: 30, to: 42 },
    { until: 45_000, from: 42, to: 51 },
    { until: 120_000, from: 51, to: 58 },
  ];
  let previous = 0;
  for (const range of ranges) {
    if (elapsed <= range.until) {
      const ratio = (elapsed - previous) / (range.until - previous);
      return Math.round(range.from + (range.to - range.from) * ratio);
    }
    previous = range.until;
  }
  return 58;
}

export function formatGenerationElapsed(
  startedAt: number,
  now = Date.now(),
): string {
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1_000));
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} 分 ${String(seconds % 60).padStart(2, "0")} 秒`;
}
