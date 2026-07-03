import assert from "node:assert/strict";
import test from "node:test";
import { selectProxyRoute } from "../src/routes.js";

const config = {
  anthropicUpstreamBaseUrl:
    "https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic",
  codexUpstreamBaseUrl: "https://maas-coding-api.cn-huabei-1.xf-yun.com/v1",
  codexRoutePrefix: "/codex",
};

test("routes explicit /codex requests to Codex upstream", () => {
  const route = selectProxyRoute("/codex/v1/responses", config);

  assert.equal(route.name, "codex");
  assert.equal(route.stripPrefix, "/codex");
  assert.equal(route.dedupeBasePath, true);
});

test("routes Responses API requests to Codex upstream without requiring prefix", () => {
  const route = selectProxyRoute("/v1/responses", config);

  assert.equal(route.name, "codex");
  assert.equal(route.stripPrefix, "");
  assert.equal(route.dedupeBasePath, true);
});

test("keeps Anthropic messages requests on the Anthropic upstream", () => {
  const route = selectProxyRoute("/v1/messages", config);

  assert.equal(route.name, "anthropic");
  assert.equal(route.upstreamBaseUrl, config.anthropicUpstreamBaseUrl);
});
