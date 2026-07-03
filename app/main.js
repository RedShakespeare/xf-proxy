import { app, BrowserWindow, ipcMain, Menu, nativeImage, shell, Tray } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadAppConfig, saveAppConfig } from "../src/app-config.js";
import {
  defaultClaudeSettingsPath,
  defaultCodexConfigPath,
  updateClaudeSettings,
  updateCodexProvider,
} from "../src/client-config.js";
import {
  DEFAULT_PROXY_CONFIG,
  getHealthInfo,
  getProxyUrls,
  normalizeProxyConfig,
  startProxy,
} from "../src/proxy-service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAX_LOG_ENTRIES = 500;

let mainWindow = null;
let tray = null;
let proxyHandle = null;
let proxyStatus = "stopped";
let lastError = null;
let configPath = null;
let proxyConfig = { ...DEFAULT_PROXY_CONFIG };
const logs = [];

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  configPath = path.join(app.getPath("userData"), "config.json");
  proxyConfig = loadAppConfig(configPath);

  createMainWindow();
  createTray();
  registerIpcHandlers();

  await startProxyFromApp();
  broadcastState();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin" && app.isQuitting) {
    app.quit();
  }
});

app.on("before-quit", async () => {
  app.isQuitting = true;
  await stopProxyFromApp();
});

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1080,
    height: 720,
    minWidth: 920,
    minHeight: 620,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    backgroundMaterial: "acrylic",
    show: false,
    title: "xf-proxy",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("close", (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function createTray() {
  const image = nativeImage.createFromDataURL(
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
  );
  tray = new Tray(image);
  tray.setToolTip("xf-proxy");
  updateTrayMenu();
  tray.on("click", () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
}

function updateTrayMenu() {
  if (!tray) {
    return;
  }

  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: "Show xf-proxy",
        click: () => {
          mainWindow?.show();
          mainWindow?.focus();
        },
      },
      { type: "separator" },
      {
        label: "Start Proxy",
        enabled: proxyStatus !== "running" && proxyStatus !== "starting",
        click: () => startProxyFromApp().then(broadcastState),
      },
      {
        label: "Stop Proxy",
        enabled: proxyStatus === "running",
        click: () => stopProxyFromApp().then(broadcastState),
      },
      { type: "separator" },
      {
        label: "Quit",
        click: () => {
          app.isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
}

function registerIpcHandlers() {
  ipcMain.handle("window:minimize", () => mainWindow?.minimize());
  ipcMain.handle("window:maximize", () => {
    if (!mainWindow) {
      return;
    }
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  });
  ipcMain.handle("window:close", () => mainWindow?.hide());

  ipcMain.handle("proxy:get-state", () => getState());
  ipcMain.handle("proxy:get-config", () => proxyConfig);
  ipcMain.handle("proxy:save-config", async (_event, nextConfig) => {
    proxyConfig = saveAppConfig(configPath, nextConfig);
    pushLog("info", "Saved proxy configuration");
    if (proxyStatus === "running") {
      await restartProxyFromApp();
    }
    return getState();
  });
  ipcMain.handle("proxy:start", async () => {
    await startProxyFromApp();
    return getState();
  });
  ipcMain.handle("proxy:stop", async () => {
    await stopProxyFromApp();
    return getState();
  });
  ipcMain.handle("proxy:restart", async () => {
    await restartProxyFromApp();
    return getState();
  });
  ipcMain.handle("logs:get", () => logs);
  ipcMain.handle("logs:clear", () => {
    logs.splice(0, logs.length);
    broadcastLogs();
    return logs;
  });
  ipcMain.handle("client:update-claude", () => {
    const result = updateClaudeSettings(
      defaultClaudeSettingsPath(os.homedir()),
      getProxyUrls(proxyConfig).baseUrl,
    );
    pushLog("info", `Updated Claude settings at ${result.path}`);
    return result;
  });
  ipcMain.handle("client:update-codex", () => {
    const result = updateCodexProvider(defaultCodexConfigPath(os.homedir()), {
      providerName: "xunfei",
      baseUrl: getProxyUrls(proxyConfig).codexBaseUrl,
      envKey: "XF_API_KEY",
    });
    pushLog("info", `Updated Codex config at ${result.path}`);
    return result;
  });
  ipcMain.handle("client:get-paths", () => ({
    claude: defaultClaudeSettingsPath(os.homedir()),
    codex: defaultCodexConfigPath(os.homedir()),
  }));
  ipcMain.handle("app:get-launch-at-login", () => {
    return app.getLoginItemSettings().openAtLogin;
  });
  ipcMain.handle("app:set-launch-at-login", (_event, enabled) => {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      openAsHidden: true,
      path: process.execPath,
    });
    return app.getLoginItemSettings().openAtLogin;
  });
  ipcMain.handle("app:open-config-folder", () => {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    return shell.openPath(path.dirname(configPath));
  });
}

async function startProxyFromApp() {
  if (proxyHandle || proxyStatus === "starting") {
    return;
  }

  proxyStatus = "starting";
  lastError = null;
  broadcastState();

  try {
    proxyConfig = normalizeProxyConfig(proxyConfig);
    proxyHandle = await startProxy(proxyConfig, {
      logger: {
        info: (message) => pushLog("info", message),
        error: (error) => pushLog("error", formatError(error)),
      },
    });
    proxyStatus = "running";
    pushLog("info", `Proxy listening on ${proxyHandle.urls.baseUrl}`);
  } catch (error) {
    proxyStatus = "error";
    lastError = formatError(error);
    pushLog("error", lastError);
  } finally {
    updateTrayMenu();
    broadcastState();
  }
}

async function stopProxyFromApp() {
  if (!proxyHandle || proxyStatus === "stopping") {
    proxyStatus = "stopped";
    updateTrayMenu();
    return;
  }

  proxyStatus = "stopping";
  broadcastState();

  try {
    await proxyHandle.stop();
    pushLog("info", "Proxy stopped");
    proxyHandle = null;
    proxyStatus = "stopped";
    lastError = null;
  } catch (error) {
    proxyStatus = "error";
    lastError = formatError(error);
    pushLog("error", lastError);
  } finally {
    updateTrayMenu();
    broadcastState();
  }
}

async function restartProxyFromApp() {
  await stopProxyFromApp();
  await startProxyFromApp();
}

function getState() {
  const urls = getProxyUrls(proxyConfig);

  return {
    status: proxyStatus,
    error: lastError,
    config: proxyConfig,
    urls,
    health: getHealthInfo(proxyConfig),
    logCount: logs.length,
  };
}

function pushLog(level, message) {
  logs.push({
    level,
    message: String(message),
    time: new Date().toISOString(),
  });

  if (logs.length > MAX_LOG_ENTRIES) {
    logs.splice(0, logs.length - MAX_LOG_ENTRIES);
  }

  broadcastLogs();
}

function broadcastState() {
  mainWindow?.webContents.send("state:changed", getState());
}

function broadcastLogs() {
  mainWindow?.webContents.send("logs:changed", logs);
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}
