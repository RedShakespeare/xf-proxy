#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use axum::{
    body::{to_bytes, Body},
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, Request, Response, StatusCode},
    response::IntoResponse,
    routing::any,
    Router,
};
use bytes::Bytes;
use futures_util::TryStreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Emitter, Manager, State as TauriState, WebviewWindow};
use tokio::sync::oneshot;

const MAX_LOGS: usize = 500;
const REQUEST_BODY_LIMIT: usize = 50 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProxyConfig {
    host: String,
    port: u16,
    anthropic_upstream_base_url: String,
    codex_upstream_base_url: String,
    codex_route_prefix: String,
    target_models: String,
    codex_target_models: String,
    thinking_budget_tokens: u32,
    reasoning_effort: String,
    log_rewrites: bool,
}

impl Default for ProxyConfig {
    fn default() -> Self {
        Self {
            host: "127.0.0.1".to_string(),
            port: 8787,
            anthropic_upstream_base_url: "https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic"
                .to_string(),
            codex_upstream_base_url: "https://maas-coding-api.cn-huabei-1.xf-yun.com/v1"
                .to_string(),
            codex_route_prefix: "/codex".to_string(),
            target_models: "astron-code-latest,xopglm52".to_string(),
            codex_target_models: "astron-code-latest,xopglm52,gpt-5.5".to_string(),
            thinking_budget_tokens: 32000,
            reasoning_effort: "max".to_string(),
            log_rewrites: true,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProxyUrls {
    base_url: String,
    health_url: String,
    codex_base_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct HealthInfo {
    ok: bool,
    upstreams: Upstreams,
    codex_route_prefix: String,
    target_models: TargetModels,
    thinking_budget_tokens: u32,
    reasoning_effort: String,
}

#[derive(Debug, Clone, Serialize)]
struct Upstreams {
    anthropic: String,
    codex: String,
}

#[derive(Debug, Clone, Serialize)]
struct TargetModels {
    anthropic: Vec<String>,
    codex: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
struct LogEntry {
    level: String,
    message: String,
    time: String,
}

#[derive(Debug, Clone, Serialize)]
struct AppStateSnapshot {
    status: String,
    error: Option<String>,
    config: ProxyConfig,
    urls: ProxyUrls,
    health: HealthInfo,
    log_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ClientPaths {
    claude: String,
    codex: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WriteResult {
    path: String,
    backup_path: Option<String>,
}

struct ProxyHandle {
    shutdown: Option<oneshot::Sender<()>>,
}

struct ManagedState {
    config_path: PathBuf,
    config: Mutex<ProxyConfig>,
    status: Mutex<String>,
    error: Mutex<Option<String>>,
    logs: Mutex<Vec<LogEntry>>,
    proxy: Mutex<Option<ProxyHandle>>,
    client: Client,
}

#[derive(Clone)]
struct ProxyRuntime {
    app: tauri::AppHandle,
    state: Arc<ManagedState>,
    config: ProxyConfig,
}

#[derive(Debug)]
struct Route {
    name: &'static str,
    upstream_base_url: String,
    strip_prefix: String,
    dedupe_base_path: bool,
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let config_path = config_path();
            let config = load_config(&config_path).unwrap_or_default();
            let state = Arc::new(ManagedState {
                config_path,
                config: Mutex::new(config),
                status: Mutex::new("stopped".to_string()),
                error: Mutex::new(None),
                logs: Mutex::new(Vec::new()),
                proxy: Mutex::new(None),
                client: Client::new(),
            });

            app.manage(state.clone());
            let app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let _ = start_proxy_inner(app_handle.clone(), state.clone()).await;
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            minimize_window,
            maximize_window,
            close_window,
            get_state,
            get_config,
            save_config,
            start_proxy,
            stop_proxy,
            restart_proxy,
            get_logs,
            clear_logs,
            update_claude_config,
            update_codex_config,
            get_client_paths,
            get_launch_at_login,
            set_launch_at_login,
            open_config_folder
        ])
        .run(tauri::generate_context!())
        .expect("error while running xf-proxy");
}

#[tauri::command]
fn minimize_window(window: WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(to_error)
}

#[tauri::command]
fn maximize_window(window: WebviewWindow) -> Result<(), String> {
    if window.is_maximized().map_err(to_error)? {
        window.unmaximize().map_err(to_error)
    } else {
        window.maximize().map_err(to_error)
    }
}

#[tauri::command]
fn close_window(window: WebviewWindow) -> Result<(), String> {
    window.close().map_err(to_error)
}

#[tauri::command]
fn get_state(state: TauriState<'_, Arc<ManagedState>>) -> AppStateSnapshot {
    state_snapshot(state.inner())
}

#[tauri::command]
fn get_config(state: TauriState<'_, Arc<ManagedState>>) -> ProxyConfig {
    state.config.lock().unwrap().clone()
}

#[tauri::command]
async fn save_config(
    app: tauri::AppHandle,
    state: TauriState<'_, Arc<ManagedState>>,
    config: ProxyConfig,
) -> Result<AppStateSnapshot, String> {
    let config = normalize_config(config)?;
    save_config_to_path(&state.config_path, &config)?;
    *state.config.lock().unwrap() = config;
    push_log(&app, &state, "info", "Saved proxy configuration");

    if *state.status.lock().unwrap() == "running" {
        restart_proxy_inner(app.clone(), state.inner().clone()).await?;
    }

    Ok(state_snapshot(state.inner()))
}

#[tauri::command]
async fn start_proxy(
    app: tauri::AppHandle,
    state: TauriState<'_, Arc<ManagedState>>,
) -> Result<AppStateSnapshot, String> {
    start_proxy_inner(app.clone(), state.inner().clone()).await?;
    Ok(state_snapshot(state.inner()))
}

#[tauri::command]
async fn stop_proxy(
    app: tauri::AppHandle,
    state: TauriState<'_, Arc<ManagedState>>,
) -> Result<AppStateSnapshot, String> {
    stop_proxy_inner(app.clone(), state.inner().clone()).await?;
    Ok(state_snapshot(state.inner()))
}

#[tauri::command]
async fn restart_proxy(
    app: tauri::AppHandle,
    state: TauriState<'_, Arc<ManagedState>>,
) -> Result<AppStateSnapshot, String> {
    restart_proxy_inner(app.clone(), state.inner().clone()).await?;
    Ok(state_snapshot(state.inner()))
}

#[tauri::command]
fn get_logs(state: TauriState<'_, Arc<ManagedState>>) -> Vec<LogEntry> {
    state.logs.lock().unwrap().clone()
}

#[tauri::command]
fn clear_logs(app: tauri::AppHandle, state: TauriState<'_, Arc<ManagedState>>) -> Vec<LogEntry> {
    state.logs.lock().unwrap().clear();
    emit_logs(&app, state.inner());
    Vec::new()
}

#[tauri::command]
fn update_claude_config(state: TauriState<'_, Arc<ManagedState>>) -> Result<WriteResult, String> {
    let config = state.config.lock().unwrap().clone();
    let path = claude_settings_path();
    update_claude_settings(&path, &proxy_urls(&config).base_url)
}

#[tauri::command]
fn update_codex_config(state: TauriState<'_, Arc<ManagedState>>) -> Result<WriteResult, String> {
    let config = state.config.lock().unwrap().clone();
    let path = codex_config_path();
    update_codex_provider(&path, &proxy_urls(&config).codex_base_url)
}

#[tauri::command]
fn get_client_paths() -> ClientPaths {
    ClientPaths {
        claude: claude_settings_path().display().to_string(),
        codex: codex_config_path().display().to_string(),
    }
}

#[tauri::command]
fn get_launch_at_login() -> bool {
    get_launch_at_login_inner()
}

#[tauri::command]
fn set_launch_at_login(enabled: bool) -> Result<bool, String> {
    set_launch_at_login_inner(enabled)?;
    Ok(get_launch_at_login_inner())
}

#[tauri::command]
fn open_config_folder(state: TauriState<'_, Arc<ManagedState>>) -> Result<(), String> {
    if let Some(parent) = state.config_path.parent() {
        fs::create_dir_all(parent).map_err(to_error)?;
        opener::open(parent).map_err(to_error)?;
    }
    Ok(())
}

async fn start_proxy_inner(app: tauri::AppHandle, state: Arc<ManagedState>) -> Result<(), String> {
    if state.proxy.lock().unwrap().is_some() {
        return Ok(());
    }

    *state.status.lock().unwrap() = "starting".to_string();
    *state.error.lock().unwrap() = None;
    emit_state(&app, &state);

    let config = state.config.lock().unwrap().clone();
    let addr = parse_addr(&config)?;
    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(listener) => listener,
        Err(error) => {
            let message = error.to_string();
            *state.status.lock().unwrap() = "error".to_string();
            *state.error.lock().unwrap() = Some(message.clone());
            push_log(&app, &state, "error", &message);
            emit_state(&app, &state);
            return Err(message);
        }
    };
    let (shutdown_tx, shutdown_rx) = oneshot::channel();
    let runtime = ProxyRuntime {
        app: app.clone(),
        state: state.clone(),
        config: config.clone(),
    };
    let router = Router::new()
        .fallback(any(proxy_handler))
        .with_state(runtime);

    tauri::async_runtime::spawn(async move {
        let result = axum::serve(listener, router)
            .with_graceful_shutdown(async {
                let _ = shutdown_rx.await;
            })
            .await;

        if let Err(error) = result {
            eprintln!("proxy server error: {error}");
        }
    });

    *state.proxy.lock().unwrap() = Some(ProxyHandle {
        shutdown: Some(shutdown_tx),
    });
    *state.status.lock().unwrap() = "running".to_string();
    push_log(
        &app,
        &state,
        "info",
        &format!("Proxy listening on {}", proxy_urls(&config).base_url),
    );
    emit_state(&app, &state);
    Ok(())
}

async fn stop_proxy_inner(app: tauri::AppHandle, state: Arc<ManagedState>) -> Result<(), String> {
    let handle = state.proxy.lock().unwrap().take();
    if let Some(mut handle) = handle {
        *state.status.lock().unwrap() = "stopping".to_string();
        emit_state(&app, &state);
        if let Some(shutdown) = handle.shutdown.take() {
            let _ = shutdown.send(());
        }
    }

    *state.status.lock().unwrap() = "stopped".to_string();
    *state.error.lock().unwrap() = None;
    push_log(&app, &state, "info", "Proxy stopped");
    emit_state(&app, &state);
    Ok(())
}

async fn restart_proxy_inner(
    app: tauri::AppHandle,
    state: Arc<ManagedState>,
) -> Result<(), String> {
    stop_proxy_inner(app.clone(), state.clone()).await?;
    start_proxy_inner(app, state).await
}

async fn proxy_handler(
    State(runtime): State<ProxyRuntime>,
    req: Request<Body>,
) -> impl IntoResponse {
    if req.method() == Method::GET && req.uri().path() == "/__health" {
        return json_response(StatusCode::OK, json!(health_info(&runtime.config)));
    }

    match forward_request(runtime, req).await {
        Ok(response) => response,
        Err(error) => json_response(
            StatusCode::BAD_GATEWAY,
            json!({ "error": "proxy_error", "message": error }),
        ),
    }
}

async fn forward_request(
    runtime: ProxyRuntime,
    req: Request<Body>,
) -> Result<Response<Body>, String> {
    let method = req.method().clone();
    let uri = req.uri().clone();
    let headers = req.headers().clone();
    let route = select_route(uri.path(), &runtime.config);
    let upstream_url = build_upstream_url(&route, &uri).map_err(to_error)?;
    let body_bytes = to_bytes(req.into_body(), REQUEST_BODY_LIMIT)
        .await
        .map_err(to_error)?;
    let mut request_body = body_bytes.clone();
    let mut request_headers = filter_request_headers(&headers);

    if can_rewrite_json(&method, &headers, &body_bytes) {
        if let Ok(mut json) = serde_json::from_slice::<Value>(&body_bytes) {
            if rewrite_body(&route, &runtime.config, &mut json) {
                request_body = serde_json::to_vec(&json)
                    .map(Bytes::from)
                    .map_err(to_error)?;
                request_headers.insert(
                    header::CONTENT_LENGTH,
                    HeaderValue::from_str(&request_body.len().to_string()).map_err(to_error)?,
                );
                request_headers.insert(
                    header::CONTENT_TYPE,
                    HeaderValue::from_static("application/json"),
                );
                if runtime.config.log_rewrites {
                    push_log(
                        &runtime.app,
                        &runtime.state,
                        "info",
                        &format!("rewrote {} {} {}", route.name, method, uri),
                    );
                }
            }
        }
    }

    let mut builder = runtime.state.client.request(
        reqwest::Method::from_bytes(method.as_str().as_bytes()).map_err(to_error)?,
        upstream_url,
    );

    for (name, value) in request_headers.iter() {
        builder = builder.header(name, value);
    }

    if method != Method::GET && method != Method::HEAD {
        builder = builder.body(request_body);
    }

    let upstream_response = builder.send().await.map_err(to_error)?;
    let status = upstream_response.status();
    let mut response_builder = Response::builder().status(status);

    for (name, value) in upstream_response.headers() {
        if !is_hop_by_hop(name.as_str()) {
            response_builder = response_builder.header(name, value);
        }
    }

    let stream = upstream_response
        .bytes_stream()
        .map_err(|error| std::io::Error::new(std::io::ErrorKind::Other, error));
    response_builder
        .body(Body::from_stream(stream))
        .map_err(to_error)
}

fn rewrite_body(route: &Route, config: &ProxyConfig, body: &mut Value) -> bool {
    let Some(model) = body
        .get("model")
        .or_else(|| body.get("Model"))
        .and_then(Value::as_str)
    else {
        return false;
    };
    let target_models = if route.name == "codex" {
        model_list(&config.codex_target_models)
    } else {
        model_list(&config.target_models)
    };

    if !target_models.iter().any(|candidate| candidate == model) {
        return false;
    }

    body["thinking"] = json!({
        "type": "enabled",
        "budget_tokens": config.thinking_budget_tokens
    });
    if !body.get("options").is_some_and(Value::is_object) {
        body["options"] = json!({});
    }
    body["options"]["enable_thinking"] = json!(true);
    body["reasoning_effort"] = json!(config.reasoning_effort);

    if route.name == "codex" {
        if !body.get("reasoning").is_some_and(Value::is_object) {
            body["reasoning"] = json!({});
        }
        body["reasoning"]["effort"] = json!(config.reasoning_effort);
    }

    true
}

fn select_route(path: &str, config: &ProxyConfig) -> Route {
    let prefix = normalize_route_prefix(&config.codex_route_prefix);
    if matches_prefix(path, &prefix) || is_codex_api_path(path) {
        Route {
            name: "codex",
            upstream_base_url: config.codex_upstream_base_url.clone(),
            strip_prefix: if matches_prefix(path, &prefix) {
                prefix
            } else {
                String::new()
            },
            dedupe_base_path: true,
        }
    } else {
        Route {
            name: "anthropic",
            upstream_base_url: config.anthropic_upstream_base_url.clone(),
            strip_prefix: String::new(),
            dedupe_base_path: false,
        }
    }
}

fn build_upstream_url(route: &Route, uri: &http::Uri) -> Result<reqwest::Url, String> {
    let mut upstream = reqwest::Url::parse(&route.upstream_base_url).map_err(to_error)?;
    let mut request_path = strip_prefix(uri.path(), &route.strip_prefix);
    if route.dedupe_base_path {
        request_path = strip_prefix(&request_path, upstream.path());
    }
    upstream.set_path(&join_paths(upstream.path(), &request_path));
    upstream.set_query(uri.query());
    Ok(upstream)
}

fn filter_request_headers(headers: &HeaderMap) -> HeaderMap {
    let mut filtered = HeaderMap::new();
    for (name, value) in headers {
        if !is_hop_by_hop(name.as_str()) && name != header::HOST {
            filtered.insert(name.clone(), value.clone());
        }
    }
    filtered.insert(
        header::ACCEPT_ENCODING,
        HeaderValue::from_static("identity"),
    );
    filtered
}

fn can_rewrite_json(method: &Method, headers: &HeaderMap, body: &Bytes) -> bool {
    if matches!(*method, Method::GET | Method::HEAD) || body.is_empty() {
        return false;
    }
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let content_encoding = headers
        .get(header::CONTENT_ENCODING)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("identity")
        .to_ascii_lowercase();
    content_type.contains("application/json") && content_encoding == "identity"
}

fn is_hop_by_hop(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "connection"
            | "keep-alive"
            | "proxy-authenticate"
            | "proxy-authorization"
            | "te"
            | "trailer"
            | "transfer-encoding"
            | "upgrade"
    )
}

fn json_response(status: StatusCode, value: Value) -> Response<Body> {
    let payload = serde_json::to_vec(&value).unwrap_or_else(|_| b"{}".to_vec());
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CONTENT_LENGTH, payload.len().to_string())
        .body(Body::from(payload))
        .unwrap()
}

fn state_snapshot(state: &Arc<ManagedState>) -> AppStateSnapshot {
    let config = state.config.lock().unwrap().clone();
    AppStateSnapshot {
        status: state.status.lock().unwrap().clone(),
        error: state.error.lock().unwrap().clone(),
        urls: proxy_urls(&config),
        health: health_info(&config),
        log_count: state.logs.lock().unwrap().len(),
        config,
    }
}

fn proxy_urls(config: &ProxyConfig) -> ProxyUrls {
    let base_url = format!("http://{}:{}", config.host, config.port);
    let codex_base_url = join_url_path(
        &join_url_path(
            &base_url,
            &normalize_route_prefix(&config.codex_route_prefix),
        ),
        "/v1",
    );
    ProxyUrls {
        health_url: format!("{base_url}/__health"),
        base_url,
        codex_base_url,
    }
}

fn health_info(config: &ProxyConfig) -> HealthInfo {
    HealthInfo {
        ok: true,
        upstreams: Upstreams {
            anthropic: config.anthropic_upstream_base_url.clone(),
            codex: config.codex_upstream_base_url.clone(),
        },
        codex_route_prefix: normalize_route_prefix(&config.codex_route_prefix),
        target_models: TargetModels {
            anthropic: model_list(&config.target_models),
            codex: model_list(&config.codex_target_models),
        },
        thinking_budget_tokens: config.thinking_budget_tokens,
        reasoning_effort: config.reasoning_effort.clone(),
    }
}

fn normalize_config(mut config: ProxyConfig) -> Result<ProxyConfig, String> {
    config.host = if config.host.trim().is_empty() {
        "127.0.0.1".to_string()
    } else {
        config.host.trim().to_string()
    };
    config.codex_route_prefix = normalize_route_prefix(&config.codex_route_prefix);
    if config.port == 0 {
        return Err("Port must be between 1 and 65535".to_string());
    }
    if config.thinking_budget_tokens == 0 {
        return Err("Thinking budget tokens must be positive".to_string());
    }
    reqwest::Url::parse(&config.anthropic_upstream_base_url).map_err(to_error)?;
    reqwest::Url::parse(&config.codex_upstream_base_url).map_err(to_error)?;
    Ok(config)
}

fn load_config(path: &Path) -> Result<ProxyConfig, String> {
    if !path.exists() {
        return Ok(ProxyConfig::default());
    }
    let text = fs::read_to_string(path).map_err(to_error)?;
    normalize_config(serde_json::from_str(&text).map_err(to_error)?)
}

fn save_config_to_path(path: &Path, config: &ProxyConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(to_error)?;
    }
    let text = serde_json::to_string_pretty(config).map_err(to_error)?;
    fs::write(path, format!("{text}\n")).map_err(to_error)
}

fn update_claude_settings(path: &Path, proxy_base_url: &str) -> Result<WriteResult, String> {
    let mut settings = if path.exists() {
        serde_json::from_str::<Value>(&fs::read_to_string(path).map_err(to_error)?)
            .map_err(to_error)?
    } else {
        json!({})
    };
    if !settings.is_object() {
        settings = json!({});
    }
    if !settings.get("env").is_some_and(Value::is_object) {
        settings["env"] = json!({});
    }
    let backup_path = backup_file(path)?;
    settings["env"]["ANTHROPIC_BASE_URL"] = json!(proxy_base_url);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(to_error)?;
    }
    fs::write(
        path,
        format!(
            "{}\n",
            serde_json::to_string_pretty(&settings).map_err(to_error)?
        ),
    )
    .map_err(to_error)?;
    Ok(write_result(path, backup_path))
}

fn update_codex_provider(path: &Path, base_url: &str) -> Result<WriteResult, String> {
    let mut text = if path.exists() {
        fs::read_to_string(path).map_err(to_error)?
    } else {
        String::new()
    };
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
    let backup_path = backup_file(path)?;
    let replacement = format!(
        "[model_providers.xunfei]\nname = \"xunfei\"\nbase_url = \"{}\"\nwire_api = \"responses\"\nenv_key = \"XF_API_KEY\"\nrequires_openai_auth = false\n",
        escape_toml(base_url)
    );

    if let Some((start, end)) = find_toml_section(&text, "[model_providers.xunfei]") {
        text.replace_range(start..end, &replacement);
    } else {
        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(&replacement);
    }

    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(to_error)?;
    }
    fs::write(path, text).map_err(to_error)?;
    Ok(write_result(path, backup_path))
}

fn backup_file(path: &Path) -> Result<Option<PathBuf>, String> {
    if !path.exists() {
        return Ok(None);
    }
    let backup = path.with_file_name(format!(
        "{}.bak-{}",
        path.file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("config"),
        timestamp_compact()
    ));
    fs::copy(path, &backup).map_err(to_error)?;
    Ok(Some(backup))
}

fn write_result(path: &Path, backup_path: Option<PathBuf>) -> WriteResult {
    WriteResult {
        path: path.display().to_string(),
        backup_path: backup_path.map(|path| path.display().to_string()),
    }
}

fn emit_state(app: &tauri::AppHandle, state: &Arc<ManagedState>) {
    let _ = app.emit("state-changed", state_snapshot(state));
}

fn emit_logs(app: &tauri::AppHandle, state: &Arc<ManagedState>) {
    let logs = state.logs.lock().unwrap().clone();
    let _ = app.emit("logs-changed", logs);
}

fn push_log(app: &tauri::AppHandle, state: &Arc<ManagedState>, level: &str, message: &str) {
    {
        let mut logs = state.logs.lock().unwrap();
        logs.push(LogEntry {
            level: level.to_string(),
            message: message.to_string(),
            time: timestamp_rfc3339ish(),
        });
        if logs.len() > MAX_LOGS {
            let overflow = logs.len() - MAX_LOGS;
            logs.drain(0..overflow);
        }
    }
    emit_logs(app, state);
}

fn config_path() -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
        .join("xf-proxy")
        .join("config.json")
}

fn claude_settings_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".claude")
        .join("settings.json")
}

fn codex_config_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".codex")
        .join("config.toml")
}

fn parse_addr(config: &ProxyConfig) -> Result<SocketAddr, String> {
    format!("{}:{}", config.host, config.port)
        .parse()
        .map_err(to_error)
}

fn model_list(value: &str) -> Vec<String> {
    value
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .collect()
}

fn normalize_route_prefix(prefix: &str) -> String {
    let trimmed = prefix.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        "/codex".to_string()
    } else if trimmed.starts_with('/') {
        trimmed.to_string()
    } else {
        format!("/{trimmed}")
    }
}

fn matches_prefix(path: &str, prefix: &str) -> bool {
    path == prefix || path.starts_with(&format!("{prefix}/"))
}

fn is_codex_api_path(path: &str) -> bool {
    let without_version = path.strip_prefix("/v1").unwrap_or(path);
    matches!(without_version, "/responses" | "/chat/completions")
        || without_version.starts_with("/responses/")
        || without_version.starts_with("/chat/completions/")
}

fn strip_prefix(path: &str, prefix: &str) -> String {
    let prefix = normalize_route_prefix(prefix);
    if prefix == "/" || prefix.is_empty() {
        return path.to_string();
    }
    if path == prefix {
        "/".to_string()
    } else {
        path.strip_prefix(&format!("{prefix}/"))
            .map(|rest| format!("/{rest}"))
            .unwrap_or_else(|| path.to_string())
    }
}

fn join_paths(base: &str, request: &str) -> String {
    let base = base.trim_end_matches('/');
    let request = if request.starts_with('/') {
        request.to_string()
    } else {
        format!("/{request}")
    };
    if base.is_empty() || base == "/" {
        request
    } else {
        format!("{base}{request}")
    }
}

fn join_url_path(base: &str, path: &str) -> String {
    if path.is_empty() || path == "/" {
        base.to_string()
    } else {
        format!(
            "{}/{}",
            base.trim_end_matches('/'),
            path.trim_start_matches('/')
        )
    }
}

fn find_toml_section(text: &str, header: &str) -> Option<(usize, usize)> {
    let start = text.find(header)?;
    let after_header = start + header.len();
    let rest = &text[after_header..];
    let end = rest
        .find("\n[")
        .map(|offset| after_header + offset + 1)
        .unwrap_or(text.len());
    Some((start, end))
}

fn escape_toml(value: &str) -> String {
    value.replace('\\', "\\\\").replace('"', "\\\"")
}

fn timestamp_compact() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs().to_string())
        .unwrap_or_else(|_| "0".to_string())
}

fn timestamp_rfc3339ish() -> String {
    format!("{}Z", timestamp_compact())
}

fn to_error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[cfg(windows)]
fn get_launch_at_login_inner() -> bool {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    hkcu.open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
        .ok()
        .and_then(|key| key.get_value::<String, _>("xf-proxy").ok())
        .is_some()
}

#[cfg(not(windows))]
fn get_launch_at_login_inner() -> bool {
    false
}

#[cfg(windows)]
fn set_launch_at_login_inner(enabled: bool) -> Result<(), String> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = hkcu
        .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
        .map_err(to_error)?;
    if enabled {
        let exe = std::env::current_exe().map_err(to_error)?;
        key.set_value("xf-proxy", &format!("\"{}\"", exe.display()))
            .map_err(to_error)
    } else {
        let _ = key.delete_value("xf-proxy");
        Ok(())
    }
}

#[cfg(not(windows))]
fn set_launch_at_login_inner(_enabled: bool) -> Result<(), String> {
    Ok(())
}
