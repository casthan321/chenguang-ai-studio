const { contextBridge, ipcRenderer } = require("electron");

const desktopApi = Object.freeze({
  getInfo: () => ipcRenderer.invoke("desktop:get-info"),
  runtime: "desktop",
});

contextBridge.exposeInMainWorld("chenguangDesktop", desktopApi);
