# 呈光 AI Studio 桌面运行时

桌面端不是线上网页的快捷方式。Electron 主进程只在 `127.0.0.1` 的随机空闲端口启动随安装包分发的 vinext 生产构建，再由受限的渲染进程加载本地工作台。

安全边界：

- `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`
- 本地服务只绑定回环地址，不监听局域网
- 拒绝 WebView、任意新窗口、跨源页面导航和默认浏览器权限
- 外部 HTTPS 链接只交给系统浏览器
- preload 仅暴露只读的桌面版本信息，不暴露文件系统或命令执行能力
- 安装包不包含 API Key；模型密钥仍由用户在应用内配置并保存在自己的设备上

开发构建：

```powershell
pnpm run desktop:dev
```

验收本地服务和桌面安全配置：

```powershell
pnpm run desktop:smoke
```

生成 Windows x64 安装版和免安装版：

```powershell
pnpm run desktop:dist
```

输出位于 `release/`。没有代码签名证书时，生成的是可校验 SHA256 的未签名安装包；Windows SmartScreen 可能显示来源提示。
