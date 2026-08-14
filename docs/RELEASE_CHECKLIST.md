# 呈光 AI Studio 发布验收清单

本清单用于网页端与 Windows 桌面端的正式发布。每一项都应有可复查的命令输出或人工验收记录；“构建成功”不能替代真实 EXE 启动和真实 PowerPoint 渲染。

## 1. 冻结发布范围

- [ ] 确认版本号、发布说明、目标提交和发布日期。
- [ ] `package.json`、桌面应用版本、Git tag 和 Release 标题一致。
- [ ] `git status --short` 为空，发布提交中没有测试附件、用户文件、临时截图或本机路径。
- [ ] README、LICENSE、SECURITY、贡献指南、模板许可证和诚实边界均为当前实现。
- [ ] Windows 安装包/便携版不直接提交到 Git；二进制只作为 GitHub Release 资产发布。

## 2. 供应链与密钥

```powershell
pnpm install --frozen-lockfile
pnpm audit --audit-level high
git grep -l -I -E 'sk-[A-Za-z0-9_-]{16,}|BEGIN (RSA|EC|OPENSSH|PRIVATE)'
```

- [ ] 冻结锁文件安装成功，且使用仓库声明的 Node/pnpm 版本。
- [ ] 审计没有未解释的 high/critical 漏洞。仅允许 [SECURITY.md](../SECURITY.md) 中记录、尚无上游修复且当前不可达的两个 `image-size` GHSA。
- [ ] 当前源码、完整 Git 历史、构建目录和 Release 目录均没有真实 API Key、访问令牌、`.env`、私钥或用户内容。
- [ ] 复核所有依赖审计例外；上游一旦提供修复，删除例外并升级。

## 3. 自动化质量门禁

```powershell
pnpm run lint
pnpm run validate:templates
pnpm test
pnpm run smoke:pptx
pnpm run desktop:smoke
```

- [ ] ESLint 无错误。
- [ ] 模板目录、manifest、版本、许可证、路径与危险 OOXML 检查通过。
- [ ] 全量单元/集成测试通过，不使用 `.only`、跳过关键套件或降低断言规避失败。
- [ ] 生产 Web 构建成功；本地运行时只绑定 loopback，随机端口可启动并能正常关闭。
- [ ] PPTX smoke 产物包含 16:9 页面、演讲备注、原生可编辑文本/形状/图表及图表工作簿，且没有宏、ActiveX、OLE 或危险外部关系。

## 4. AI 与创作流程实测

至少使用本地确定性模式和一个真实第三方模型各完成一次；第三方测试使用维护者自己的临时低额度 Key，Key 只在运行中的界面输入，测试后立即轮换或撤销。

- [ ] 新建项目 → 选择场景/受众/目标/页数/模板 → 一键生成，进度条阶段真实推进，不循环弹出“不完整提案”。
- [ ] DeepSeek 连接测试清晰显示服务商、模型和错误原因；限额、超时、401、429、非 JSON、截断响应均有可操作提示。
- [ ] AI 生成结果覆盖用户目标，不遗漏强制章节，不把未知数据写成事实。
- [ ] AI 对话可指定页面、板块和元素进行修改；应用前显示差异/风险，撤销后内容可恢复。
- [ ] 上传文档后可引用来源生成或调整演示；超限、加密或不支持文件会被安全拒绝。
- [ ] 上传 PNG/JPEG/GIF 并提供图片说明后，AI 能把图片放到语义匹配的页面，保持裁切、可读性和来源说明。
- [ ] 上传普通 PPTX 后，内容导入与风格模板提取是两个清晰的一键入口；预览、确认和失败恢复均可用。
- [ ] 模板设计器可修改颜色、字体、间距、母版区域和组件规则，并保存个人模板。
- [ ] Workbook/Excel 生成、编辑、预览和 `.xlsx` 导出完成一次真实闭环。

不得把“模型返回了文本”记录为 PPT 成功。验收对象是最终可编辑文件和实际页面效果。

## 5. 真实 PowerPoint 视觉验收

```powershell
pnpm run smoke:pptx
```

打开 `outputs/chenguang-smoke-test.pptx`，并另生成一份 8–12 页、含用户图片和数据图表的商业样稿。使用本机 Microsoft PowerPoint 打开并导出 PDF/逐页 PNG：

- [ ] 每一页单独检查，同时检查整套缩略图的节奏；不存在文字溢出、对象意外重叠、越界、遮挡或空白占位符。
- [ ] 封面、章节、内容、数据、对比/流程、图片和结尾页具有明确视觉层级，不是重复的卡片网格。
- [ ] 标题、正文和注释在 100% 缩放下可读；中英文字体回退正常，没有方框或乱码。
- [ ] 图片清晰、裁切合理、没有拉伸；图表轴、图例、标签和单位完整，数据与来源一致。
- [ ] 在 PowerPoint 中直接编辑标题、形状、图表数据和备注，保存、关闭、重开后仍然正确。
- [ ] 放映模式、页面切换和预设动态效果可正常播放；不依赖外部网络资源才能显示页面。
- [ ] 文件在 PowerPoint 的“检查演示文稿”中不报告宏或危险嵌入对象。

视觉门禁采用“零意外重叠、零裁切、零占位符、零虚构事实”。任一页未通过，回到生成器修复后重新生成整套样稿。

## 6. Windows EXE 构建与启动

```powershell
pnpm run desktop:dist
pnpm run desktop:smoke:exe
Get-ChildItem release -File -Filter *.exe | Get-FileHash -Algorithm SHA256
Get-ChildItem release -File -Filter *.exe | Get-AuthenticodeSignature
```

- [ ] 生成 Windows x64 安装包和便携版 EXE；文件名、产品名、版本、图标和卸载信息正确。
- [ ] 打包后烟雾测试从 `release/win-unpacked` 启动真实 EXE，等待页面 ready，再以退出码 0 结束。
- [ ] 在没有 Node.js/pnpm 的普通 Windows 账户上完成一次冷启动，核心本地编辑、导入和导出可用。
- [ ] 离线启动仍可进入工作台和使用本地模式；联网 AI 明确提示网络要求，不伪装成功。
- [ ] 只监听 `127.0.0.1` 随机端口；退出主窗口后本地服务和 Electron 子进程全部退出。
- [ ] 外部链接只以 HTTPS 交给系统浏览器；任意外部页面不能在具备应用权限的窗口内导航。
- [ ] 相机、麦克风、定位、通知和任意文件系统权限默认拒绝；下载仅由用户操作触发。
- [ ] `app.asar`/resources 不含源码密钥、`.env`、用户附件、本机绝对路径或不需要的开发服务器依赖。
- [ ] SHA-256 清单与实际 EXE 一致。当前若未购买代码签名证书，Release 必须明确标注“未签名”，不得声称已通过发布者签名或 SmartScreen 信誉认证。

## 7. GitHub 新项目与 Release

- [ ] 新仓库可见性为 **Public**；默认分支为 `main`，LICENSE 与源码同时可见。
- [ ] 模板 Raw URL、catalog 和 Release 资产在未登录 GitHub 的浏览器中可直接下载。
- [ ] 启用 GitHub Private Vulnerability Reporting；建议为 `main` 开启 PR、CI 和禁止强推保护。
- [ ] `Validate public templates` 与 Windows 发布工作流均在目标提交上通过。
- [ ] tag 指向已验收提交，Release 附件至少包含安装包、便携版和 `SHA256SUMS.txt`。
- [ ] Release 说明包含系统要求、安装/便携版区别、AI Key 配置、隐私边界、未签名提示、已知限制和升级方式。
- [ ] 从 Release 页面匿名下载资产，重新计算 SHA-256，并启动下载得到的 EXE；不能只测试本地构建副本。
- [ ] GitHub 仓库和 Release 中不包含站点部署凭据、内部项目令牌或用户测试 Key。

建议的人工发布顺序：

```powershell
gh auth status
gh repo create chenguang-ai-studio --public --source . --remote origin --push
git tag -a v1.0.0 -m "呈光 AI Studio v1.0.0"
git push origin v1.0.0
gh release view v1.0.0 --web
```

若工作流不会自动创建 Release，应先创建草稿 Release，再让工作流上传资产；不要让 `gh release upload` 指向尚不存在的 Release。

## 8. Web 发布与回归

- [ ] 部署来源与同一已验收提交一致，构建过程不注入或记录 API Key。
- [ ] 桌面与网页的项目格式、模板格式和导出结果兼容。
- [ ] 360/390/768/1280/1600 像素宽度完成首页、创建向导、Studio、AI 对话、模板提取和 Workbook 回归。
- [ ] 移动端底部/右下角状态条不遮挡主操作、输入框、保存和导出按钮。
- [ ] 发布后执行一次无缓存访问；关键错误、404、资源加载和 API CORS 均正常。

## 9. 发布后

- [ ] 记录发布提交、工作流 run、Release URL、资产 SHA-256 和人工验收人/日期。
- [ ] 创建下一版本里程碑，跟踪已知限制；安全问题进入私密 Advisory，不进入公开截图或日志。
- [ ] 保留上一个可用版本和校验值，以便新版本出现阻断问题时回滚。
- [ ] 24 小时内复查下载、安装、首次启动、DeepSeek 调用和 PPTX 导出；发现阻断问题时撤回有问题资产并发布修订版，不覆盖既有 tag。
