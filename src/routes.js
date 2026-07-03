import { getIncomingPath } from "./upstream-url.js";

export function selectProxyRoute(requestUrl, config) {
  const path = getIncomingPath(requestUrl);
  const codexRoutePrefix = normalizeRoutePrefix(config.codexRoutePrefix);

  if (matchesPathPrefix(path, codexRoutePrefix) || isCodexApiPath(path)) {
    return {
      name: "codex",
      upstreamBaseUrl: config.codexUpstreamBaseUrl,
      stripPrefix: matchesPathPrefix(path, codexRoutePrefix)
        ? codexRoutePrefix
        : "",
      dedupeBasePath: true,
    };
  }

  return {
    name: "anthropic",
    upstreamBaseUrl: config.anthropicUpstreamBaseUrl,
    stripPrefix: "",
    dedupeBasePath: false,
  };
}

export function normalizeRoutePrefix(prefix) {
  if (!prefix) {
    return "/codex";
  }

  const withLeadingSlash = prefix.startsWith("/") ? prefix : `/${prefix}`;
  return withLeadingSlash.endsWith("/") && withLeadingSlash !== "/"
    ? withLeadingSlash.slice(0, -1)
    : withLeadingSlash;
}

function isCodexApiPath(path) {
  const pathWithoutVersion = stripVersionPrefix(path);

  return (
    pathWithoutVersion === "/responses" ||
    pathWithoutVersion.startsWith("/responses/") ||
    pathWithoutVersion === "/chat/completions" ||
    pathWithoutVersion.startsWith("/chat/completions/")
  );
}

function stripVersionPrefix(path) {
  if (path === "/v1") {
    return "/";
  }

  if (path.startsWith("/v1/")) {
    return path.slice("/v1".length);
  }

  return path;
}

function matchesPathPrefix(path, prefix) {
  return path === prefix || path.startsWith(`${prefix}/`);
}
