# 公开模板目录

这里存放任何人都能直接查看和下载的呈光 AI 模板。下载公开模板不需要账号；GitHub 仓库、Release 或 Raw 文件链接都可以作为客户端的只读来源。新增和更新模板统一通过 Pull Request 审核，不接受把文件直接上传到正在运行的应用服务器。

免登录下载的前提是上游 GitHub 仓库保持 **Public**。协议和 CI 不使用 Cookie、登录令牌、签名 URL 或私有 API；维护者仍需在 GitHub 仓库设置中确认可见性，因为本地校验器无法读取该设置。公开目录文件不得放入要求鉴权的外部存储或 Git LFS；单文件上限为 50 MiB。

## 目录约定

```text
templates/
└─ <template-id>/
   └─ <semver>/
      ├─ manifest.json
      ├─ template.potx       # 可选
      ├─ previews/           # 可选
      └─ assets/             # 可选
```

- `template-id` 是永久、全局唯一的小写短横线 ID，例如 `clean-quarterly-review`。
- 每个版本使用严格 SemVer，例如 `1.2.0`，并且目录名必须与 `manifest.json` 的 `version` 一致。
- 已发布版本不可原地替换；任何视觉、字体、版式或文件修改都应发布新版本。
- `catalog/index.json` 是公开发现入口。每个版本必须进入 `versions`，`latestVersion` 和 `manifest` 指向推荐的最新稳定版本。
- `manifest.json` 的核心视觉字段与应用的 `Template` 数据结构一致；协议扩展字段由 `schemaVersion` 管理。
- `source.repository` 可以填写 GitHub HTTPS 地址；`.` 表示当前目录仓库。

## 最小 manifest

请复制 [`example/1.0.0/manifest.json`](./example/1.0.0/manifest.json) 开始。必须提供：

- 协议版本、模板 ID 和模板 SemVer；
- 名称、说明、分类、作者、标签；
- `colors`、`palette`、`typography`，以及可选的 `pageSize`；
- GitHub 来源和一个允许公开再分发的 SPDX 许可证；
- 推荐提供 `capabilities` 与 `layouts`，帮助 AI 把内容匹配到正确页型；
- 如有二进制模板、预览图、素材或字体，在 `files` 中使用相对当前版本目录的 POSIX 路径。

`extensions` 用于未来或第三方元数据。键建议采用反向域名命名，例如 `com.example.layoutHints`；应用不认识的扩展必须能够被安全忽略。

## 下载方式

浏览器可以直接下载整个公开仓库，也可以读取：

```text
https://raw.githubusercontent.com/<owner>/<repository>/<commit>/catalog/index.json
https://raw.githubusercontent.com/<owner>/<repository>/<commit>/templates/<id>/<version>/manifest.json
```

客户端应优先固定到 commit SHA 或发行标签，以获得可复现的模板。模板许可证仍然适用；下载行为不代表版权转移。

客户端读取顺序为：匿名获取 `catalog/index.json`，相对仓库根目录解析其中的 `manifest`，再相对该 manifest 所在版本目录解析 `files`。这些相对路径都由 CI 校验，不允许跳出仓库或模板版本目录。

## 安全限制

公开目录不接收可执行程序、脚本、快捷方式、安装包、未经检查的压缩归档、旧版二进制 Office 文件或任何启用宏的 Office 文件，例如 `.exe`、`.js`、`.sh`、`.zip`、`.pptm`、`.potm`、`.ppsm`、`.xlsm`。校验器还会拒绝：

- 绝对路径、反斜线、URL 文件引用和包含 `..` 的路径；
- 符号链接、可执行权限或可执行文件魔数；
- OOXML/ZIP 内的宏项目、加密条目、可执行权限、重复或越界路径、危险扩展名与异常压缩比；
- Office 的 ActiveX、OLE/嵌入对象、自定义 UI/XML、不安全外部关系或伪装内容；
- 引用了不存在文件的 manifest；
- 单个超过 50 MiB 的文件。

不要提交 API 密钥、访问令牌、个人信息、未获授权的字体、图库素材或客户内容。SVG 不得包含实体声明、脚本、事件处理器、活动 URL 或 `foreignObject`。普通 HTTPS 超链接可以保留，远程媒体、文件路径和其他外部关系会被拒绝。

## 投稿前检查

```bash
node scripts/validate-templates.mjs
```

校验通过后按仓库根目录的 [`CONTRIBUTING.md`](../CONTRIBUTING.md) 发起 Pull Request。
