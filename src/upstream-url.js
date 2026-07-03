export function buildUpstreamUrl(requestUrl = "/", upstreamBaseUrl, options = {}) {
  const upstreamUrl = new URL(upstreamBaseUrl);
  const incomingUrl = parseIncomingUrl(requestUrl);
  let requestPath = incomingUrl.pathname;

  requestPath = stripPathPrefix(requestPath, options.stripPrefix);
  if (options.dedupeBasePath) {
    requestPath = stripPathPrefix(requestPath, upstreamUrl.pathname);
  }

  upstreamUrl.pathname = joinPaths(upstreamUrl.pathname, requestPath);
  upstreamUrl.search = incomingUrl.search;
  upstreamUrl.hash = "";

  return upstreamUrl;
}

export function getIncomingPath(requestUrl = "/") {
  return parseIncomingUrl(requestUrl).pathname;
}

export function stripPathPrefix(path, prefix) {
  const normalizedPrefix = normalizePathPrefix(prefix);

  if (!normalizedPrefix || normalizedPrefix === "/") {
    return path;
  }

  if (path === normalizedPrefix) {
    return "/";
  }

  if (path.startsWith(`${normalizedPrefix}/`)) {
    return path.slice(normalizedPrefix.length) || "/";
  }

  return path;
}

function parseIncomingUrl(requestUrl) {
  if (
    requestUrl.startsWith("http://") ||
    requestUrl.startsWith("https://")
  ) {
    return new URL(requestUrl);
  }

  return new URL(requestUrl, "http://proxy.local");
}

function joinPaths(basePath, requestPath) {
  const normalizedBase = basePath.endsWith("/")
    ? basePath.slice(0, -1)
    : basePath;
  const normalizedRequest = requestPath.startsWith("/")
    ? requestPath
    : `/${requestPath}`;

  if (normalizedBase === "" || normalizedBase === "/") {
    return normalizedRequest;
  }

  return `${normalizedBase}${normalizedRequest}`;
}

function normalizePathPrefix(prefix) {
  if (!prefix) {
    return "";
  }

  const withLeadingSlash = prefix.startsWith("/") ? prefix : `/${prefix}`;
  return withLeadingSlash.endsWith("/") && withLeadingSlash !== "/"
    ? withLeadingSlash.slice(0, -1)
    : withLeadingSlash;
}
