import { z } from "zod";

import type { Template } from "@/lib/types";

export const runtime = "edge";

const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
const MAX_MANIFESTS = 36;
const SAFE_SEGMENT = /^[A-Za-z0-9_.-]+$/;
const SAFE_TEMPLATE_ID = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const SAFE_MANIFEST_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))(?!.*\\)[A-Za-z0-9_./-]+\.json$/;
const HEX = /^#?[0-9A-Fa-f]{6}$/;

const colorsSchema = z.object({
  background: z.string().regex(HEX),
  text: z.string().regex(HEX),
  primary: z.string().regex(HEX),
  accent: z.string().regex(HEX),
}).strict();

const paletteSchema = z.object({
  primary: z.string().regex(HEX),
  secondary: z.string().regex(HEX),
  accent: z.string().regex(HEX),
  background: z.string().regex(HEX),
  surface: z.string().regex(HEX),
  text: z.string().regex(HEX),
  muted: z.string().regex(HEX),
  positive: z.string().regex(HEX).optional(),
  negative: z.string().regex(HEX).optional(),
}).strict();

const catalogSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  templates: z.array(z.object({
    id: z.string().regex(SAFE_TEMPLATE_ID),
    manifest: z.string().regex(SAFE_MANIFEST_PATH),
    latestVersion: z.string().min(1),
  }).passthrough()).min(1).max(MAX_MANIFESTS),
}).passthrough();

const manifestSchema = z.object({
  schemaVersion: z.literal("1.0.0"),
  id: z.string().regex(SAFE_TEMPLATE_ID),
  version: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  description: z.string().min(1).max(500),
  category: z.string().min(1).max(40),
  style: z.enum(["aurora", "midnight", "editorial", "blueprint", "custom"]),
  colors: colorsSchema,
  palette: paletteSchema,
  typography: z.object({
    headingFont: z.string().min(1).max(100),
    bodyFont: z.string().min(1).max(100),
    monoFont: z.string().min(1).max(100).optional(),
  }).strict(),
  pageSize: z.object({
    width: z.number().min(1).max(100),
    height: z.number().min(1).max(100),
    unit: z.literal("inches"),
  }).strict().optional(),
  author: z.string().min(1).max(100),
  tags: z.array(z.string().min(1).max(24)).min(1).max(10),
  preview: z.object({
    background: z.string().regex(HEX),
    foreground: z.string().regex(HEX),
    accent: z.string().regex(HEX),
  }).strict().optional(),
  license: z.string().min(1).max(32),
}).passthrough();

class GithubTemplateError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

function parseRepository(input: unknown): { owner: string; repo: string; canonical: string } {
  if (typeof input !== "string" || input.length > 300) {
    throw new GithubTemplateError("请输入有效的 GitHub 公开仓库地址。");
  }
  let url: URL;
  try { url = new URL(input); } catch { throw new GithubTemplateError("仓库地址格式不正确。"); }
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com") {
    throw new GithubTemplateError("仅支持 https://github.com 上的公开仓库。");
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const owner = parts[0];
  const repo = parts[1]?.replace(/\.git$/i, "");
  if (!owner || !repo || !SAFE_SEGMENT.test(owner) || !SAFE_SEGMENT.test(repo)) {
    throw new GithubTemplateError("仓库地址需包含 owner/repository。");
  }
  return { owner, repo, canonical: `https://github.com/${owner}/${repo}` };
}

function apiContentsUrl(owner: string, repo: string, path: string): string {
  const encodedPath = path.split("/").map(segment => encodeURIComponent(segment)).join("/");
  return `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`;
}

async function fetchGithubJson(owner: string, repo: string, path: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(apiContentsUrl(owner, repo, path), {
      headers: {
        accept: "application/vnd.github.raw+json",
        "user-agent": "Chenguang-AI-Template-Importer",
      },
      redirect: "manual",
      signal: controller.signal,
    });
    if (response.status >= 300 && response.status < 400)
      throw new GithubTemplateError("GitHub API 返回了不允许的重定向。", 502);
    if (!response.ok) {
      if (response.status === 404) throw new GithubTemplateError(`仓库中没有找到 ${path}。`, 404);
      throw new GithubTemplateError(`GitHub 返回 ${response.status}，请稍后重试。`, 502);
    }
    const length = Number(response.headers.get("content-length") || "0");
    if (length > MAX_CATALOG_BYTES) throw new GithubTemplateError("模板目录文件过大。", 413);
    const text = await response.text();
    if (text.length > MAX_CATALOG_BYTES) throw new GithubTemplateError("模板目录文件过大。", 413);
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === "object" && "content" in parsed && typeof parsed.content === "string") {
      return JSON.parse(atob(parsed.content.replace(/\s/g, "")));
    }
    return parsed;
  } catch (error) {
    if (error instanceof GithubTemplateError) throw error;
    if (error instanceof SyntaxError) throw new GithubTemplateError(`${path} 不是有效 JSON。`);
    throw new GithubTemplateError("无法读取 GitHub 仓库，请检查网络或仓库是否公开。", 502);
  } finally {
    clearTimeout(timer);
  }
}

function toTemplate(value: z.infer<typeof manifestSchema>, repository: string): Template {
  return {
    id: value.id,
    name: value.name,
    description: value.description,
    category: value.category,
    style: value.style,
    colors: value.colors,
    palette: value.palette,
    typography: value.typography,
    ...(value.pageSize ? { pageSize: value.pageSize } : {}),
    source: { kind: "github", repository },
    author: value.author,
    tags: value.tags,
    ...(value.preview ? { preview: value.preview } : {}),
  };
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await request.json() as { url?: unknown };
    const repository = parseRepository(body.url);
    const catalog = catalogSchema.parse(await fetchGithubJson(repository.owner, repository.repo, "catalog/index.json"));
    const templates = await Promise.all(catalog.templates.map(async entry => {
      const manifest = manifestSchema.parse(await fetchGithubJson(repository.owner, repository.repo, entry.manifest));
      if (manifest.id !== entry.id || manifest.version !== entry.latestVersion) {
        throw new GithubTemplateError(`模板 ${entry.id} 的索引与 manifest 版本不一致。`);
      }
      return toTemplate(manifest, repository.canonical);
    }));
    return Response.json({ repository: repository.canonical, templates }, {
      headers: { "cache-control": "public, max-age=60, s-maxage=300" },
    });
  } catch (error) {
    if (error instanceof GithubTemplateError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof z.ZodError) return Response.json({ error: "模板仓库不符合呈光 1.0 协议。" }, { status: 422 });
    return Response.json({ error: "读取模板仓库时发生未知错误。" }, { status: 500 });
  }
}
