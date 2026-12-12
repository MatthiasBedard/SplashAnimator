//! The app's side of a PC's Web Server: Window > Connect to Web Server on a tablet.
//!
//! The WebSocket runs here instead of in the webview, so the page's own origin and
//! mixed-content rules do not matter, and an HTTPS server's self-signed certificate is
//! accepted only when its SHA-256 fingerprint matches the one in the link (`fp`).
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use futures_util::{SinkExt, StreamExt};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::CryptoProvider;
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{DigitallySignedStruct, SignatureScheme};
use serde::Serialize;
use tauri::{Emitter, Manager, WebviewWindow};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message;

type Result<T> = std::result::Result<T, String>;
const EVENT: &str = "remote-client";

#[derive(Default)]
pub struct RemoteClient {
    next: AtomicU64,
    current: Mutex<Option<(u64, mpsc::UnboundedSender<Option<String>>)>>,
}

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Event {
    Open { id: u64 },
    Message { id: u64, message: String },
    Close { id: u64, reason: Option<String> },
}

/// Where a Web Server link points: the WebSocket address and, for HTTPS, the certificate fingerprint.
#[derive(Debug, PartialEq)]
pub struct Target { pub socket: String, pub fingerprint: Option<String> }

pub fn parse_link(link: &str) -> Result<Target> {
    let url = url::Url::parse(link.trim()).map_err(|_| "This is not a Web Server link.".to_string())?;
    let secure = match url.scheme() { "https" => true, "http" => false, _ => return Err("A Web Server link starts with http:// or https://.".into()) };
    let host = url.host_str().ok_or("The link has no address.")?;
    let port = url.port_or_known_default().ok_or("The link has no port.")?;
    let query = |name: &str| url.query_pairs().find(|(key, _)| key == name).map(|(_, value)| value.into_owned());
    let key = query("k").filter(|k| !k.is_empty()).ok_or("The link has no access key. Copy it again from the Web Server window.")?;
    let fingerprint = query("fp").map(|fp| fp.to_ascii_lowercase());
    if secure && !fingerprint.as_deref().is_some_and(|fp| fp.len() == 64 && fp.bytes().all(|b| b.is_ascii_hexdigit())) {
        return Err("This HTTPS link has no certificate fingerprint. Copy it again from the Web Server window.".into());
    }
    let mut socket = url::Url::parse(&format!("{}://{host}:{port}/remote/ws", if secure { "wss" } else { "ws" })).map_err(|e| e.to_string())?;
    socket.query_pairs_mut().append_pair("k", &key);
    Ok(Target { socket: socket.into(), fingerprint: if secure { fingerprint } else { None } })
}

pub fn hex_sha256(bytes: &[u8]) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// Trusts exactly one certificate: the PC's, named by its fingerprint in the link.
#[derive(Debug)]
struct Pinned { fingerprint: String, provider: Arc<CryptoProvider> }

impl ServerCertVerifier for Pinned {
    fn verify_server_cert(&self, end_entity: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: &ServerName<'_>, _: &[u8], _: UnixTime)
        -> std::result::Result<ServerCertVerified, rustls::Error> {
        if hex_sha256(end_entity) == self.fingerprint { Ok(ServerCertVerified::assertion()) }
        else { Err(rustls::Error::General("The PC's certificate does not match the link.".into())) }
    }
    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct)
        -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct)
        -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}

pub type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// Open the WebSocket a link points to.
pub async fn open(target: &Target) -> Result<Socket> {
    let connector = match &target.fingerprint {
        None => None,
        Some(fingerprint) => {
            let provider = Arc::new(rustls::crypto::ring::default_provider());
            let config = rustls::ClientConfig::builder_with_provider(provider.clone())
                .with_safe_default_protocol_versions().map_err(|e| e.to_string())?
                .dangerous()
                .with_custom_certificate_verifier(Arc::new(Pinned { fingerprint: fingerprint.clone(), provider }))
                .with_no_client_auth();
            Some(tokio_tungstenite::Connector::Rustls(Arc::new(config)))
        }
    };
    // Snapshots of big projects can be large; the PC is trusted once connected.
    let config = WebSocketConfig::default().max_message_size(Some(1 << 30)).max_frame_size(Some(1 << 30));
    let connect = tokio_tungstenite::connect_async_tls_with_config(target.socket.as_str(), Some(config), true, connector);
    match tokio::time::timeout(std::time::Duration::from_secs(10), connect).await {
        Err(_) => Err("The PC did not answer. Check that both devices are on the same network.".into()),
        Ok(Err(error)) => Err(describe(error)),
        Ok(Ok((socket, _))) => Ok(socket),
    }
}

fn describe(error: tokio_tungstenite::tungstenite::Error) -> String {
    use tokio_tungstenite::tungstenite::Error;
    match error {
        Error::Http(response) if response.status() == 403 => "This link has expired. Scan the code in the Web Server window again.".into(),
        // rustls reports a rejected certificate as an I/O error during the handshake.
        Error::Io(error) if error.to_string().contains("certificate does not match") =>
            "The PC's certificate does not match the link. Copy the link again from the Web Server window.".into(),
        Error::Io(error) => format!("Could not reach the PC: {error}"),
        Error::Tls(error) => format!("Could not set up a secure connection: {error}"),
        other => other.to_string(),
    }
}

/// Connect to the Web Server a link points to, replacing any earlier connection.
/// Returns the connection id that its `remote-client` events carry.
#[tauri::command]
pub fn remote_client_connect(window: WebviewWindow, state: tauri::State<RemoteClient>, link: String) -> Result<u64> {
    let target = parse_link(&link)?;
    let id = state.next.fetch_add(1, Ordering::Relaxed) + 1;
    let (sender, mut outgoing) = mpsc::unbounded_channel::<Option<String>>();
    // Dropping the earlier sender ends the earlier connection.
    *state.current.lock().map_err(|e| e.to_string())? = Some((id, sender));
    let label = window.label().to_string();
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn(async move {
        let emit = |event: Event| { let _ = app.emit_to(label.as_str(), EVENT, event); };
        let mut socket = match open(&target).await {
            Ok(socket) => socket,
            Err(reason) => { emit(Event::Close { id, reason: Some(reason) }); return; }
        };
        emit(Event::Open { id });
        let reason = loop {
            tokio::select! {
                message = outgoing.recv() => match message {
                    Some(Some(text)) => if let Err(error) = socket.send(Message::Text(text.into())).await { break Some(error.to_string()) },
                    Some(None) | None => { let _ = socket.close(None).await; break None }
                },
                incoming = socket.next() => match incoming {
                    Some(Ok(Message::Text(text))) => emit(Event::Message { id, message: text.to_string() }),
                    Some(Ok(Message::Close(_))) | None => break None,
                    Some(Err(error)) => break Some(error.to_string()),
                    Some(Ok(_)) => {}
                },
            }
        };
        emit(Event::Close { id, reason });
    });
    Ok(id)
}

#[tauri::command]
pub fn remote_client_send(state: tauri::State<RemoteClient>, id: u64, message: String) -> Result<()> {
    let current = state.current.lock().map_err(|e| e.to_string())?;
    match current.as_ref() {
        Some((open, sender)) if *open == id => sender.send(Some(message)).map_err(|_| "The PC is not connected.".to_string()),
        _ => Err("The PC is not connected.".into()),
    }
}

#[tauri::command]
pub fn remote_client_close(state: tauri::State<RemoteClient>, id: u64) -> Result<()> {
    let mut current = state.current.lock().map_err(|e| e.to_string())?;
    if current.as_ref().is_some_and(|(open, _)| *open == id) {
        if let Some((_, sender)) = current.take() { let _ = sender.send(None); }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_web_server_links() {
        assert_eq!(parse_link("http://192.168.1.20:8420/?k=abc").unwrap(),
            Target { socket: "ws://192.168.1.20:8420/remote/ws?k=abc".into(), fingerprint: None });
        let fp = "AB".repeat(32);
        assert_eq!(parse_link(&format!(" https://10.0.0.5:9000/?k=abc&fp={fp} ")).unwrap(),
            Target { socket: "wss://10.0.0.5:9000/remote/ws?k=abc".into(), fingerprint: Some(fp.to_ascii_lowercase()) });
        assert!(parse_link("https://10.0.0.5:9000/?k=abc").is_err());
        assert!(parse_link("http://10.0.0.5:9000/").is_err());
        assert!(parse_link("ftp://10.0.0.5/?k=a").is_err());
        assert!(parse_link("not a link").is_err());
    }
}
