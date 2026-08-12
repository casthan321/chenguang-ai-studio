# 呈光 AI

呈光 AI 是一个面向普通用户的开放式 AI 演示创作工作台：输入一句话、选择模板，即可生成可继续编辑的 PowerPoint。

## 当前可用

- 一句话生成 3–40 页中文或英文演示；没有 API Key 时自动使用本地结构化生成。
- DeepSeek、OpenAI Responses、OpenAI-compatible 与本地 Codex Bridge 适配器。
- 四套内置视觉系统，浏览器中直接生成可编辑的 `.pptx`，保留演讲者备注和原生图表。
- 上传普通 `.pptx`，在浏览器本地提取主题色、字体、页面比例并创建个人模板。
- 模板市场、演示编辑器、AI 快捷改页、AI 修改撤销、设备端自动保存与恢复。
- GitHub 公开模板协议、目录、示例、零依赖安全校验器及 Pull Request 工作流；模板可直接免费下载，也可从符合协议的公开 GitHub 仓库导入。
- 通用 Artifact 插件契约，为后续 Excel 工作簿生成器预留类型、校验和导出接口。

## 本地运行

需要 Node.js 22.13 或更高版本。Windows PowerShell 与 macOS/Linux 均可直接使用下列命令。

```bash
pnpm install
pnpm dev
```

打开 `http://localhost:3000`。

## 验证

```bash
pnpm build
pnpm test
pnpm validate:templates
pnpm smoke:pptx
```

PPTX 烟雾测试会在 `outputs/chenguang-smoke-test.pptx` 生成一份 8 页演示并验证 OOXML 包、页数和备注。

## 模板生态

公开模板存放在 `templates/<id>/<semver>/`，由 `catalog/index.json` 统一索引。任何人都可直接下载；投稿者按 [CONTRIBUTING.md](./CONTRIBUTING.md) 创建 Pull Request。CI 会拒绝不合法版本、路径穿越、可执行文件、宏、ActiveX/OLE、危险 OOXML 关系和活动 SVG。

## 隐私与安全

- 导入 PPTX 默认只在浏览器中解析。
- API Key 不写入仓库、模板、演示或浏览器持久存储；刷新后即清空。
- 当前个人项目使用设备端存储。正式多人云端版本建议启用 D1（元数据）与 R2（模板、材料和导出文件），并使用平台身份头做所有权校验。
- `.pptm`、宏、ActiveX、OLE、嵌入对象、异常压缩包和危险外部关系会被拒绝。

## 下一阶段

云端账户与跨设备项目、GitHub App 自动开 PR、独立 Node/LibreOffice 渲染校验、多用户协作，以及 Excel artifact plugin。
