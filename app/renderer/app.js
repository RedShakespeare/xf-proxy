const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const api = {
  window: {
    minimize: () => invoke("minimize_window"),
    maximize: () => invoke("maximize_window"),
    close: () => invoke("close_window"),
  },
  proxy: {
    getState: () => invoke("get_state"),
    getConfig: () => invoke("get_config"),
    saveConfig: (config) => invoke("save_config", { config }),
    start: () => invoke("start_proxy"),
    stop: () => invoke("stop_proxy"),
    restart: () => invoke("restart_proxy"),
  },
  logs: {
    get: () => invoke("get_logs"),
    clear: () => invoke("clear_logs"),
  },
  client: {
    getPaths: () => invoke("get_client_paths"),
    updateClaude: () => invoke("update_claude_config"),
    updateCodex: () => invoke("update_codex_config"),
  },
  app: {
    getLaunchAtLogin: () => invoke("get_launch_at_login"),
    setLaunchAtLogin: (enabled) => invoke("set_launch_at_login", { enabled }),
    openConfigFolder: () => invoke("open_config_folder"),
  },
  events: {
    onStateChanged: async (callback) =>
      listen("state-changed", (event) => callback(event.payload)),
    onLogsChanged: async (callback) =>
      listen("logs-changed", (event) => callback(event.payload)),
  },
};
const form = document.querySelector("#settings-form");
const statusPill = document.querySelector("#status-pill");
const titleStatus = document.querySelector("#title-status");
const errorLine = document.querySelector("#error-line");
const clientResult = document.querySelector("#client-result");
const logsElement = document.querySelector("#logs");

let latestState = null;

bindWindowControls();
bindProxyControls();
bindSettingsControls();
bindClientControls();
await hydrate();

await api.events.onStateChanged((state) => renderState(state));
await api.events.onLogsChanged((logs) => renderLogs(logs));

async function hydrate() {
  const [state, logs, paths, launchAtLogin] = await Promise.all([
    api.proxy.getState(),
    api.logs.get(),
    api.client.getPaths(),
    api.app.getLaunchAtLogin(),
  ]);

  document.querySelector("#claude-path").textContent = paths.claude;
  document.querySelector("#codex-path").textContent = paths.codex;
  document.querySelector("#launch-at-login").checked = launchAtLogin;

  renderState(state);
  renderLogs(logs);
}

function bindWindowControls() {
  document.querySelector("#window-minimize").addEventListener("click", () => {
    api.window.minimize();
  });
  document.querySelector("#window-maximize").addEventListener("click", () => {
    api.window.maximize();
  });
  document.querySelector("#window-close").addEventListener("click", () => {
    api.window.close();
  });
}

function bindProxyControls() {
  document.querySelector("#start-button").addEventListener("click", async () => {
    renderState(await api.proxy.start());
  });
  document.querySelector("#stop-button").addEventListener("click", async () => {
    renderState(await api.proxy.stop());
  });
  document.querySelector("#restart-button").addEventListener("click", async () => {
    renderState(await api.proxy.restart());
  });
  document.querySelector("#clear-logs").addEventListener("click", async () => {
    renderLogs(await api.logs.clear());
  });
  for (const id of ["claude-url", "codex-url", "health-url"]) {
    document.querySelector(`#${id}`).addEventListener("click", async (event) => {
      await navigator.clipboard.writeText(event.currentTarget.textContent);
    });
  }
}

function bindSettingsControls() {
  document.querySelector("#save-settings").addEventListener("click", async () => {
    clearResult();
    try {
      const nextConfig = readConfigForm();
      renderState(await api.proxy.saveConfig(nextConfig));
      clientResult.textContent = "Settings saved";
    } catch (error) {
      errorLine.textContent = formatError(error);
    }
  });

  document.querySelector("#launch-at-login").addEventListener("change", async (event) => {
    await api.app.setLaunchAtLogin(event.currentTarget.checked);
  });
}

function bindClientControls() {
  document.querySelector("#update-claude").addEventListener("click", async () => {
    clearResult();
    try {
      const result = await api.client.updateClaude();
      clientResult.textContent = backupMessage("Claude settings updated", result);
    } catch (error) {
      errorLine.textContent = formatError(error);
    }
  });

  document.querySelector("#update-codex").addEventListener("click", async () => {
    clearResult();
    try {
      const result = await api.client.updateCodex();
      clientResult.textContent = backupMessage("Codex config updated", result);
    } catch (error) {
      errorLine.textContent = formatError(error);
    }
  });

  document.querySelector("#open-config-folder").addEventListener("click", () => {
    api.app.openConfigFolder();
  });
}

function renderState(state) {
  latestState = state;
  const status = state.status;
  const isRunning = status === "running";
  const isBusy = status === "starting" || status === "stopping";

  statusPill.textContent = status;
  statusPill.className = `pill ${status}`;
  titleStatus.textContent = status;
  errorLine.textContent = state.error || "";

  document.querySelector("#start-button").disabled = isRunning || isBusy;
  document.querySelector("#stop-button").disabled = !isRunning || isBusy;
  document.querySelector("#restart-button").disabled = isBusy;

  document.querySelector("#claude-url").textContent = state.urls.baseUrl;
  document.querySelector("#codex-url").textContent = state.urls.codexBaseUrl;
  document.querySelector("#health-url").textContent = state.urls.healthUrl;

  writeConfigForm(state.config);
}

function renderLogs(logs) {
  logsElement.replaceChildren(
    ...logs.slice().reverse().map((entry) => {
      const row = document.createElement("div");
      row.className = `log-entry ${entry.level}`;
      row.innerHTML = `
        <span class="time">${new Date(entry.time).toLocaleTimeString()}</span>
        <span class="level">${entry.level}</span>
        <span class="message"></span>
      `;
      row.querySelector(".message").textContent = entry.message;
      return row;
    }),
  );
}

function writeConfigForm(config) {
  if (!config || form.dataset.dirty === "1") {
    return;
  }

  for (const [key, value] of Object.entries(config)) {
    const field = form.elements.namedItem(key);
    if (!field) {
      continue;
    }
    if (field.type === "checkbox") {
      field.checked = Boolean(value);
    } else {
      field.value = value;
    }
  }
}

function readConfigForm() {
  const data = new FormData(form);

  return {
    ...latestState.config,
    host: data.get("host"),
    port: data.get("port"),
    anthropicUpstreamBaseUrl: data.get("anthropicUpstreamBaseUrl"),
    codexUpstreamBaseUrl: data.get("codexUpstreamBaseUrl"),
    codexRoutePrefix: data.get("codexRoutePrefix"),
    targetModels: data.get("targetModels"),
    codexTargetModels: data.get("codexTargetModels"),
    thinkingBudgetTokens: data.get("thinkingBudgetTokens"),
    reasoningEffort: data.get("reasoningEffort"),
    logRewrites: form.elements.namedItem("logRewrites").checked,
  };
}

form.addEventListener("input", () => {
  form.dataset.dirty = "1";
});

form.addEventListener("change", () => {
  form.dataset.dirty = "1";
});

document.querySelector("#save-settings").addEventListener("click", () => {
  form.dataset.dirty = "0";
});

function clearResult() {
  errorLine.textContent = "";
  clientResult.textContent = "";
}

function backupMessage(prefix, result) {
  return result.backupPath ? `${prefix}; backup: ${result.backupPath}` : prefix;
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}
