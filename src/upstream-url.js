export function buildUpstreamUrl(requestUrl = "/", upstreamBaseUrl) {
  const upstreamUrl = new URL(upstreamBaseUrl);
  const incomingUrl = parseIncomingUrl(requestUrl);

  upstreamUrl.pathname = joinPaths(upstreamUrl.pathname, incomingUrl.pathname);
  upstreamUrl.search = incomingUrl.search;
  upstreamUrl.hash = "";

  return upstreamUrl;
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
