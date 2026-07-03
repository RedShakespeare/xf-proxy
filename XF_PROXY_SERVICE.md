# xf-proxy Local Service Notes

This project runs a local HTTP proxy for Claude Code-compatible requests.

The proxy listens locally, rewrites selected JSON request bodies, then forwards the request to the Xunfei MAAS Anthropic-compatible endpoint.

## Current Service

- Local URL: `http://127.0.0.1:8787`
- Health endpoint: `http://127.0.0.1:8787/__health`
- Upstream URL: `https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic`
- systemd user service: `xf-proxy.service`
- Installed unit file: `/home/sil/.config/systemd/user/xf-proxy.service`
- Project unit source: `systemd/xf-proxy.service`

## Request Rewrite Rules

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

Authorization and provider headers are forwarded as-is.

## Claude Code Setup

Set Claude Code's base URL to the local proxy:

```sh
export ANTHROPIC_BASE_URL=http://127.0.0.1:8787
```

Keep your usual API authentication environment variables unchanged.

## systemd User Service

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

The service currently uses:

```ini
WorkingDirectory=/home/sil/xf-proxy
ExecStart=/usr/bin/node /home/sil/xf-proxy/src/server.js
Environment=HOST=127.0.0.1
Environment=PORT=8787
Environment=UPSTREAM_BASE_URL=https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic
Environment=TARGET_MODELS=astron-code-latest,xopglm52
Environment=THINKING_BUDGET_TOKENS=32000
Environment=LOG_REWRITES=1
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
  "upstreamBaseUrl": "https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic",
  "targetModels": ["astron-code-latest", "xopglm52"],
  "thinkingBudgetTokens": 32000
}
```

## Local Development

Run in the foreground:

```sh
npm start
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
- `test/rewrite.test.js`: rewrite rule tests
- `test/upstream-url.test.js`: upstream forwarding path tests
- `systemd/xf-proxy.service`: source copy of the systemd user service unit
- `README.md`: basic project overview
