import fs from "node:fs";
import path from "node:path";
import { DEFAULT_PROXY_CONFIG, normalizeProxyConfig } from "./proxy-service.js";

export function loadAppConfig(configPath) {
  if (!fs.existsSync(configPath)) {
    return { ...DEFAULT_PROXY_CONFIG };
  }

  const text = fs.readFileSync(configPath, "utf8").trim();
  if (!text) {
    return { ...DEFAULT_PROXY_CONFIG };
  }

  return normalizeProxyConfig(JSON.parse(text));
}

export function saveAppConfig(configPath, config) {
  const normalized = normalizeProxyConfig(config);

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${JSON.stringify(normalized, null, 2)}\n`);

  return normalized;
}
