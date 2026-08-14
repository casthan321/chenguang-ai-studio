# 呈光 AI Studio

一套本地优先、AI 原生、对象级可编辑的 PowerPoint 与 Workbook 创作工作台。它把“收集资料 → 设计故事线 → 生成视觉页面 → AI 逐处修改 → QA → 导出可编辑文件”放在同一个项目里，而不是只把一段文字塞进固定版式。

[![Windows desktop release](https://github.com/casthan321/chenguang-ai-studio/actions/workflows/windows-release.yml/badge.svg)](https://github.com/casthan321/chenguang-ai-studio/actions/workflows/windows-release.yml)
[![Template validation](https://github.com/casthan321/chenguang-ai-studio/actions/workflows/validate-templates.yml/badge.svg)](https://github.com/casthan321/chenguang-ai-studio/actions/workflows/validate-templates.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-6d5dfc.svg)](./LICENSE)

![呈光 AI Studio 工作台](./public/og.png)

## 快速下载 Windows 版

前往 [GitHub Releases](https://github.com/casthan321/chenguang-ai-studio/releases/latest) 下载：

- `Chenguang-AI-Studio-*-Setup-x64.exe`：带安装与卸载入口；
- `Chenguang-AI-Studio-*-Portable-x64.exe`：免安装便携版；
- `SHA256SUMS.txt`：对应版本的 SHA-256 校验值。

桌面版包含完整生产界面和本地 API，不是线上网页的快捷方式，也不要求用户另装 Node.js。首次公开版本尚未购买商业代码签名证书，Windows SmartScreen 可能显示“未知发布者”；请只从本仓库 Release 下载并核对 SHA-256。

如果 Release 尚未出现，可按后文命令从源码运行或构建。

## 三步开始创作

1. 在“新建演示”选择场景、受众、目标、页数和模板；也可以附上资料或上传已有 PPTX。
2. 选择本地模式，或在“设置 → AI 与模型”配置自己的 DeepSeek/OpenAI Key 并执行真实连接测试。
3. 一键生成后进入 Studio：直接拖拽和逐元素修改，或在右侧 AI 对话中说“把第 4 页改成数据对比、使用我上传的产品图并缩短结论”。确认差异后导出可编辑 `.pptx`。

没有 API Key 时，本地确定性生成、编辑、模板设计、PPTX 导入和 Workbook 仍然可用；程序不会拿本地结果冒充远程 AI。

## 已实现能力

### AI 生成与 AI 共编

- 以受众、演示目标、决策问题、证据、故事弧、时长和页数为完整生成简报。
- DeepSeek、OpenAI Responses、OpenAI-compatible、本地确定性模式和受限 Codex Bridge 可切换；返回结果记录真实服务商与模型来源。
- 分阶段进度会区分准备资料、请求模型、验证提案、构建页面与全稿 QA；超时、余额不足、认证失败、限流和截断响应不会被伪装成成功。
- AI 提案经过结构、内容覆盖、版式和商业演示门禁；缺少用户硬性目标时会修复或拒绝，而不是交付跑题文稿。
- Studio AI 对话支持全稿、指定页面、板块或元素级修改；先显示差异和风险，再由用户确认应用，可撤销/重做。

### 视觉生成与可编辑 PowerPoint

- 内置多种商业场景、视觉方向、版式配方和主题变体，覆盖封面、章节、内容、数据、对比、流程、时间线、图片与结尾页。
- 视觉编排会根据页面语义选择构图、密度、强调层级、图表和图片位置，而不是每页重复同一组文字卡片。
- 标题、正文、形状、图标、图片、指标、表格、图表、时间线和备注均是 Studio 对象，可独立移动、缩放、旋转、锁定、隐藏、复制、删除、对齐和调整样式。
- `.pptx` 导出保留可编辑文本、形状、表格、原生图表及其内嵌工作簿、对象层级和演讲备注；不会把整页拍扁成一张图片。
- 网页放映可预览页面切换和元素入场。当前导出的 PowerPoint 保持静态可编辑对象，不伪称已写入 PowerPoint 原生动画。

### 文件与图片作为 AI 上下文

创建演示和 Studio 对话支持最多 6 个附件、单文件最大 12 MiB：

- 文本：`.txt`、`.md`、`.markdown`；
- 表格：`.csv`、`.xlsx`；
- 文档：`.docx`、带可提取文本的 `.pdf`；
- 演示：`.pptx`；
- 图片：`.png`、`.jpg`、`.jpeg`、`.gif`。

文档和表格会在本地做有界提取，再把截断后的来源上下文交给所选模型。扫描 PDF 当前不带 OCR；加密、损坏、超限或不支持的文件会给出明确提示。

上传图片后可以填写“这是什么、希望放在哪里、优先级如何”。生成和二次调整会把图片分配到语义匹配的页面，并保持裁切与可读性。程序不会仅凭文件名虚构图片内容；缺少说明时会标记为待确认素材。

### 模板：内置、个人、AI 与公开 GitHub

- 固定模板可直接使用；模板设计器可调整语义色、字体、间距、母版区域、版式插槽、品牌规则和组件令牌。
- 可用一句风格描述生成个人模板，再逐项编辑和保存。
- 上传普通 PPTX 后，本地先提取页面比例、主题色、字体、版式边界、图标/装饰线索和可复用风格证据；用户可一键保存，也可让 AI 对这些有界证据做语义优化。
- 模板提取目标是复用“风格语言、部分视觉元素和版式规律”，不是像素级复制原稿；正文、备注和媒体不会为了 AI 风格分析而整份上传。
- 本仓库包含公开模板协议、catalog、示例、安全校验器和 Pull Request 工作流。任何人都可以匿名下载公开模板，也可以按 [CONTRIBUTING.md](./CONTRIBUTING.md) 投稿。

普通 PPTX 的“导入内容继续编辑”和“只提取为模板”是两个独立入口；无法安全映射的宏、ActiveX、OLE、危险外部关系和嵌入对象会被拒绝。

### Workbook / Excel

- 从简报或 `.txt/.md/.csv/.docx/.xlsx/.pptx/.pdf` 附件生成结构化工作簿。
- 支持多工作表、单元格类型、公式、列宽、冻结行列、撤销/重做、QA 与预览。
- 导出真实 `.xlsx`，并对公式注入、越界引用和高风险内容做检查。

当前 Workbook 生成器是本地、可重复的结构化管线；远程模型尚未接入 Workbook 生成，不会把它标记成“DeepSeek 已生成”。

### 桌面与网页

- Web 端支持响应式创建向导、模板工作台、Studio、AI 对话和 Workbook。
- Windows 桌面端把同一生产构建运行在随机的 `127.0.0.1` 端口；Electron 渲染器启用沙箱与上下文隔离，禁用 Node 集成，并限制权限、导航和 WebView。
- 项目、个人模板和素材保存在本设备；当前没有云端账户、跨设备同步或多人实时协作。

## 配置 DeepSeek 等模型

在应用中打开“设置 → AI 与模型”：

1. 选择 `DeepSeek`；
2. 服务地址填写 `https://api.deepseek.com`，应用会安全规范化 API 路径；
3. 先选择成本较低的 Flash 模型，或填写账户实际可用的模型 ID；
4. 输入自己的 API Key，点击“测试连接与实际生成”；
5. 测试会先读取模型列表，再执行一次最多 16 个输出 token 的有界生成探针，以避免“能连接但不能生成”的假阳性。

模型名称和可用性取决于服务商账户与当时的 API。界面列出的建议名称不是额度或可用性的保证；以连接测试返回的真实模型列表为准。

API Key 的边界：

- 源码、安装包、模板和示例中没有内置 Key；
- Key 只保留在当前运行会话，不写入 localStorage、IndexedDB、Git 或导出文件；
- 远程生成时，Key 由本地/同源 API 路由直接发送给所选服务商；
- 严格隐私模式会强制只用本地管线；
- 曾经在聊天、截图或日志中公开过的 Key 应立即在服务商后台轮换。

## 从源码运行

要求 Node.js `>=22.13.0` 与 pnpm `11.19.0`。

```powershell
git clone https://github.com/casthan321/chenguang-ai-studio.git
cd chenguang-ai-studio
pnpm install --frozen-lockfile
pnpm dev
```

打开 `http://localhost:3000`。

Windows 桌面端：

```powershell
# 构建生产站点并启动本地桌面应用
pnpm run desktop:dev

# 验证内嵌服务、API 路由和 Electron 安全边界
pnpm run desktop:smoke

# 生成 x64 安装包和便携版
pnpm run desktop:dist

# 验证 release/win-unpacked 中的真实 EXE
pnpm run desktop:smoke:exe
```

产物写入 `release/`，该目录不会提交到 Git。桌面运行时设计见 [electron/README.md](./electron/README.md)。

## 验证

```powershell
pnpm run security:audit
pnpm run lint
pnpm run typecheck
pnpm run validate:templates
pnpm test
pnpm run smoke:pptx
pnpm run desktop:smoke
```

测试覆盖生成管线、AI 错误分类、来源附件、用户图片、模板提取、对象编辑、移动端、动态预览、Workbook、OOXML 安全和可编辑 PPTX。`smoke:pptx` 会生成 `outputs/chenguang-smoke-test.pptx` 并验证 16:9、备注、原生图表/工作簿与零危险外部关系。

自动化测试不能替代人工视觉验收。正式发布还必须用 Microsoft PowerPoint 打开真实样稿、逐页渲染检查、编辑对象并重新保存；完整门禁见 [发布验收清单](./docs/RELEASE_CHECKLIST.md)。

## 公开模板协议

- catalog：`catalog/index.json`
- 模板版本：`templates/<id>/<semver>/manifest.json`
- schema：`schemas/template.schema.json`
- 示例：`templates/example/1.0.0/`
- 本地校验：`pnpm run validate:templates`

应用可匿名读取任意符合呈光 1.0 协议的公开 GitHub 仓库。CI 会拒绝非法 SemVer、路径穿越、可执行文件、宏、ActiveX/OLE、危险 OOXML 关系和活动 SVG。模板作者必须拥有字体、图片、图标和品牌资产的公开再分发权。

## 诚实边界

- 远程 AI 需要用户自己的有效 Key、余额和网络；第三方价格、模型和限额随服务商变化。
- 任何模型都不能保证每次自动生成即达到商用标准。项目通过内容覆盖、溢出、对齐、证据和视觉 QA 降低失败率，用户仍需核对事实、版权、品牌与最终页面。
- 当前没有联网资料检索、自动事实核验或运行中的 AI 图片生成连接器；系统会使用用户上传图片和内置授权素材，但不会把占位符宣称成已生成图片。
- PPTX 导入和模板提取是安全的结构化推断，不复制宏、全部动画、全部媒体行为或原生 PowerPoint 母版，也不承诺像素级复刻。
- Studio 网页动态效果不会导出为 PowerPoint 原生动画。
- 扫描 PDF 暂无 OCR；复杂公式、SmartArt、3D、视频、特殊插件对象可能降级或被拒绝。
- 当前没有云端账号、多人协作、跨设备同步和自动替用户创建 GitHub Pull Request。
- 首个 Windows Release 未做商业代码签名；请核对官方 Release 与 SHA-256。

## 安全、贡献与许可证

- 安全模型与私密报告方式：[SECURITY.md](./SECURITY.md)
- 模板和代码贡献：[CONTRIBUTING.md](./CONTRIBUTING.md)
- 完整产品目标：[docs/FINAL_GOAL.md](./docs/FINAL_GOAL.md)
- 发布门禁：[docs/RELEASE_CHECKLIST.md](./docs/RELEASE_CHECKLIST.md)
- 代码许可证：[MIT](./LICENSE)；模板可另按其 manifest 中的 SPDX 许可证发布。
