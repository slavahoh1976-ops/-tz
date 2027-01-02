// Мост между пультом (страница движка) и системой — видеовыход, как в VLP и ProStage Timer.
"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("KIN_NATIVE", {
  platform: process.platform === "darwin" ? "mac" : "windows",
  displays: () => ipcRenderer.invoke("kin-displays-info"),
  openOutput: (id) => ipcRenderer.invoke("kin-output-open", String(id)),
  closeOutput: () => ipcRenderer.send("kin-output-close"),
  onOutputState: (fn) => { ipcRenderer.removeAllListeners("kin-output-state"); ipcRenderer.on("kin-output-state", (e, st) => fn(st || { open: false })); },
  onDisplayEvent: (fn) => { ipcRenderer.removeAllListeners("kin-display-event"); ipcRenderer.on("kin-display-event", (e, ev) => fn(ev || {})); }
});
