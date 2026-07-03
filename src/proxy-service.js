import http from "node:http";
import { Readable } from "node:stream";
import {
  DEFAULT_CODEX_TARGET_MODEL_NAMES,
  parseTargetModels,
  rewriteClaudeCodeBody,
  rewriteCodexBody,
} from "./rewrite.js";
import { normalizeRoutePrefix, selectProxyRoute } from "./routes.js";
import { buildUpstreamUrl } from "./upstream-url.js";

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

export const DEFAULT_PROXY_CONFIG = Object.freeze({
  host: "127.0.0.1",
  port: 8787,
  anthropicUpstreamBaseUrl:
    "https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic",
  codexUpstreamBaseUrl: "https://maas-coding-api.cn-huabei-1.xf-yun.com/v1",
  codexRoutePrefix: "/codex",
  targetModels: "astron-code-latest,xopglm52",
  codexTargetModels: DEFAULT_CODEX_TARGET_MODEL_NAMES.join(","),
  thinkingBudgetTokens: 32000,
  reasoningEffort: "max",
  logRewrites: true,
});

export function getConfigFromEnv(env = process.env) {
  return normalizeProxyConfig({
    host: env.HOST,
    port: env.PORT,
    anthropicUpstreamBaseUrl:
      env.ANTHROPIC_UPSTREAM_BASE_URL ?? env.UPSTREAM_BASE_URL,
    codexUpstreamBaseUrl: env.CODEX_UPSTREAM_BASE_URL,
    codexRoutePrefix: env.CODEX_ROUTE_PREFIX,
    targetModels: env.TARGET_MODELS,
    codexTargetModels: env.CODEX_TARGET_MODELS,
    thinkingBudgetTokens: env.THINKING_BUDGET_TOKENS,
    reasoningEffort: env.REASONING_EFFORT,
    logRewrites: env.LOG_REWRITES === undefined ? undefined : env.LOG_REWRITES !== "0",
  });
}

export function normalizeProxyConfig(input = {}) {
  const config = {
    ...DEFAULT_PROXY_CONFIG,
    ...removeUndefinedValues(input),
  };

  const port = Number.parseInt(config.port, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }

  const thinkingBudgetTokens = Number.parseInt(config.thinkingBudgetTokens, 10);
  if (!Number.isInteger(thinkingBudgetTokens) || thinkingBudgetTokens < 1) {
    throw new Error("THINKING_BUDGET_TOKENS must be a positive integer");
  }

  return {
    host: String(config.host || DEFAULT_PROXY_CONFIG.host),
    port,
    anthropicUpstreamBaseUrl: validateUrl(
      config.anthropicUpstreamBaseUrl,
      "ANTHROPIC_UPSTREAM_BASE_URL",
    ),
    codexUpstreamBaseUrl: validateUrl(
      config.codexUpstreamBaseUrl,
      "CODEX_UPSTREAM_BASE_URL",
    ),
    codexRoutePrefix: normalizeRoutePrefix(config.codexRoutePrefix),
    targetModels: normalizeModelList(config.targetModels),
    codexTargetModels: normalizeModelList(config.codexTargetModels),
    thinkingBudgetTokens,
    reasoningEffort: String(config.reasoningEffort || "max"),
    logRewrites: Boolean(config.logRewrites),
  };
}

export function getProxyUrls(config) {
  const normalized = normalizeProxyConfig(config);
  const baseUrl = `http://${normalized.host}:${normalized.port}`;
  const codexBaseUrl = joinUrlPath(
    joinUrlPath(baseUrl, normalized.codexRoutePrefix),
    "/v1",
  );

  return {
    baseUrl,
    healthUrl: `${baseUrl}/__health`,
    codexBaseUrl,
  };
}

export function createProxyServer(config, options = {}) {
  const normalizedConfig = normalizeProxyConfig(config);
  const runtimeConfig = createRuntimeConfig(normalizedConfig);
  const logger = options.logger ?? console;

  return http.createServer(async (req, res) => {
    try {
      if (req.method === "GET" && req.url === "/__health") {
        sendJson(res, 200, getHealthInfo(runtimeConfig));
        return;
      }

      await proxyRequest(req, res, runtimeConfig, logger);
    } catch (error) {
      logger.error?.(error);
      if (!res.headersSent) {
        sendJson(res, 502, {
          error: "proxy_error",
          message: error instanceof Error ? error.message : String(error),
        });
      } else {
        res.destroy(error);
      }
    }
  });
}

export function startProxy(config, options = {}) {
  const normalizedConfig = normalizeProxyConfig(config);
  const server = createProxyServer(normalizedConfig, options);

  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve({
        server,
        config: normalizedConfig,
        urls: getProxyUrls(normalizedConfig),
        stop: () => stopProxy(server),
      });
    };

    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(normalizedConfig.port, normalizedConfig.host);
  });
}

export function stopProxy(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

export function getHealthInfo(config) {
  const runtimeConfig = config.targetModelSet ? config : createRuntimeConfig(config);

  return {
    ok: true,
    upstreams: {
      anthropic: runtimeConfig.anthropicUpstreamBaseUrl,
      codex: runtimeConfig.codexUpstreamBaseUrl,
    },
    codexRoutePrefix: runtimeConfig.codexRoutePrefix,
    targetModels: {
      anthropic: [...runtimeConfig.targetModelSet],
      codex: [...runtimeConfig.codexTargetModelSet],
    },
    thinkingBudgetTokens: runtimeConfig.thinkingBudgetTokens,
    reasoningEffort: runtimeConfig.reasoningEffort,
  };
}

async function proxyRequest(req, res, config, logger) {
  const route = selectProxyRoute(req.url, {
    anthropicUpstreamBaseUrl: config.anthropicUpstreamBaseUrl,
    codexUpstreamBaseUrl: config.codexUpstreamBaseUrl,
    codexRoutePrefix: config.codexRoutePrefix,
  });
  const upstreamUrl = buildUpstreamUrl(req.url, route.upstreamBaseUrl, {
    stripPrefix: route.stripPrefix,
    dedupeBasePath: route.dedupeBasePath,
  });
  const headers = filterHeaders(req.headers);
  const bodyBuffer = await readRequestBody(req);
  let requestBody = bodyBuffer.length > 0 ? bodyBuffer : undefined;

  if (canRewriteJson(req, bodyBuffer)) {
    const parsed = JSON.parse(bodyBuffer.toString("utf8"));
    const result = rewriteRequestBody(route.name, parsed, config);

    if (result.changed) {
      requestBody = Buffer.from(JSON.stringify(result.body), "utf8");
      headers["content-length"] = String(requestBody.length);
      headers["content-type"] = "application/json";

      if (config.logRewrites) {
        logger.info?.(`rewrote ${route.name} ${req.method} ${req.url}`);
      }
    }
  }

  if (requestBody === undefined) {
    delete headers["content-length"];
  }

  const upstreamResponse = await fetch(upstreamUrl, {
    method: req.method,
    headers,
    body: methodAllowsBody(req.method) ? requestBody : undefined,
    redirect: "manual",
  });

  res.writeHead(
    upstreamResponse.status,
    upstreamResponse.statusText,
    responseHeadersToObject(upstreamResponse.headers),
  );

  if (!upstreamResponse.body) {
    res.end();
    return;
  }

  Readable.fromWeb(upstreamResponse.body).pipe(res);
}

function rewriteRequestBody(routeName, body, config) {
  if (routeName === "codex") {
    return rewriteCodexBody(body, {
      targetModels: config.codexTargetModelSet,
      budgetTokens: config.thinkingBudgetTokens,
      reasoningEffort: config.reasoningEffort,
    });
  }

  return rewriteClaudeCodeBody(body, {
    targetModels: config.targetModelSet,
    budgetTokens: config.thinkingBudgetTokens,
    reasoningEffort: config.reasoningEffort,
  });
}

function createRuntimeConfig(config) {
  return {
    ...config,
    targetModelSet: parseTargetModels(config.targetModels),
    codexTargetModelSet: parseTargetModels(
      config.codexTargetModels,
      DEFAULT_CODEX_TARGET_MODEL_NAMES,
    ),
  };
}

function filterHeaders(headers) {
  const result = {};

  for (const [name, value] of Object.entries(headers)) {
    const lowerName = name.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lowerName) || value === undefined) {
      continue;
    }

    result[lowerName] = Array.isArray(value) ? value.join(", ") : value;
  }

  delete result.host;
  result["accept-encoding"] = "identity";
  return result;
}

function responseHeadersToObject(headers) {
  const result = {};

  for (const [name, value] of headers) {
    if (!HOP_BY_HOP_HEADERS.has(name.toLowerCase())) {
      result[name] = value;
    }
  }

  return result;
}

function canRewriteJson(req, bodyBuffer) {
  if (!methodAllowsBody(req.method) || bodyBuffer.length === 0) {
    return false;
  }

  const contentType = req.headers["content-type"] ?? "";
  const contentEncoding = req.headers["content-encoding"];

  return (
    String(contentType).toLowerCase().includes("application/json") &&
    (!contentEncoding || String(contentEncoding).toLowerCase() === "identity")
  );
}

function methodAllowsBody(method) {
  return !["GET", "HEAD"].includes(String(method).toUpperCase());
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];

    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(res, statusCode, body) {
  const payload = Buffer.from(JSON.stringify(body), "utf8");
  res.writeHead(statusCode, {
    "content-type": "application/json",
    "content-length": payload.length,
  });
  res.end(payload);
}

function validateUrl(value, name) {
  const text = String(value || "");
  try {
    return new URL(text).href.replace(/\/$/, "");
  } catch {
    throw new Error(`${name} must be a valid URL`);
  }
}

function normalizeModelList(value) {
  if (Array.isArray(value)) {
    return value.map((model) => String(model).trim()).filter(Boolean).join(",");
  }
  return String(value || "").split(",").map((model) => model.trim()).filter(Boolean).join(",");
}

function removeUndefinedValues(input) {
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  );
}

function joinUrlPath(baseUrl, path) {
  if (!path || path === "/") {
    return baseUrl;
  }

  return `${baseUrl.replace(/\/$/, "")}/${String(path).replace(/^\//, "")}`;
}
