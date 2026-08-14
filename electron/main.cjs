const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  Notification,
  session,
  shell,
} = require("electron");
const path = require("node:path");
const { existsSync, writeFileSync } = require("node:fs");
const { pathToFileURL } = require("node:url");

const PRODUCT_NAME = "呈光 AI Studio";
const LOOPBACK_HOST = "127.0.0.1";
const SMOKE_SWITCH = "desktop-smoke";
const isDesktopSmoke = process.argv.includes(`--${SMOKE_SWITCH}`);

let mainWindow = null;
let localRuntime = null;
let localOrigin = null;
let shutdownStarted = false;

if (isDesktopSmoke) {
  app.commandLine.appendSwitch("disable-gpu");
  app.commandLine.appendSwitch("disable-software-rasterizer");
}

app.setName(PRODUCT_NAME);
app.setAppUserModelId("com.chenguang.aistudio");

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
}

function projectRoot() {
  return path.resolve(__dirname, "..");
}

function runtimePaths() {
  if (app.isPackaged) {
    return {
      outDir: path.join(process.resourcesPath, "dist"),
      vinextServerModule: path.join(
        process.resourcesPath,
        "vinext",
        "dist",
        "server",
        "prod-server.js",
      ),
    };
  }

  const root = projectRoot();
  return {
    outDir: path.join(root, "dist"),
    vinextServerModule: path.join(
      root,
      "node_modules",
      "vinext",
      "dist",
      "server",
      "prod-server.js",
    ),
  };
}

async function startLocalRuntime() {
  const { outDir, vinextServerModule } = runtimePaths();
  const entryPath = path.join(outDir, "server", "index.js");
  if (!existsSync(entryPath)) {
    throw new Error(
      app.isPackaged
        ? "桌面安装包缺少应用资源，请重新下载安装。"
        : "尚未找到生产构建。请先运行 pnpm run build。",
    );
  }
  if (!existsSync(vinextServerModule)) {
    throw new Error("桌面运行时缺少本地服务器组件，请重新构建安装包。");
  }

  const { startProdServer } = await import(pathToFileURL(vinextServerModule).href);
  localRuntime = await startProdServer({
    host: LOOPBACK_HOST,
    port: 0,
    outDir,
    silent: true,
  });
  localOrigin = `http://${LOOPBACK_HOST}:${localRuntime.port}`;

  const response = await fetch(localOrigin, {
    headers: { "user-agent": `ChenguangAIStudio/${app.getVersion()} health-check` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`本地应用服务启动失败（HTTP ${response.status}）。`);
  }

  return localOrigin;
}

function writeDesktopSmokeResult(result) {
  if (!isDesktopSmoke) return;
  const requestedPath = process.env.CHENGUANG_DESKTOP_SMOKE_RESULT;
  if (!requestedPath) return;

  const destination = path.resolve(requestedPath);
  const tempRoot = path.resolve(app.getPath("temp"));
  const isInsideTemp = destination.startsWith(`${tempRoot}${path.sep}`);
  const hasSafeName = path.basename(destination).startsWith("chenguang-desktop-smoke-result-");
  if (!isInsideTemp || !hasSafeName) return;

  writeFileSync(destination, JSON.stringify(result), { encoding: "utf8", flag: "wx" });
}

function isTrustedLocalUrl(rawUrl) {
  if (!localOrigin) return false;
  try {
    return new URL(rawUrl).origin === localOrigin;
  } catch {
    return false;
  }
}

function openExternalUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol === "https:") {
      void shell.openExternal(url.href);
    }
  } catch {
    // Ignore malformed navigation targets.
  }
}

function configureSessionSecurity(browserSession) {
  const allowedPermissions = new Set(["clipboard-sanitized-write"]);

  browserSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const allowed =
      Boolean(webContents) &&
      isTrustedLocalUrl(webContents.getURL()) &&
      allowedPermissions.has(permission);
    callback(allowed);
  });

  browserSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    return isTrustedLocalUrl(requestingOrigin) && allowedPermissions.has(permission);
  });

  browserSession.on("will-download", (_event, item) => {
    item.once("done", (_downloadEvent, state) => {
      if (state !== "completed" || isDesktopSmoke || !Notification.isSupported()) return;
      const filePath = item.getSavePath();
      const notification = new Notification({
        title: "导出完成",
        body: `${item.getFilename()} 已保存到下载目录`,
        silent: true,
      });
      notification.on("click", () => {
        if (filePath) shell.showItemInFolder(filePath);
      });
      notification.show();
    });
  });
}

function installApplicationMenu() {
  const template = [
    {
      label: "应用",
      submenu: [
        { label: "重新加载", accelerator: "F5", role: "reload" },
        { type: "separator" },
        { label: "退出", accelerator: "Alt+F4", role: "quit" },
      ],
    },
    {
      label: "编辑",
      submenu: [
        { label: "撤销", accelerator: "CmdOrCtrl+Z", role: "undo" },
        { label: "重做", accelerator: "CmdOrCtrl+Y", role: "redo" },
        { type: "separator" },
        { label: "剪切", accelerator: "CmdOrCtrl+X", role: "cut" },
        { label: "复制", accelerator: "CmdOrCtrl+C", role: "copy" },
        { label: "粘贴", accelerator: "CmdOrCtrl+V", role: "paste" },
        { label: "全选", accelerator: "CmdOrCtrl+A", role: "selectAll" },
      ],
    },
    {
      label: "视图",
      submenu: [
        { label: "实际大小", accelerator: "CmdOrCtrl+0", role: "resetZoom" },
        { label: "放大", accelerator: "CmdOrCtrl+Plus", role: "zoomIn" },
        { label: "缩小", accelerator: "CmdOrCtrl+-", role: "zoomOut" },
        { type: "separator" },
        { label: "全屏", accelerator: "F11", role: "togglefullscreen" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createMainWindow(origin) {
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 980,
    minWidth: 980,
    minHeight: 680,
    backgroundColor: "#f5f4ff",
    show: false,
    autoHideMenuBar: true,
    title: PRODUCT_NAME,
    icon: path.join(projectRoot(), "electron", "assets", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true,
      devTools: !app.isPackaged,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isTrustedLocalUrl(url)) {
      void mainWindow.loadURL(url);
    } else {
      openExternalUrl(url);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (isTrustedLocalUrl(url)) return;
    event.preventDefault();
    openExternalUrl(url);
  });

  mainWindow.webContents.on("will-redirect", (event, url) => {
    if (isTrustedLocalUrl(url)) return;
    event.preventDefault();
    openExternalUrl(url);
  });

  mainWindow.webContents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    if (shutdownStarted || details.reason === "clean-exit") return;
    dialog.showErrorBox(
      "应用需要重新启动",
      `编辑器进程意外退出（${details.reason}）。请重新打开应用，项目草稿仍保存在本机。`,
    );
  });

  mainWindow.once("ready-to-show", () => {
    if (!isDesktopSmoke) mainWindow.show();
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(origin);

  if (isDesktopSmoke) {
    const result = await mainWindow.webContents.executeJavaScript(
      "({ title: document.title, readyState: document.readyState, hasRoot: Boolean(document.body) })",
      true,
    );
    writeDesktopSmokeResult({ ok: true, ...result });
    process.stdout.write(`[desktop-smoke] ${JSON.stringify(result)}\n`);
    setImmediate(() => app.quit());
  }
}

async function closeLocalRuntime() {
  const server = localRuntime?.server;
  localRuntime = null;
  localOrigin = null;
  if (!server?.listening) return;

  server.closeAllConnections?.();
  await Promise.race([
    new Promise((resolve) => server.close(() => resolve())),
    new Promise((resolve) => setTimeout(resolve, 2_000)),
  ]);
}

function registerDesktopIpc() {
  ipcMain.handle("desktop:get-info", (event) => {
    if (!isTrustedLocalUrl(event.senderFrame?.url ?? event.sender.getURL())) {
      throw new Error("Untrusted desktop IPC sender.");
    }
    return {
      isDesktop: true,
      isPackaged: app.isPackaged,
      name: PRODUCT_NAME,
      platform: process.platform,
      version: app.getVersion(),
    };
  });
}

if (hasSingleInstanceLock) {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.on("window-all-closed", () => {
    app.quit();
  });

  app.on("before-quit", (event) => {
    if (shutdownStarted || !localRuntime?.server?.listening) return;
    event.preventDefault();
    shutdownStarted = true;
    void closeLocalRuntime().finally(() => app.quit());
  });

  app.whenReady().then(async () => {
    try {
      configureSessionSecurity(session.defaultSession);
      installApplicationMenu();
      registerDesktopIpc();
      const origin = await startLocalRuntime();
      await createMainWindow(origin);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[desktop-startup] ${message}\n`);
      try {
        writeDesktopSmokeResult({ error: message, ok: false });
      } catch {
        // Preserve the original startup error if writing the test marker fails.
      }
      if (!isDesktopSmoke) {
        dialog.showErrorBox("呈光 AI Studio 无法启动", message);
      }
      app.exit(1);
    }
  });
}
