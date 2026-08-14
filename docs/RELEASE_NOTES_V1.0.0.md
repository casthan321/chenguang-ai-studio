# 呈光 AI Studio v1.0.0

呈光 AI Studio 是一套本地优先、对象级可编辑的 AI PowerPoint 与 Workbook 创作工作台。本版本同时提供 Windows x64 安装版和免安装便携版。

## 核心能力

- 从结构化简报、附件和用户图片生成完整演示，并显示分阶段进度、失败原因和取消入口。
- 支持 DeepSeek、OpenAI、OpenAI-compatible 与本地确定性管线；远程失败不会伪装成本地 AI 成功。
- 内置商业视觉系统，可生成封面、章节、数据、对比、流程、时间线、图片与结尾等不同构图。
- Studio 支持页面、板块和对象级编辑、撤销/重做、AI 对话提案、差异预览和 QA。
- 导出原生可编辑 PPTX：文本、形状、图片、表格、图表、图表工作簿和演讲备注均可继续编辑。
- 普通 PPTX 可选择“导入内容继续编辑”或“提取风格为个人模板”；模板可由 AI 辅助归纳和修改。
- 支持 TXT、Markdown、CSV、DOCX、XLSX、PPTX、可提取文本的 PDF 和常见位图附件。
- 包含 Workbook/Excel 工作台，可生成、编辑、审计并导出真实 XLSX。

## 下载

- `Chenguang-AI-Studio-1.0.0-Setup-x64.exe`：安装版，包含卸载入口和快捷方式。
- `Chenguang-AI-Studio-1.0.0-Portable-x64.exe`：免安装便携版。
- `Chenguang-Sample-Strategy-Aurora.pptx`：10 页商业战略提案样稿。
- `Chenguang-Sample-Data-Blueprint.pptx`：9 页数据复盘样稿。
- `SHA256SUMS.txt`：上述 Release 文件的 SHA-256 校验值。

桌面版内置本地生产服务，只监听随机的 `127.0.0.1` 端口；它不是线上网页快捷方式，也不要求另装 Node.js。

## 首次使用

1. 从本 Release 下载 EXE，并核对 `SHA256SUMS.txt`。
2. 新建演示，填写主题、受众、目标、页数和风格；可同时上传资料或图片。
3. 无 Key 时可使用本地模式；使用 DeepSeek/OpenAI 时，在“设置 → AI 与模型”输入自己的 Key 并先执行连接与小额生成测试。
4. 生成后在 Studio 中逐页检查、编辑或让 AI 提交修改提案，再导出 PPTX。

## 安全与隐私

- 安装包、源码和示例中不包含任何 API Key。
- Key 只用于当前会话向用户选择的模型服务商发起请求，不进入 Git、模板或导出文件。
- PPTX/模板导入会拒绝宏、ActiveX、OLE、危险外部关系、路径穿越和异常压缩包。
- Electron 渲染器启用沙箱与上下文隔离并关闭 Node 集成。

## 已知边界

- 本版本尚未购买商业代码签名证书，Windows SmartScreen 可能显示“未知发布者”。请只从本仓库 Release 下载并核对 SHA-256。
- 第三方模型需要用户自己的有效 Key、余额与网络，模型名称和限额以服务商实时返回为准。
- 任何 AI 结果仍需用户核对事实、版权和品牌要求；系统会阻断明显溢出、证据缺失和结构错误，但不保证自动事实核验。
- Web 放映动效不会导出为 PowerPoint 原生动画；复杂 SmartArt、3D、视频、插件对象和部分高级 PPTX 效果可能降级或被拒绝。
- 扫描 PDF 当前不含 OCR，当前也没有云端账号、多人实时协作或跨设备同步。

完整使用、验证与安全说明见 [README](../README.md)、[安全策略](../SECURITY.md) 和 [发布验收清单](./RELEASE_CHECKLIST.md)。
