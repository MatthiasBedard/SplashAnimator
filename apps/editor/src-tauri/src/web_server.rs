//! LAN web server: serves the bundled web editor to tablets and relays live-sync
//! messages between them and the desktop editor over a WebSocket.
//!
//! With HTTPS the server uses a self-signed certificate made on first use and kept in
//! the app's data folder, so a tablet that accepted it once keeps trusting it. Its
//! SHA-256 fingerprint travels in the link (`fp`), so the Splash Animator app on a
//! tablet can check it is talking to this PC without any certificate authority.
//!
//! The server is a relay only. The desktop webview owns every project and decides
//! what each message means; browsers never reach the filesystem through it.
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::{header, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tokio::sync::{mpsc, oneshot};

type Result<T> = std::result::Result<T, String>;
const EVENT: &str = "web-server";
/// The largest message a browser may send (a project snapshot edit).
const MAX_MESSAGE: usize = 64 * 1024 * 1024;

#[derive(Default)]
pub struct WebServer(Mutex<Option<Running>>);

struct Running {
    port: u16,
    /// The certificate's SHA-256 fingerprint when serving HTTPS.
    https: Option<String>,
    token: String,
    clients: Arc<Clients>,
    stop: Option<oneshot::Sender<()>>,
}

#[derive(Default)]
struct Clients {
    next: AtomicU64,
    senders: Mutex<HashMap<u64, mpsc::UnboundedSender<String>>>,
}

#[derive(Clone)]
struct Shared {
    app: AppHandle,
    token: String,
    clients: Arc<Clients>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    running: bool,
    port: u16,
    https: bool,
    urls: Vec<String>,
    qr_svg: Option<String>,
    clients: usize,
}

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Event {
    Connect { client: u64 },
    Disconnect { client: u64 },
    Message { client: u64, message: String },
}

fn main_window(window: &WebviewWindow) -> Result<()> {
    if window.label() == "main" { Ok(()) } else { Err("Only the editor window can control the web server.".into()) }
}

/// Private IPv4 addresses other devices on the LAN can reach, the default route first.
fn lan_addresses() -> Vec<Ipv4Addr> {
    let mut found = Vec::new();
    // Connecting a UDP socket sends nothing; it only picks the outgoing interface.
    if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("192.0.2.1:80").is_ok() {
            if let Ok(SocketAddr::V4(addr)) = socket.local_addr() {
                if !addr.ip().is_loopback() && !addr.ip().is_unspecified() { found.push(*addr.ip()); }
            }
        }
    }
    if let Ok(interfaces) = if_addrs::get_if_addrs() {
        for interface in interfaces {
            // Virtual adapters (WSL, Hyper-V, VMs) are not reachable from a tablet.
            let name = interface.name.to_ascii_lowercase();
            if ["vethernet", "wsl", "hyper-v", "virtualbox", "vmware", "docker", "vbox"].iter().any(|v| name.contains(v)) { continue; }
            if let IpAddr::V4(ip) = interface.ip() {
                if !ip.is_loopback() && !ip.is_link_local() && ip.is_private() && !found.contains(&ip) { found.push(ip); }
            }
        }
    }
    found
}

fn qr_svg(text: &str) -> Option<String> {
    let code = qrcode::QrCode::new(text.as_bytes()).ok()?;
    Some(code.render::<qrcode::render::svg::Color>()
        .min_dimensions(240, 240)
        .dark_color(qrcode::render::svg::Color("#000000"))
        .light_color(qrcode::render::svg::Color("#ffffff"))
        .quiet_zone(true)
        .build())
}

fn status(running: Option<&Running>) -> Status {
    let Some(running) = running else {
        return Status { running: false, port: 0, https: false, urls: vec![], qr_svg: None, clients: 0 };
    };
    let mut hosts = lan_addresses();
    if hosts.is_empty() { hosts.push(Ipv4Addr::LOCALHOST); }
    let urls: Vec<String> = hosts.iter().map(|ip| link(*ip, running)).collect();
    let clients = running.clients.senders.lock().map(|s| s.len()).unwrap_or(0);
    Status { running: true, port: running.port, https: running.https.is_some(), qr_svg: qr_svg(&urls[0]), urls, clients }
}

fn link(ip: Ipv4Addr, running: &Running) -> String {
    match &running.https {
        Some(fingerprint) => format!("https://{ip}:{}/?k={}&fp={fingerprint}", running.port, running.token),
        None => format!("http://{ip}:{}/?k={}", running.port, running.token),
    }
}

struct Certificate { cert: String, key: String, fingerprint: String }

/// The HTTPS certificate, kept in the app data folder. It is made again only when the
/// PC's LAN addresses are not all in it, so tablets keep trusting it across restarts.
fn certificate(app: &AppHandle) -> Result<Certificate> {
    let folder = app.path().app_data_dir().map_err(|e| e.to_string())?.join("web-server");
    let mut names: Vec<String> = lan_addresses().iter().map(|ip| ip.to_string()).collect();
    names.extend(["127.0.0.1".to_string(), "localhost".to_string()]);
    let (cert_path, key_path, names_path) = (folder.join("cert.pem"), folder.join("key.pem"), folder.join("names.txt"));
    let known = std::fs::read_to_string(&names_path).unwrap_or_default();
    let known: Vec<&str> = known.lines().collect();
    if let (Ok(cert), Ok(key)) = (std::fs::read_to_string(&cert_path), std::fs::read_to_string(&key_path)) {
        if names.iter().all(|name| known.contains(&name.as_str())) {
            if let Some(fingerprint) = pem_fingerprint(&cert) { return Ok(Certificate { cert, key, fingerprint }); }
        }
    }
    let made = rcgen::generate_simple_self_signed(names.clone()).map_err(|e| format!("Could not make an HTTPS certificate: {e}"))?;
    let (cert, key) = (made.cert.pem(), made.signing_key.serialize_pem());
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    std::fs::write(&cert_path, &cert).map_err(|e| e.to_string())?;
    std::fs::write(&key_path, &key).map_err(|e| e.to_string())?;
    std::fs::write(&names_path, names.join("\n")).map_err(|e| e.to_string())?;
    Ok(Certificate { fingerprint: hex_sha256(made.cert.der()), cert, key })
}

fn pem_fingerprint(pem: &str) -> Option<String> {
    use base64::Engine;
    let body: String = pem.lines().filter(|line| !line.starts_with("-----")).collect();
    let der = base64::engine::general_purpose::STANDARD.decode(body).ok()?;
    Some(hex_sha256(&der))
}

fn hex_sha256(bytes: &[u8]) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

#[tauri::command]
pub fn web_server_status(window: WebviewWindow, state: tauri::State<WebServer>) -> Result<Status> {
    main_window(&window)?;
    Ok(status(state.0.lock().map_err(|e| e.to_string())?.as_ref()))
}

#[tauri::command]
pub async fn web_server_start(window: WebviewWindow, app: AppHandle, port: u16, https: Option<bool>) -> Result<Status> {
    main_window(&window)?;
    if port < 1024 { return Err("Choose a port from 1024 to 65535.".into()); }
    let state = app.state::<WebServer>();
    if let Some(running) = state.0.lock().map_err(|e| e.to_string())?.as_ref() {
        return Ok(status(Some(running)));
    }
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await
        .map_err(|e| format!("Port {port} is not available: {e}"))?;
    let tls = if https.unwrap_or(false) { Some(certificate(&app)?) } else { None };
    let token = uuid::Uuid::new_v4().simple().to_string();
    let clients = Arc::new(Clients::default());
    let shared = Shared { app: app.clone(), token: token.clone(), clients: clients.clone() };
    let router = Router::new()
        .route("/remote/ws", get(socket))
        .fallback(get(asset))
        .with_state(shared);
    let (stop, stopped) = oneshot::channel::<()>();
    let fingerprint = match tls {
        None => {
            tauri::async_runtime::spawn(async move {
                let _ = axum::serve(listener, router).with_graceful_shutdown(async { let _ = stopped.await; }).await;
            });
            None
        }
        Some(tls) => {
            let _ = rustls::crypto::ring::default_provider().install_default();
            let config = axum_server::tls_rustls::RustlsConfig::from_pem(tls.cert.into_bytes(), tls.key.into_bytes()).await
                .map_err(|e| format!("Could not use the HTTPS certificate: {e}"))?;
            let listener = listener.into_std().map_err(|e| e.to_string())?;
            let handle = axum_server::Handle::new();
            let server = axum_server::from_tcp_rustls(listener, config).map_err(|e| e.to_string())?.handle(handle.clone());
            tauri::async_runtime::spawn(async move {
                let _ = stopped.await;
                handle.graceful_shutdown(Some(std::time::Duration::from_secs(1)));
            });
            tauri::async_runtime::spawn(async move {
                let _ = server.serve(router.into_make_service()).await;
            });
            Some(tls.fingerprint)
        }
    };
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    *guard = Some(Running { port, https: fingerprint, token, clients, stop: Some(stop) });
    Ok(status(guard.as_ref()))
}

#[tauri::command]
pub fn web_server_stop(window: WebviewWindow, state: tauri::State<WebServer>) -> Result<Status> {
    main_window(&window)?;
    stop(&state);
    Ok(status(None))
}

pub fn stop(state: &WebServer) {
    if let Ok(mut guard) = state.0.lock() {
        if let Some(mut running) = guard.take() {
            // Dropping the senders closes every socket.
            if let Ok(mut senders) = running.clients.senders.lock() { senders.clear(); }
            if let Some(stop) = running.stop.take() { let _ = stop.send(()); }
        }
    }
}

/// Send a message to one browser, or to every browser (but `except`) when `client` is omitted.
#[tauri::command]
pub fn web_server_send(window: WebviewWindow, state: tauri::State<WebServer>, client: Option<u64>, except: Option<u64>, message: String) -> Result<()> {
    main_window(&window)?;
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    let Some(running) = guard.as_ref() else { return Ok(()) };
    let senders = running.clients.senders.lock().map_err(|e| e.to_string())?;
    match client {
        Some(id) => { if let Some(sender) = senders.get(&id) { let _ = sender.send(message); } }
        None => for (id, sender) in senders.iter() { if Some(*id) != except { let _ = sender.send(message.clone()); } },
    }
    Ok(())
}

#[derive(Deserialize)]
struct Key { k: Option<String> }

async fn socket(State(shared): State<Shared>, Query(key): Query<Key>, upgrade: WebSocketUpgrade) -> Response {
    if key.k.as_deref() != Some(shared.token.as_str()) {
        return (StatusCode::FORBIDDEN, "This link has expired. Scan the code in the Web Server window again.").into_response();
    }
    upgrade.max_message_size(MAX_MESSAGE).on_upgrade(move |socket| serve_client(shared, socket))
}

async fn serve_client(shared: Shared, mut socket: WebSocket) {
    let id = shared.clients.next.fetch_add(1, Ordering::Relaxed) + 1;
    let (sender, mut outgoing) = mpsc::unbounded_channel::<String>();
    if let Ok(mut senders) = shared.clients.senders.lock() { senders.insert(id, sender); } else { return; }
    let _ = shared.app.emit_to("main", EVENT, Event::Connect { client: id });
    loop {
        tokio::select! {
            message = outgoing.recv() => match message {
                Some(text) => if socket.send(Message::Text(text.into())).await.is_err() { break },
                None => break,
            },
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Text(text))) => {
                    let _ = shared.app.emit_to("main", EVENT, Event::Message { client: id, message: text.to_string() });
                }
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                Some(Ok(_)) => {}
            },
        }
    }
    if let Ok(mut senders) = shared.clients.senders.lock() { senders.remove(&id); }
    let _ = shared.app.emit_to("main", EVENT, Event::Disconnect { client: id });
}

/// Serve the web build bundled into the app. A development build has no bundled
/// assets, so it forwards to the Vite dev server instead.
async fn asset(State(shared): State<Shared>, uri: Uri) -> Response {
    let path = match uri.path() { "/" | "" => "/index.html", path => path };
    if path.contains("..") { return StatusCode::NOT_FOUND.into_response(); }
    if let Some(asset) = shared.app.asset_resolver().get(path.to_string()) {
        return ([(header::CONTENT_TYPE, asset.mime_type), (header::CACHE_CONTROL, "no-cache".to_string())], asset.bytes).into_response();
    }
    #[cfg(debug_assertions)]
    if let Some(dev) = shared.app.config().build.dev_url.clone() {
        let target = format!("{}{}", dev.as_str().trim_end_matches('/'), uri.path_and_query().map(|p| p.as_str()).unwrap_or("/"));
        if let Ok(response) = reqwest::get(&target).await {
            let status = StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
            let kind = response.headers().get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()).unwrap_or("application/octet-stream").to_string();
            if let Ok(bytes) = response.bytes().await {
                return (status, [(header::CONTENT_TYPE, kind)], bytes.to_vec()).into_response();
            }
        }
    }
    StatusCode::NOT_FOUND.into_response()
}

#[cfg(test)]
mod tests {
    #[test]
    fn qr_code_renders_as_svg() {
        let svg = super::qr_svg("http://192.168.1.20:8420/?k=abc").unwrap();
        assert!(svg.starts_with("<?xml") || svg.starts_with("<svg"));
        assert!(svg.contains("<svg"));
    }

    /// An HTTPS server like the one web_server_start runs, reached by the app's client.
    #[tokio::test]
    async fn app_connects_over_https_only_with_the_linked_certificate() {
        use axum::extract::ws::{Message, WebSocketUpgrade};
        use futures_util::{SinkExt, StreamExt};
        let _ = rustls::crypto::ring::default_provider().install_default();
        let made = rcgen::generate_simple_self_signed(vec!["127.0.0.1".into()]).unwrap();
        let fingerprint = super::hex_sha256(made.cert.der());
        let config = axum_server::tls_rustls::RustlsConfig::from_pem(made.cert.pem().into_bytes(), made.signing_key.serialize_pem().into_bytes()).await.unwrap();
        let router = axum::Router::new().route("/remote/ws", axum::routing::get(|upgrade: WebSocketUpgrade| async move {
            upgrade.on_upgrade(|mut socket| async move {
                while let Some(Ok(Message::Text(text))) = socket.recv().await {
                    if socket.send(Message::Text(format!("echo {text}").into())).await.is_err() { break; }
                }
            })
        }));
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = axum_server::from_tcp_rustls(listener, config).unwrap();
        tokio::spawn(async move { let _ = server.serve(router.into_make_service()).await; });

        let link = format!("https://127.0.0.1:{port}/?k=key&fp={fingerprint}");
        let mut socket = crate::remote_client::open(&crate::remote_client::parse_link(&link).unwrap()).await.unwrap();
        socket.send(tokio_tungstenite::tungstenite::Message::Text("hi".into())).await.unwrap();
        let answer = socket.next().await.unwrap().unwrap();
        assert_eq!(answer.into_text().unwrap().as_str(), "echo hi");

        let wrong = format!("https://127.0.0.1:{port}/?k=key&fp={}", "0".repeat(64));
        let error = crate::remote_client::open(&crate::remote_client::parse_link(&wrong).unwrap()).await.err().unwrap();
        assert!(error.contains("certificate does not match"), "{error}");
    }

    #[test]
    fn certificate_fingerprint_matches_its_pem() {
        let made = rcgen::generate_simple_self_signed(vec!["192.168.1.20".into()]).unwrap();
        assert_eq!(super::pem_fingerprint(&made.cert.pem()).unwrap(), super::hex_sha256(made.cert.der()));
    }
}
