import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("xfProxy", {
  window: {
    minimize: () => ipcRenderer.invoke("window:minimize"),
    maximize: () => ipcRenderer.invoke("window:maximize"),
    close: () => ipcRenderer.invoke("window:close"),
  },
  proxy: {
    getState: () => ipcRenderer.invoke("proxy:get-state"),
    getConfig: () => ipcRenderer.invoke("proxy:get-config"),
    saveConfig: (config) => ipcRenderer.invoke("proxy:save-config", config),
    start: () => ipcRenderer.invoke("proxy:start"),
    stop: () => ipcRenderer.invoke("proxy:stop"),
    restart: () => ipcRenderer.invoke("proxy:restart"),
  },
  logs: {
    get: () => ipcRenderer.invoke("logs:get"),
    clear: () => ipcRenderer.invoke("logs:clear"),
  },
  client: {
    getPaths: () => ipcRenderer.invoke("client:get-paths"),
    updateClaude: () => ipcRenderer.invoke("client:update-claude"),
    updateCodex: () => ipcRenderer.invoke("client:update-codex"),
  },
  app: {
    getLaunchAtLogin: () => ipcRenderer.invoke("app:get-launch-at-login"),
    setLaunchAtLogin: (enabled) =>
      ipcRenderer.invoke("app:set-launch-at-login", enabled),
    openConfigFolder: () => ipcRenderer.invoke("app:open-config-folder"),
  },
  events: {
    onStateChanged: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("state:changed", listener);
      return () => ipcRenderer.off("state:changed", listener);
    },
    onLogsChanged: (callback) => {
      const listener = (_event, logs) => callback(logs);
      ipcRenderer.on("logs:changed", listener);
      return () => ipcRenderer.off("logs:changed", listener);
    },
  },
});
