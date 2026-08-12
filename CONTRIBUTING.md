# 为呈光 AI 贡献公开模板

感谢你帮助社区制作更好的演示文稿。公开模板对所有人免费可见、可直接下载；模板投稿和更新通过 GitHub Pull Request 完成。请确保你拥有提交内容的版权或明确授权，并选择允许公开再分发的许可证。

## 第一次投稿

1. Fork 仓库并从最新 `main` 创建分支，例如 `template/clean-quarterly-review`。
2. 选择一个永久唯一的小写短横线 ID。
3. 复制 `templates/example/1.0.0/` 到 `templates/<id>/1.0.0/`，修改 `manifest.json`。
4. 如需附带 `.pptx`、`.potx`、预览或素材，把文件放在同一版本目录，并在 `files` 中登记相对路径。
5. 在 `catalog/index.json` 添加一个条目；`latestVersion`、`manifest` 和 `versions` 必须完整对应。
6. 本地运行校验：

   ```bash
   node scripts/validate-templates.mjs
   ```

7. 提交分支并发起 Pull Request。CI 必须通过，维护者会检查版权、内容质量、AI 页型适配和安全性。

## 发布新版本

已合并的版本视为不可变内容，不要直接覆盖。按照 SemVer 新建目录：

- `PATCH`：修正错字、间距、预览或不改变使用方式的小问题；
- `MINOR`：增加兼容版式、可选素材或向后兼容能力；
- `MAJOR`：删除或改变既有版式、字体或兼容约定。

把新版本加入目录条目的 `versions`；确认稳定后更新 `latestVersion` 和顶层 `manifest`。模板 ID 不随版本改变。

## Pull Request 应包含

- 清晰的模板用途、目标用户和视觉风格说明；
- 新增或变更的版本号；
- 至少说明封面、内容、数据和结束等已支持页型；
- 字体与素材的授权来源；
- 本地校验结果；
- 如果视觉发生变化，提供不含敏感内容的预览图。

推荐 PR 标题：

```text
template: add <id> v1.0.0
template: update <id> to v1.2.0
```

## 内容与许可证

- `manifest.json` 的 `license` 必须使用 schema 允许的 SPDX 标识。
- `author` 是下载者进行署名时使用的公开名称。
- 字体、图片、图标、数据和品牌素材必须允许随模板一起公开分发；必要时在 PR 中附授权链接。
- 不得提交客户资料、真实商业机密、个人身份信息、追踪代码、API 密钥或访问令牌。
- 不得冒用品牌、抄袭付费模板，或提交你只有“个人使用权”的素材。

提交模板即表示你确认有权按所选许可证公开该内容。维护者可以拒绝权利不清、难以安全渲染或质量不足的投稿。

## 安全规则

模板目录禁止可执行程序、脚本、安装包、符号链接、旧 Office 二进制格式和启用宏的 Office 文件。文件引用只能使用版本目录内的 POSIX 相对路径，不能包含 `..`、反斜线、绝对路径或 URL。OOXML 文件内部也会检查宏、危险扩展名和路径穿越。

完整格式、安全限制和公开下载说明见 [`templates/README.md`](templates/README.md)，机器可读规范见 [`schemas/template.schema.json`](schemas/template.schema.json)。不要为了绕过校验器而重命名或封装危险文件；这类 PR 会被关闭。

## 审核与合并

PR 审核通常关注：

- manifest、目录和 catalog 是否一致；
- ID 是否唯一、版本是否符合 SemVer；
- 模板在常见内容长度下是否溢出；
- 颜色、字体回退和可访问性是否合理；
- AI 是否能把页型稳定映射到 `layouts`；
- 是否符合许可证与安全要求。

合并后模板将通过公开 GitHub 仓库提供。任何人都可以直接下载，不应被要求登录或授权第三方应用。

维护者在发布或迁移仓库时还必须确认：仓库可见性为 **Public**，Raw 文件可匿名读取，目录资源未迁往需要鉴权的外部存储或 Git LFS。协议校验器只能验证仓库内容，不能替代 GitHub 可见性设置检查。
