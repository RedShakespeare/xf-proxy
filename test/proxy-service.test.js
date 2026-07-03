import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_PROXY_CONFIG,
  getConfigFromEnv,
  getHealthInfo,
  getProxyUrls,
  normalizeProxyConfig,
} from "../src/proxy-service.js";

test("normalizes proxy config defaults", () => {
  const config = normalizeProxyConfig();

  assert.equal(config.host, "127.0.0.1");
  assert.equal(config.port, 8787);
  assert.equal(config.codexRoutePrefix, "/codex");
  assert.equal(config.thinkingBudgetTokens, 32000);
  assert.equal(config.logRewrites, true);
});

test("builds config from environment values", () => {
  const config = getConfigFromEnv({
    HOST: "0.0.0.0",
    PORT: "18888",
    ANTHROPIC_UPSTREAM_BASE_URL: "https://example.test/anthropic/",
    CODEX_UPSTREAM_BASE_URL: "https://example.test/v1/",
    CODEX_ROUTE_PREFIX: "codex-api/",
    TARGET_MODELS: "a,b",
    CODEX_TARGET_MODELS: "c,d",
    THINKING_BUDGET_TOKENS: "123",
    REASONING_EFFORT: "high",
    LOG_REWRITES: "0",
  });

  assert.deepEqual(config, {
    ...DEFAULT_PROXY_CONFIG,
    host: "0.0.0.0",
    port: 18888,
    anthropicUpstreamBaseUrl: "https://example.test/anthropic",
    codexUpstreamBaseUrl: "https://example.test/v1",
    codexRoutePrefix: "/codex-api",
    targetModels: "a,b",
    codexTargetModels: "c,d",
    thinkingBudgetTokens: 123,
    reasoningEffort: "high",
    logRewrites: false,
  });
});

test("reports proxy urls and health shape", () => {
  const config = normalizeProxyConfig({ port: 9999 });

  assert.deepEqual(getProxyUrls(config), {
    baseUrl: "http://127.0.0.1:9999",
    healthUrl: "http://127.0.0.1:9999/__health",
    codexBaseUrl: "http://127.0.0.1:9999/codex/v1",
  });
  assert.deepEqual(getHealthInfo(config), {
    ok: true,
    upstreams: {
      anthropic: config.anthropicUpstreamBaseUrl,
      codex: config.codexUpstreamBaseUrl,
    },
    codexRoutePrefix: "/codex",
    targetModels: {
      anthropic: ["astron-code-latest", "xopglm52"],
      codex: ["astron-code-latest", "xopglm52", "gpt-5.5"],
    },
    thinkingBudgetTokens: 32000,
    reasoningEffort: "max",
  });
});

test("rejects invalid port and budget values", () => {
  assert.throws(() => normalizeProxyConfig({ port: 0 }), /PORT/);
  assert.throws(
    () => normalizeProxyConfig({ thinkingBudgetTokens: 0 }),
    /THINKING_BUDGET_TOKENS/,
  );
});
