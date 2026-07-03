import fs from "node:fs";
import path from "node:path";

export function defaultClaudeSettingsPath(homeDir) {
  return path.join(homeDir, ".claude", "settings.json");
}

export function defaultCodexConfigPath(homeDir) {
  return path.join(homeDir, ".codex", "config.toml");
}

export function updateClaudeSettings(settingsPath, proxyBaseUrl) {
  let settings = {};

  if (fs.existsSync(settingsPath)) {
    const text = fs.readFileSync(settingsPath, "utf8").trim();
    settings = text ? JSON.parse(text) : {};
  }

  if (!isPlainObject(settings)) {
    settings = {};
  }
  if (!isPlainObject(settings.env)) {
    settings.env = {};
  }

  const backupPath = backupFile(settingsPath);
  settings.env.ANTHROPIC_BASE_URL = proxyBaseUrl;

  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);

  return { path: settingsPath, backupPath };
}

export function updateCodexProvider(configPath, options) {
  const providerName = options.providerName ?? "xunfei";
  const baseUrl = options.baseUrl;
  const envKey = options.envKey ?? "XF_API_KEY";

  if (!/^[A-Za-z0-9_-]+$/.test(providerName)) {
    throw new Error(`Unsupported provider name: ${providerName}`);
  }
  if (!baseUrl) {
    throw new Error("Codex provider baseUrl is required");
  }

  let text = fs.existsSync(configPath) ? fs.readFileSync(configPath, "utf8") : "";
  if (text && !text.endsWith("\n")) {
    text += "\n";
  }

  const backupPath = backupFile(configPath);
  const header = `[model_providers.${providerName}]`;
  const sectionRe = new RegExp(
    `(^|\\n)(\\[model_providers\\.${escapeRegExp(providerName)}\\]\\n)([\\s\\S]*?)(?=\\n\\[|$)`,
  );
  const providerSection = [
    `name = ${tomlString(providerName)}`,
    `base_url = ${tomlString(baseUrl)}`,
    'wire_api = "responses"',
    `env_key = ${tomlString(envKey)}`,
    "requires_openai_auth = false",
    "",
  ].join("\n");

  if (sectionRe.test(text)) {
    text = text.replace(
      sectionRe,
      (_match, leadingNewline, sectionHeader, sectionBody) => {
        let body = sectionBody;

        body = body.replace(/^require_openai_auth\s*=.*\n?/m, "");
        body = setTomlString(body, "name", providerName);
        body = setTomlString(body, "base_url", baseUrl);
        body = setTomlString(body, "wire_api", "responses");
        body = setTomlString(body, "env_key", envKey);
        body = setTomlBool(body, "requires_openai_auth", false);

        return `${leadingNewline}${sectionHeader}${body}`;
      },
    );
  } else {
    text += `${text ? "\n" : ""}${header}\n${providerSection}`;
  }

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, text);

  return { path: configPath, backupPath };
}

function backupFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }

  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  const backupPath = `${filePath}.bak-${stamp}`;

  fs.copyFileSync(filePath, backupPath);
  return backupPath;
}

function setTomlString(section, key, value) {
  return setTomlLine(section, key, `${key} = ${tomlString(value)}`);
}

function setTomlBool(section, key, value) {
  return setTomlLine(section, key, `${key} = ${value ? "true" : "false"}`);
}

function setTomlLine(section, key, line) {
  const lineRe = new RegExp(`^${escapeRegExp(key)}\\s*=.*$`, "m");
  if (lineRe.test(section)) {
    return section.replace(lineRe, line);
  }

  return `${section.replace(/\s*$/, "\n")}${line}\n`;
}

function tomlString(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
