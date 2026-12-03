use crate::{audio_storage::main_editor, err, Result};
use std::sync::Mutex;
use tauri::{
    http::{header, Request, Response, StatusCode},
    ipc::{InvokeBody, Request as InvokeRequest},
    Manager, State, UriSchemeContext, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry,
};

pub const LABEL: &str = "script-playback";
pub const SCHEME: &str = "splash-script";
const SHELL: &str = r#"<!doctype html><html lang="en"><meta charset="utf-8"><title>Script Preview</title><style>html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block;background:#171922}</style><iframe title="Script playback" sandbox="allow-scripts" src="/player"></iframe></html>"#;
const PLAYER_POLICY: &str = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; worker-src blob:; img-src data: blob:; font-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'";

#[derive(Default)]
pub struct ScriptPlayback(Mutex<Option<Vec<u8>>>);

impl ScriptPlayback {
    pub fn clear(&self) {
        if let Ok(mut payload) = self.0.lock() {
            *payload = None;
        }
    }
}

#[tauri::command]
pub async fn open_script_playback(
    window: WebviewWindow,
    playback: State<'_, ScriptPlayback>,
    request: InvokeRequest<'_>,
) -> Result<()> {
    main_editor(&window)?;
    let InvokeBody::Raw(html) = request.body() else {
        return Err("Expected an interactive HTML preview.".into());
    };
    if !html.starts_with(b"<!doctype html>") || html.len() > 64 * 1024 * 1024 {
        return Err("Expected an interactive HTML document of at most 64 MiB.".into());
    }
    let app = window.app_handle();
    if app.get_webview_window(LABEL).is_some() {
        return Err("Close the current Script Preview before opening another.".into());
    }
    let url = if cfg!(windows) {
        "http://splash-script.localhost/"
    } else {
        "splash-script://localhost/"
    };
    let url: tauri::Url = url.parse().map_err(err)?;
    {
        let mut payload = playback.0.lock().map_err(err)?;
        if payload.is_some() {
            return Err("Script Preview is already opening.".into());
        }
        *payload = Some(html.clone());
    }
    let shell = url.clone();
    let result = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::CustomProtocol(url))
        .title("Script Preview · Splash Animator")
        .inner_size(960.0, 680.0)
        .min_inner_size(380.0, 300.0)
        .on_navigation(move |target| *target == shell)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build();
    if let Err(error) = result {
        playback.clear();
        return Err(err(error));
    }
    Ok(())
}

pub fn serve(context: UriSchemeContext<'_, Wry>, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let document = if context.webview_label() != LABEL
        || request.method() != tauri::http::Method::GET
        || request.uri().query().is_some()
    {
        None
    } else {
        match request.uri().path() {
            "/" => Some((
                SHELL.as_bytes().to_vec(),
                "default-src 'none'; style-src 'unsafe-inline'; frame-src 'self'",
            )),
            "/player" => context
                .app_handle()
                .state::<ScriptPlayback>()
                .0
                .lock()
                .ok()
                .and_then(|payload| payload.as_ref().map(|html| (html.clone(), PLAYER_POLICY))),
            _ => None,
        }
    };
    let Some((body, policy)) = document else {
        return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Vec::new())
            .unwrap();
    };
    Response::builder()
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header(header::CONTENT_SECURITY_POLICY, policy)
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(body)
        .unwrap()
}
