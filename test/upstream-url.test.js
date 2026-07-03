import assert from "node:assert/strict";
import test from "node:test";
import { buildUpstreamUrl } from "../src/upstream-url.js";

test("preserves upstream base path when forwarding origin-form request urls", () => {
  const url = buildUpstreamUrl(
    "/v1/messages?anthropic-version=2023-06-01",
    "https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic",
  );

  assert.equal(
    url.href,
    "https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic/v1/messages?anthropic-version=2023-06-01",
  );
});

test("preserves upstream base path when forwarding absolute-form request urls", () => {
  const url = buildUpstreamUrl(
    "http://127.0.0.1:8787/v1/messages",
    "https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic/",
  );

  assert.equal(
    url.href,
    "https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic/v1/messages",
  );
});

test("works with origin-only upstream urls", () => {
  const url = buildUpstreamUrl(
    "/v1/messages",
    "https://api.anthropic.com",
  );

  assert.equal(url.href, "https://api.anthropic.com/v1/messages");
});

test("strips route prefixes and avoids duplicate upstream base paths", () => {
  const url = buildUpstreamUrl(
    "/codex/v1/responses?stream=true",
    "https://maas-coding-api.cn-huabei-1.xf-yun.com/v1",
    {
      stripPrefix: "/codex",
      dedupeBasePath: true,
    },
  );

  assert.equal(
    url.href,
    "https://maas-coding-api.cn-huabei-1.xf-yun.com/v1/responses?stream=true",
  );
});

test("deduplicates upstream base paths without a route prefix", () => {
  const url = buildUpstreamUrl(
    "/v1/responses",
    "https://maas-coding-api.cn-huabei-1.xf-yun.com/v1",
    { dedupeBasePath: true },
  );

  assert.equal(
    url.href,
    "https://maas-coding-api.cn-huabei-1.xf-yun.com/v1/responses",
  );
});
