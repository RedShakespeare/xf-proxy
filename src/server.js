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

const PORT = Number.parseInt(process.env.PORT ?? "8787", 10);
const HOST = process.env.HOST ?? "127.0.0.1";
const ANTHROPIC_UPSTREAM_BASE_URL =
  process.env.ANTHROPIC_UPSTREAM_BASE_URL ??
  process.env.UPSTREAM_BASE_URL ??
  "https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic";
const CODEX_UPSTREAM_BASE_URL =
  process.env.CODEX_UPSTREAM_BASE_URL ??
  "https://maas-coding-api.cn-huabei-1.xf-yun.com/v1";
const CODEX_ROUTE_PREFIX = normalizeRoutePrefix(
  process.env.CODEX_ROUTE_PREFIX ?? "/codex",
);
const TARGET_MODELS = parseTargetModels(process.env.TARGET_MODELS);
const CODEX_TARGET_MODELS = parseTargetModels(
  process.env.CODEX_TARGET_MODELS,
  DEFAULT_CODEX_TARGET_MODEL_NAMES,
);
const THINKING_BUDGET_TOKENS = Number.parseInt(
  process.env.THINKING_BUDGET_TOKENS ?? "32000",
  10,
);
const REASONING_EFFORT = process.env.REASONING_EFFORT ?? "max";
const LOG_REWRITES = process.env.LOG_REWRITES !== "0";

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/__health") {
      sendJson(res, 200, {
        ok: true,
        upstreams: {
          anthropic: ANTHROPIC_UPSTREAM_BASE_URL,
          codex: CODEX_UPSTREAM_BASE_URL,
        },
        codexRoutePrefix: CODEX_ROUTE_PREFIX,
        targetModels: {
          anthropic: [...TARGET_MODELS],
          codex: [...CODEX_TARGET_MODELS],
        },
        thinkingBudgetTokens: THINKING_BUDGET_TOKENS,
        reasoningEffort: REASONING_EFFORT,
      });
      return;
    }

    await proxyRequest(req, res);
  } catch (error) {
    console.error(error);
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

server.listen(PORT, HOST, () => {
  console.log(`xf-proxy listening on http://${HOST}:${PORT}`);
  console.log(`forwarding Anthropic requests to ${ANTHROPIC_UPSTREAM_BASE_URL}`);
  console.log(
    `forwarding Codex requests under ${CODEX_ROUTE_PREFIX} to ${CODEX_UPSTREAM_BASE_URL}`,
  );
});

async function proxyRequest(req, res) {
  const route = selectProxyRoute(req.url, {
    anthropicUpstreamBaseUrl: ANTHROPIC_UPSTREAM_BASE_URL,
    codexUpstreamBaseUrl: CODEX_UPSTREAM_BASE_URL,
    codexRoutePrefix: CODEX_ROUTE_PREFIX,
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
    const result = rewriteRequestBody(route.name, parsed);

    if (result.changed) {
      requestBody = Buffer.from(JSON.stringify(result.body), "utf8");
      headers["content-length"] = String(requestBody.length);
      headers["content-type"] = "application/json";

      if (LOG_REWRITES) {
        console.log(`rewrote ${route.name} ${req.method} ${req.url}`);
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

function rewriteRequestBody(routeName, body) {
  if (routeName === "codex") {
    return rewriteCodexBody(body, {
      targetModels: CODEX_TARGET_MODELS,
      budgetTokens: THINKING_BUDGET_TOKENS,
      reasoningEffort: REASONING_EFFORT,
    });
  }

  return rewriteClaudeCodeBody(body, {
    targetModels: TARGET_MODELS,
    budgetTokens: THINKING_BUDGET_TOKENS,
    reasoningEffort: REASONING_EFFORT,
  });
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
