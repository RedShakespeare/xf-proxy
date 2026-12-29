# xf-proxy

Local HTTP proxy that rewrites Claude Code-compatible and Codex-compatible JSON request bodies before forwarding them upstream.

For Claude Code requests whose `model` or `Model` is `astron-code-latest` or `xopglm52`, the proxy applies these body changes:

```json
{
  "thinking": { "type": "enabled", "budget_tokens": 32000 },
  "options": { "enable_thinking": true },
  "reasoning_effort": "max"
}
```

Existing `options` fields are preserved.

For Codex requests routed through `/codex`, the proxy forwards to the Xunfei provider URL from `~/.codex/config.toml`:

```text
https://maas-coding-api.cn-huabei-1.xf-yun.com/v1
```

Codex rewrites apply to `astron-code-latest`, `xopglm52`, and the current local Codex model `gpt-5.5`. The proxy applies the same thinking fields and also sets the Responses API native field:

```json
{
  "reasoning": { "effort": "max" }
}
```

## Run

```sh
npm start
```

By default the proxy listens at `http://127.0.0.1:8787`.

Claude Code requests forward to:

```text
https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic
```

Codex requests under `/codex` forward to:

```text
https://maas-coding-api.cn-huabei-1.xf-yun.com/v1
```

Useful environment variables:

```sh
PORT=8787
HOST=127.0.0.1
ANTHROPIC_UPSTREAM_BASE_URL=https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic
CODEX_UPSTREAM_BASE_URL=https://maas-coding-api.cn-huabei-1.xf-yun.com/v1
CODEX_ROUTE_PREFIX=/codex
TARGET_MODELS=astron-code-latest,xopglm52
CODEX_TARGET_MODELS=astron-code-latest,xopglm52,gpt-5.5
THINKING_BUDGET_TOKENS=32000
REASONING_EFFORT=max
LOG_REWRITES=1
```

## Desktop App

Run the GUI locally:

```sh
npm run app
```

Package a portable Windows x64 app:

```sh
npm run package:win
```

The portable app files are copied under `dist/`, with the executable at `dist/xf-proxy.exe`. It uses the Windows WebView2 runtime through Tauri, so the app stays small instead of bundling a full browser engine. It starts and stops the proxy internally, keeps its own settings file, and provides buttons for updating Claude and Codex client config files.

Packaging from Linux requires Rust, the `x86_64-pc-windows-gnu` Rust target, and the MinGW cross compiler:

```sh
rustup target add x86_64-pc-windows-gnu
```

## Install As A Background Service

Run the interactive installer:

```sh
bash scripts/install-service.sh
```

Or through npm:

```sh
npm run install-service
```

The installer:

- Prompts for host, port, upstream URLs, rewrite models, thinking budget, and reasoning effort.
- Writes runtime settings to `~/.config/xf-proxy/xf-proxy.env`.
- Generates `~/.config/systemd/user/xf-proxy.service` with the correct paths for the current checkout.
- Runs `systemctl --user daemon-reload` and starts/enables the service.
- Optionally updates `~/.claude/settings.json` and the Codex `xunfei` provider in `~/.codex/config.toml`.

Useful installer options:

```sh
bash scripts/install-service.sh --dry-run
bash scripts/install-service.sh --yes
bash scripts/install-service.sh --no-start
```

Manage the installed service:

```sh
systemctl --user status xf-proxy.service
systemctl --user restart xf-proxy.service
journalctl --user -u xf-proxy.service -f
```

## Claude Code

Point Claude Code at the proxy instead of the upstream API:

```sh
export ANTHROPIC_BASE_URL=http://127.0.0.1:8787
```

Keep your usual Anthropic/API-provider auth environment variables unchanged. The proxy forwards authorization and provider headers as-is.

## Codex

Point a Codex provider at the local proxy route:

```toml
[model_providers.xunfei]
base_url = "http://127.0.0.1:8787/codex/v1"
wire_api = "responses"
env_key = "XF_API_KEY"
requires_openai_auth = false
```

The proxy will forward Codex `POST /codex/v1/responses` requests to the Xunfei upstream `POST /v1/responses`.

## Health Check

```sh
curl http://127.0.0.1:8787/__health
```

## Tests

```sh
npm test
```

## License

[MIT-NC](LICENSE) allows non-commercial use, modification, and redistribution.
Commercial use requires prior written permission from the copyright holders.
This includes commercial products, paid services, and internal business use
by for-profit organizations.
