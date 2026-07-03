# xf-proxy

Local HTTP proxy that rewrites Claude Code-compatible JSON request bodies before forwarding them upstream.

For requests whose `model` or `Model` is `astron-code-latest` or `xopglm52`, the proxy applies these body changes:

```json
{
  "thinking": { "type": "enabled", "budget_tokens": 32000 },
  "options": { "enable_thinking": true },
  "reasoning_effort": "max"
}
```

Existing `options` fields are preserved.

## Run

```sh
npm start
```

By default the proxy listens at `http://127.0.0.1:8787` and forwards to `https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic`.

Useful environment variables:

```sh
PORT=8787
HOST=127.0.0.1
UPSTREAM_BASE_URL=https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic
TARGET_MODELS=astron-code-latest,xopglm52
THINKING_BUDGET_TOKENS=32000
LOG_REWRITES=1
```

## Claude Code

Point Claude Code at the proxy instead of the upstream API:

```sh
export ANTHROPIC_BASE_URL=http://127.0.0.1:8787
```

Keep your usual Anthropic/API-provider auth environment variables unchanged. The proxy forwards authorization and provider headers as-is.

## Health Check

```sh
curl http://127.0.0.1:8787/__health
```

## Tests

```sh
npm test
```
