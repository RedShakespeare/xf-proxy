#!/usr/bin/env bash
set -euo pipefail

SERVICE_NAME="xf-proxy"
DEFAULT_HOST="127.0.0.1"
DEFAULT_PORT="8787"
DEFAULT_ANTHROPIC_UPSTREAM="https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic"
DEFAULT_CODEX_UPSTREAM="https://maas-coding-api.cn-huabei-1.xf-yun.com/v1"
DEFAULT_CODEX_ROUTE_PREFIX="/codex"
DEFAULT_TARGET_MODELS="astron-code-latest,xopglm52"
DEFAULT_CODEX_TARGET_MODELS="astron-code-latest,xopglm52,gpt-5.5"
DEFAULT_THINKING_BUDGET_TOKENS="32000"
DEFAULT_REASONING_EFFORT="max"
DEFAULT_LOG_REWRITES="1"

ASSUME_DEFAULTS=0
DRY_RUN=0
NO_START=0

usage() {
  cat <<'EOF'
Usage: bash scripts/install-service.sh [options]

Installs xf-proxy as a systemd user service.

Options:
  --yes       Use defaults for prompts. Optional Claude/Codex config edits stay off.
  --dry-run   Print what would be installed without writing files or running systemctl.
  --no-start  Install files but do not enable or start the service.
  -h, --help  Show this help.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --yes)
      ASSUME_DEFAULTS=1
      ;;
    --dry-run)
      DRY_RUN=1
      ;;
    --no-start)
      NO_START=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
  shift
done

if [[ ! -t 0 ]]; then
  ASSUME_DEFAULTS=1
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
SERVER_JS="${REPO_ROOT}/src/server.js"
CONFIG_HOME="${XDG_CONFIG_HOME:-${HOME}/.config}"
CONFIG_DIR="${CONFIG_HOME}/xf-proxy"
ENV_FILE="${CONFIG_DIR}/xf-proxy.env"
UNIT_DIR="${CONFIG_HOME}/systemd/user"
UNIT_FILE="${UNIT_DIR}/${SERVICE_NAME}.service"
NODE_BIN="$(command -v node || true)"

die() {
  echo "error: $*" >&2
  exit 1
}

info() {
  echo "==> $*"
}

prompt_value() {
  local var_name="$1"
  local label="$2"
  local default_value="$3"
  local value

  if [[ "${ASSUME_DEFAULTS}" == "1" ]]; then
    printf -v "${var_name}" '%s' "${default_value}"
    return
  fi

  read -r -p "${label} [${default_value}]: " value
  value="${value:-${default_value}}"
  printf -v "${var_name}" '%s' "${value}"
}

prompt_yes_no() {
  local var_name="$1"
  local label="$2"
  local default_value="$3"
  local suffix
  local value

  if [[ "${ASSUME_DEFAULTS}" == "1" ]]; then
    printf -v "${var_name}" '%s' "${default_value}"
    return
  fi

  case "${default_value}" in
    y|Y) suffix="Y/n" ;;
    n|N) suffix="y/N" ;;
    *) die "invalid yes/no default: ${default_value}" ;;
  esac

  while true; do
    read -r -p "${label} [${suffix}]: " value
    value="${value:-${default_value}}"
    case "${value}" in
      y|Y|yes|YES)
        printf -v "${var_name}" '%s' "y"
        return
        ;;
      n|N|no|NO)
        printf -v "${var_name}" '%s' "n"
        return
        ;;
      *)
        echo "Please answer y or n."
        ;;
    esac
  done
}

backup_file() {
  local path="$1"
  local stamp

  [[ -f "${path}" ]] || return 0
  stamp="$(date -u +%Y%m%d%H%M%S)"
  cp -- "${path}" "${path}.bak-${stamp}"
}

validate_no_newline() {
  local name="$1"
  local value="$2"

  [[ "${value}" != *$'\n'* ]] || die "${name} cannot contain newlines"
}

normalize_route_prefix() {
  local prefix="$1"

  if [[ -z "${prefix}" ]]; then
    echo ""
    return
  fi

  [[ "${prefix}" == /* ]] || prefix="/${prefix}"
  if [[ "${prefix}" != "/" && "${prefix}" == */ ]]; then
    prefix="${prefix%/}"
  fi

  echo "${prefix}"
}

join_url_path() {
  local base_url="$1"
  local path="$2"

  if [[ -z "${path}" || "${path}" == "/" ]]; then
    echo "${base_url}"
    return
  fi

  echo "${base_url%/}/${path#/}"
}

write_env_content() {
  cat <<EOF
HOST=${HOST}
PORT=${PORT}
ANTHROPIC_UPSTREAM_BASE_URL=${ANTHROPIC_UPSTREAM_BASE_URL}
CODEX_UPSTREAM_BASE_URL=${CODEX_UPSTREAM_BASE_URL}
CODEX_ROUTE_PREFIX=${CODEX_ROUTE_PREFIX}
TARGET_MODELS=${TARGET_MODELS}
CODEX_TARGET_MODELS=${CODEX_TARGET_MODELS}
THINKING_BUDGET_TOKENS=${THINKING_BUDGET_TOKENS}
REASONING_EFFORT=${REASONING_EFFORT}
LOG_REWRITES=${LOG_REWRITES}
EOF
}

write_unit_content() {
  cat <<EOF
[Unit]
Description=xf-proxy request rewrite proxy
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${REPO_ROOT}
ExecStart=${NODE_BIN} ${SERVER_JS}
EnvironmentFile=${ENV_FILE}
Restart=always
RestartSec=2

[Install]
WantedBy=default.target
EOF
}

install_file() {
  local path="$1"
  local mode="$2"
  local tmp

  tmp="$(mktemp)"
  cat > "${tmp}"

  if [[ "${DRY_RUN}" == "1" ]]; then
    echo "--- ${path} (${mode}) ---"
    cat -- "${tmp}"
    rm -f -- "${tmp}"
    return
  fi

  mkdir -p -- "$(dirname -- "${path}")"
  backup_file "${path}"
  install -m "${mode}" -- "${tmp}" "${path}"
  rm -f -- "${tmp}"
}

configure_claude_settings() {
  local settings_dir="${HOME}/.claude"
  local settings_path="${settings_dir}/settings.json"

  if [[ "${DRY_RUN}" == "1" ]]; then
    echo "Would set ${settings_path}: env.ANTHROPIC_BASE_URL=${PROXY_BASE_URL}"
    return
  fi

  mkdir -p -- "${settings_dir}"
  backup_file "${settings_path}"
  "${NODE_BIN}" - "${settings_path}" "${PROXY_BASE_URL}" <<'NODE'
const fs = require("node:fs");

const [, , settingsPath, proxyBaseUrl] = process.argv;
let settings = {};

if (fs.existsSync(settingsPath)) {
  const text = fs.readFileSync(settingsPath, "utf8").trim();
  settings = text ? JSON.parse(text) : {};
}

if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
  settings = {};
}
if (!settings.env || typeof settings.env !== "object" || Array.isArray(settings.env)) {
  settings.env = {};
}

settings.env.ANTHROPIC_BASE_URL = proxyBaseUrl;
fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
NODE
}

configure_codex_provider() {
  local codex_dir="${HOME}/.codex"
  local codex_config="${codex_dir}/config.toml"

  if [[ "${DRY_RUN}" == "1" ]]; then
    echo "Would set ${codex_config}: model_providers.${CODEX_PROVIDER_NAME}.base_url=${CODEX_LOCAL_BASE_URL}"
    return
  fi

  mkdir -p -- "${codex_dir}"
  backup_file "${codex_config}"
  "${NODE_BIN}" - "${codex_config}" "${CODEX_PROVIDER_NAME}" "${CODEX_LOCAL_BASE_URL}" "${CODEX_ENV_KEY}" <<'NODE'
const fs = require("node:fs");

const [, , configPath, providerName, baseUrl, envKey] = process.argv;

if (!/^[A-Za-z0-9_-]+$/.test(providerName)) {
  throw new Error(`Unsupported provider name: ${providerName}`);
}

const header = `[model_providers.${providerName}]`;
const sectionRe = new RegExp(
  `(^|\\n)(\\[model_providers\\.${escapeRegExp(providerName)}\\]\\n)([\\s\\S]*?)(?=\\n\\[|$)`,
);
let text = fs.existsSync(configPath) ? fs.readFileSync(configPath, "utf8") : "";

if (text && !text.endsWith("\n")) {
  text += "\n";
}

const providerSection = [
  `name = ${tomlString(providerName)}`,
  `base_url = ${tomlString(baseUrl)}`,
  `wire_api = "responses"`,
  `env_key = ${tomlString(envKey)}`,
  `requires_openai_auth = false`,
  "",
].join("\n");

if (sectionRe.test(text)) {
  text = text.replace(sectionRe, (_match, leadingNewline, sectionHeader, sectionBody) => {
    let body = sectionBody;
    body = body.replace(/^require_openai_auth\s*=.*\n?/m, "");
    body = setTomlString(body, "name", providerName);
    body = setTomlString(body, "base_url", baseUrl);
    body = setTomlString(body, "wire_api", "responses");
    body = setTomlString(body, "env_key", envKey);
    body = setTomlBool(body, "requires_openai_auth", false);
    return `${leadingNewline}${sectionHeader}${body}`;
  });
} else {
  text += `${text ? "\n" : ""}${header}\n${providerSection}`;
}

fs.writeFileSync(configPath, text);

function setTomlString(section, key, value) {
  return setTomlLine(section, key, `${key} = ${tomlString(value)}`);
}

function setTomlBool(section, key, value) {
  return setTomlLine(section, key, `${key} = ${value ? "true" : "false"}`);
}

function setTomlLine(section, key, line) {
  const lineRe = new RegExp(`^${escapeRegExp(key)}\\s*=.*$`, "m");
  if (lineRe.test(section)) {
    return section.replace(lineRe, line);
  }

  return `${section.replace(/\s*$/, "\n")}${line}\n`;
}

function tomlString(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
NODE
}

[[ -f "${SERVER_JS}" ]] || die "Cannot find ${SERVER_JS}. Run this script from the xf-proxy repo."
[[ -n "${NODE_BIN}" ]] || die "node is required but was not found on PATH"

NODE_MAJOR="$("${NODE_BIN}" -e 'process.stdout.write(process.versions.node.split(".")[0])')"
if (( NODE_MAJOR < 20 )); then
  die "Node.js 20 or newer is required. Found: $("${NODE_BIN}" --version)"
fi

prompt_value HOST "Bind host" "${DEFAULT_HOST}"
prompt_value PORT "Bind port" "${DEFAULT_PORT}"
prompt_value ANTHROPIC_UPSTREAM_BASE_URL "Claude Code upstream URL" "${DEFAULT_ANTHROPIC_UPSTREAM}"
prompt_value CODEX_UPSTREAM_BASE_URL "Codex Xunfei upstream URL" "${DEFAULT_CODEX_UPSTREAM}"
prompt_value CODEX_ROUTE_PREFIX "Local Codex route prefix" "${DEFAULT_CODEX_ROUTE_PREFIX}"
prompt_value TARGET_MODELS "Claude Code rewrite target models" "${DEFAULT_TARGET_MODELS}"
prompt_value CODEX_TARGET_MODELS "Codex rewrite target models" "${DEFAULT_CODEX_TARGET_MODELS}"
prompt_value THINKING_BUDGET_TOKENS "Thinking budget tokens" "${DEFAULT_THINKING_BUDGET_TOKENS}"
prompt_value REASONING_EFFORT "Reasoning effort" "${DEFAULT_REASONING_EFFORT}"
prompt_value LOG_REWRITES "Log rewritten requests, 1 or 0" "${DEFAULT_LOG_REWRITES}"

CODEX_ROUTE_PREFIX="$(normalize_route_prefix "${CODEX_ROUTE_PREFIX}")"
PROXY_BASE_URL="http://${HOST}:${PORT}"
CODEX_LOCAL_BASE_URL="$(join_url_path "${PROXY_BASE_URL}" "${CODEX_ROUTE_PREFIX}")"
CODEX_LOCAL_BASE_URL="$(join_url_path "${CODEX_LOCAL_BASE_URL}" "/v1")"

prompt_yes_no UPDATE_CLAUDE "Update ~/.claude/settings.json to use ${PROXY_BASE_URL}" "n"
prompt_yes_no UPDATE_CODEX "Update ~/.codex/config.toml xunfei provider to use ${CODEX_LOCAL_BASE_URL}" "n"

if [[ "${UPDATE_CODEX}" == "y" ]]; then
  prompt_value CODEX_PROVIDER_NAME "Codex provider name" "xunfei"
  prompt_value CODEX_ENV_KEY "Codex provider env key" "XF_API_KEY"
else
  CODEX_PROVIDER_NAME="xunfei"
  CODEX_ENV_KEY="XF_API_KEY"
fi

for pair in \
  "HOST:${HOST}" \
  "PORT:${PORT}" \
  "ANTHROPIC_UPSTREAM_BASE_URL:${ANTHROPIC_UPSTREAM_BASE_URL}" \
  "CODEX_UPSTREAM_BASE_URL:${CODEX_UPSTREAM_BASE_URL}" \
  "CODEX_ROUTE_PREFIX:${CODEX_ROUTE_PREFIX}" \
  "TARGET_MODELS:${TARGET_MODELS}" \
  "CODEX_TARGET_MODELS:${CODEX_TARGET_MODELS}" \
  "THINKING_BUDGET_TOKENS:${THINKING_BUDGET_TOKENS}" \
  "REASONING_EFFORT:${REASONING_EFFORT}" \
  "LOG_REWRITES:${LOG_REWRITES}"; do
  validate_no_newline "${pair%%:*}" "${pair#*:}"
done

info "Installing ${SERVICE_NAME} from ${REPO_ROOT}"
write_env_content | install_file "${ENV_FILE}" "0600"
write_unit_content | install_file "${UNIT_FILE}" "0644"

if [[ "${UPDATE_CLAUDE}" == "y" ]]; then
  configure_claude_settings
fi

if [[ "${UPDATE_CODEX}" == "y" ]]; then
  configure_codex_provider
fi

if [[ "${DRY_RUN}" == "1" ]]; then
  info "Dry run complete. No files were written."
  exit 0
fi

info "Installed:"
echo "  ${ENV_FILE}"
echo "  ${UNIT_FILE}"

if ! command -v systemctl >/dev/null 2>&1; then
  echo "systemctl was not found. Install/start the user service manually on this system."
  exit 0
fi

if ! systemctl --user show-environment >/dev/null 2>&1; then
  echo "Could not contact the systemd user manager."
  echo "The files are installed. Try from a login shell:"
  echo "  systemctl --user daemon-reload"
  echo "  systemctl --user enable --now ${SERVICE_NAME}.service"
  exit 0
fi

systemctl --user daemon-reload

if [[ "${NO_START}" == "1" ]]; then
  echo "Service files installed. Start later with:"
  echo "  systemctl --user enable --now ${SERVICE_NAME}.service"
  exit 0
fi

systemctl --user enable --now "${SERVICE_NAME}.service"
systemctl --user --no-pager --full status "${SERVICE_NAME}.service" || true

echo
echo "Health check:"
echo "  curl -s ${PROXY_BASE_URL}/__health"
echo
echo "Logs:"
echo "  journalctl --user -u ${SERVICE_NAME}.service -f"
