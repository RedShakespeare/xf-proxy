# xf-proxy Local Service Notes

This project runs a local HTTP proxy for Claude Code-compatible requests.

The proxy listens locally, rewrites selected JSON request bodies, then forwards the request to the Xunfei MAAS Anthropic-compatible endpoint.

## Current Service

- Local URL: `http://127.0.0.1:8787`
- Health endpoint: `http://127.0.0.1:8787/__health`
- Anthropic upstream URL: `https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic`
- Codex upstream URL: `https://maas-coding-api.cn-huabei-1.xf-yun.com/v1`
- Codex local route prefix: `/codex`
- systemd user service: `xf-proxy.service`
- Installed unit file: `/home/sil/.config/systemd/user/xf-proxy.service`
- Installed environment file: `/home/sil/.config/xf-proxy/xf-proxy.env`
- Project unit source: `systemd/xf-proxy.service`
- Interactive installer: `scripts/install-service.sh`

## Claude Code Request Rewrite Rules

The proxy rewrites request bodies only when `model` or `Model` is one of:

- `astron-code-latest`
- `xopglm52`

For matching requests, it applies these fields:

```json
{
  "thinking": {
    "type": "enabled",
    "budget_tokens": 32000
  },
  "options": {
    "enable_thinking": true
  },
  "reasoning_effort": "max"
}
```

Existing fields under `options` are preserved.

## Codex Request Rewrite Rules

The local Codex config at `/home/sil/.codex/config.toml` has a `xunfei` provider configured to use the proxy:

```toml
base_url = "http://127.0.0.1:8787/codex/v1"
wire_api = "responses"
env_key = "XF_API_KEY"
requires_openai_auth = false
```

The proxy forwards that route to the direct Xunfei upstream from the original config:

```text
https://maas-coding-api.cn-huabei-1.xf-yun.com/v1
```

Codex rewrite target models are:

- `astron-code-latest`
- `xopglm52`
- `gpt-5.5`

For matching Codex requests, the proxy applies the same fields as the Claude Code rewrite and also sets:

```json
{
  "reasoning": {
    "effort": "max"
  }
}
```

## Forwarding Behavior

Incoming Claude Code paths are appended to the upstream base path.

Example:

```text
http://127.0.0.1:8787/v1/messages
```

forwards to:

```text
https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic/v1/messages
```

Codex example:

```text
http://127.0.0.1:8787/codex/v1/responses
```

forwards to:

```text
https://maas-coding-api.cn-huabei-1.xf-yun.com/v1/responses
```

Authorization and provider headers are forwarded as-is.

## Claude Code Setup

Set Claude Code's base URL to the local proxy:

```sh
export ANTHROPIC_BASE_URL=http://127.0.0.1:8787
```

Keep your usual API authentication environment variables unchanged.

## systemd User Service

The recommended installation path is the interactive installer:

```sh
bash scripts/install-service.sh
```

The installer prompts for local bind settings, upstream URLs, target models, budget settings, and optional Claude Code/Codex config updates. It writes:

```text
~/.config/xf-proxy/xf-proxy.env
~/.config/systemd/user/xf-proxy.service
```

Then it runs:

```sh
systemctl --user daemon-reload
systemctl --user enable --now xf-proxy.service
```

Non-interactive and preview modes:

```sh
bash scripts/install-service.sh --yes
bash scripts/install-service.sh --dry-run
bash scripts/install-service.sh --no-start
```

The service is installed as a user service and enabled to start automatically for the user session.

Start:

```sh
systemctl --user start xf-proxy.service
```

Stop:

```sh
systemctl --user stop xf-proxy.service
```

Restart:

```sh
systemctl --user restart xf-proxy.service
```

Check status:

```sh
systemctl --user status xf-proxy.service
```

Follow logs:

```sh
journalctl --user -u xf-proxy.service -f
```

Reload the unit after editing it:

```sh
systemctl --user daemon-reload
systemctl --user restart xf-proxy.service
```

## Service Configuration

The installer stores runtime settings in:

```text
~/.config/xf-proxy/xf-proxy.env
```

Expected environment file content:

```ini
HOST=127.0.0.1
PORT=8787
ANTHROPIC_UPSTREAM_BASE_URL=https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic
CODEX_UPSTREAM_BASE_URL=https://maas-coding-api.cn-huabei-1.xf-yun.com/v1
CODEX_ROUTE_PREFIX=/codex
TARGET_MODELS=astron-code-latest,xopglm52
CODEX_TARGET_MODELS=astron-code-latest,xopglm52,gpt-5.5
THINKING_BUDGET_TOKENS=32000
REASONING_EFFORT=max
LOG_REWRITES=1
```

The generated user service has this shape:

```ini
WorkingDirectory=/home/sil/xf-proxy
ExecStart=/usr/bin/node /home/sil/xf-proxy/src/server.js
EnvironmentFile=/home/sil/.config/xf-proxy/xf-proxy.env
```

## Health Check

Run:

```sh
curl -s http://127.0.0.1:8787/__health
```

Expected shape:

```json
{
  "ok": true,
  "upstreams": {
    "anthropic": "https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic",
    "codex": "https://maas-coding-api.cn-huabei-1.xf-yun.com/v1"
  },
  "codexRoutePrefix": "/codex",
  "targetModels": {
    "anthropic": ["astron-code-latest", "xopglm52"],
    "codex": ["astron-code-latest", "xopglm52", "gpt-5.5"]
  },
  "thinkingBudgetTokens": 32000,
  "reasoningEffort": "max"
}
```

## Local Development

Run in the foreground:

```sh
npm start
```

Run the desktop app:

```sh
npm run app
```

Package the Windows desktop app:

```sh
npm run package:win
```

Run tests:

```sh
npm test
```

Syntax check:

```sh
node --check src/server.js
```

## Important Files

- `src/server.js`: HTTP proxy server
- `src/rewrite.js`: conditional request body rewrite logic
- `src/upstream-url.js`: upstream URL/path joining logic
- `src/routes.js`: Anthropic vs Codex route selection
- `test/rewrite.test.js`: rewrite rule tests
- `test/upstream-url.test.js`: upstream forwarding path tests
- `scripts/install-service.sh`: interactive Linux user-service installer
- `systemd/xf-proxy.service`: source copy of the systemd user service unit
- `README.md`: basic project overview
