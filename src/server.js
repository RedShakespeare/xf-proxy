import { getConfigFromEnv, startProxy } from "./proxy-service.js";

try {
  const proxy = await startProxy(getConfigFromEnv(), { logger: console });

  console.log(`xf-proxy listening on ${proxy.urls.baseUrl}`);
  console.log(
    `forwarding Anthropic requests to ${proxy.config.anthropicUpstreamBaseUrl}`,
  );
  console.log(
    `forwarding Codex requests under ${proxy.config.codexRoutePrefix} to ${proxy.config.codexUpstreamBaseUrl}`,
  );
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
