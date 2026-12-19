use crate::{audio_storage::main_editor, err, Result};
use std::sync::Mutex;
use tauri::{
    http::{header, Request, Response, StatusCode},
    ipc::{InvokeBody, Request as InvokeRequest},
    Emitter, Manager, State, UriSchemeContext, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry,
};

pub const LABEL: &str = "script-playback";
pub const SCHEME: &str = "splash-script";
// The movie runs in a frame without an origin. This page around it keeps what tests save, and
// passes on which script to show in the editor. It takes nothing else from the movie.
const SHELL: &str = r#"<!doctype html><html lang="en"><meta charset="utf-8"><title>Test Movie</title><style>html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block;overflow:hidden;background:#171922}</style><iframe title="Test Movie" sandbox="allow-scripts allow-pointer-lock" allow="autoplay *; gamepad *; fullscreen *" src="/player"></iframe><script>(()=>{const frame=document.querySelector('iframe');addEventListener('message',event=>{if(event.source!==frame.contentWindow)return;const data=event.data||{};if(typeof data.ready==='string'){let saved={};try{saved=JSON.parse(localStorage.getItem('test:'+data.ready))||{}}catch{}frame.contentWindow.postMessage({saved},'*')}else if(typeof data.save==='string'){try{localStorage.setItem('test:'+data.save,JSON.stringify(data.saved))}catch{}}else if(data.go)fetch('/go?'+encodeURIComponent(JSON.stringify(data.go))).catch(()=>{})})})()</script></html>"#;
const SHELL_POLICY: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'";
const PLAYER_POLICY: &str = "sandbox allow-scripts allow-pointer-lock; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; media-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'";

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
    if !html.starts_with(b"<!doctype html>") || html.len() > 256 * 1024 * 1024 {
        return Err("Expected an interactive HTML document of at most 256 MiB.".into());
    }
    let app = window.app_handle();
    if let Some(open) = app.get_webview_window(LABEL) {
        // Testing again replaces the movie in the open window.
        *playback.0.lock().map_err(err)? = Some(html.clone());
        open.eval("location.reload()").map_err(err)?;
        let _ = open.unminimize();
        return open.set_focus().map_err(err);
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
            return Err("Test Movie is already opening.".into());
        }
        *payload = Some(html.clone());
    }
    let shell = url.clone();
    let result = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::CustomProtocol(url))
        .title("Test Movie · Splash Animator")
        .inner_size(1100.0, 860.0)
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
    let known = context.webview_label() == LABEL && request.method() == tauri::http::Method::GET;
    if known && request.uri().path() == "/go" {
        // Only the page around the movie can reach this: the movie's own page has no network.
        if let Some(place) = request.uri().query().filter(|place| place.len() < 4096) {
            let _ = context.app_handle().emit_to("main", "script-test-go", place);
        }
        return Response::builder()
            .status(StatusCode::NO_CONTENT)
            .body(Vec::new())
            .unwrap();
    }
    let document = if !known || request.uri().query().is_some() {
        None
    } else {
        match request.uri().path() {
            "/" => Some((
                SHELL.as_bytes().to_vec(),
                SHELL_POLICY,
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
