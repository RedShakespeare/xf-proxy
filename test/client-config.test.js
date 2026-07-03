import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  defaultClaudeSettingsPath,
  defaultCodexConfigPath,
  updateClaudeSettings,
  updateCodexProvider,
} from "../src/client-config.js";

test("default client config paths use the user home directory", () => {
  assert.equal(
    defaultClaudeSettingsPath("/Users/example"),
    path.join("/Users/example", ".claude", "settings.json"),
  );
  assert.equal(
    defaultCodexConfigPath("/Users/example"),
    path.join("/Users/example", ".codex", "config.toml"),
  );
});

test("updates Claude settings while preserving existing env", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xf-proxy-"));
  const settingsPath = path.join(dir, ".claude", "settings.json");

  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(
    settingsPath,
    `${JSON.stringify({ env: { KEEP: "1" }, theme: "dark" }, null, 2)}\n`,
  );

  const result = updateClaudeSettings(settingsPath, "http://127.0.0.1:8787");
  const updated = JSON.parse(fs.readFileSync(settingsPath, "utf8"));

  assert.equal(result.path, settingsPath);
  assert.ok(result.backupPath);
  assert.equal(updated.theme, "dark");
  assert.equal(updated.env.KEEP, "1");
  assert.equal(updated.env.ANTHROPIC_BASE_URL, "http://127.0.0.1:8787");
});

test("updates existing Codex provider and normalizes auth key spelling", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xf-proxy-"));
  const configPath = path.join(dir, ".codex", "config.toml");

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(
    configPath,
    [
      'model_provider = "xunfei"',
      "[model_providers.xunfei]",
      'name = "xunfei"',
      'base_url = "https://old.example/v1"',
      'wire_api = "responses"',
      'env_key = "OLD_KEY"',
      "require_openai_auth = false",
      "[hooks.state]",
      "",
    ].join("\n"),
  );

  const result = updateCodexProvider(configPath, {
    providerName: "xunfei",
    baseUrl: "http://127.0.0.1:8787/codex/v1",
    envKey: "XF_API_KEY",
  });
  const updated = fs.readFileSync(configPath, "utf8");

  assert.equal(result.path, configPath);
  assert.ok(result.backupPath);
  assert.match(updated, /base_url = "http:\/\/127\.0\.0\.1:8787\/codex\/v1"/);
  assert.match(updated, /env_key = "XF_API_KEY"/);
  assert.match(updated, /requires_openai_auth = false/);
  assert.doesNotMatch(updated, /require_openai_auth/);
  assert.match(updated, /\[hooks\.state\]/);
});

test("adds missing Codex provider section", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xf-proxy-"));
  const configPath = path.join(dir, ".codex", "config.toml");

  updateCodexProvider(configPath, {
    providerName: "xunfei",
    baseUrl: "http://127.0.0.1:8787/codex/v1",
    envKey: "XF_API_KEY",
  });

  const updated = fs.readFileSync(configPath, "utf8");

  assert.match(updated, /\[model_providers\.xunfei\]/);
  assert.match(updated, /wire_api = "responses"/);
});
