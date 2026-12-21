//! The pages plugins run in (apps/editor/src/plugins/sandbox.html and panel.html), served to the
//! main editor window from an address of their own, so the editor's own policy does not apply to
//! them. Each page is sandboxed without an origin: it reaches neither the editor nor the IPC, and
//! its policy closes the network except for the places the plugin declared and the user allowed.
use tauri::{
    http::{header, Method, Request, Response, StatusCode},
    UriSchemeContext, Wry,
};

pub const SCHEME: &str = "splash-plugin";
const WORKER_PAGE: &str = include_str!("../../src/plugins/sandbox.html");
const PANEL_PAGE: &str = include_str!("../../src/plugins/panel.html");
const MAX_PLACES: usize = 8;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Worker,
    Panel,
}

/// Places a plugin may connect to: secure sites, and this computer for local tools. Names below
/// localhost are this app's own addresses, such as its IPC. The same rules as isNetworkOrigin in
/// apps/editor/src/plugins/manifest.ts.
pub fn is_network_origin(value: &str) -> bool {
    if value.len() > 200 {
        return false;
    }
    let Some((scheme, rest)) = value.split_once("://") else {
        return false;
    };
    if !matches!(scheme, "https" | "wss" | "http" | "ws") {
        return false;
    }
    let (host, port) = match rest.split_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (rest, None),
    };
    if let Some(port) = port {
        let digits = !port.is_empty() && port.len() <= 5 && port.bytes().all(|byte| byte.is_ascii_digit());
        if !digits || port.starts_with('0') || !(1..=65535).contains(&port.parse::<u32>().unwrap_or(0)) {
            return false;
        }
    }
    let labels = host.split('.').all(|label| {
        !label.is_empty()
            && label.len() <= 63
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
    });
    if !labels || host.ends_with(".localhost") {
        return false;
    }
    matches!(scheme, "https" | "wss") || host == "localhost" || host == "127.0.0.1"
}

/// The page's policy. apps/editor/src/plugins/sandbox.ts builds the same one for browsers.
fn policy(kind: Kind, places: &[String]) -> String {
    let connect = if places.is_empty() { "'none'".to_string() } else { places.join(" ") };
    let scripts = format!("script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src {connect}");
    match kind {
        Kind::Worker => format!("default-src 'none'; {scripts}; base-uri 'none'; form-action 'none'"),
        Kind::Panel => {
            let media = ["data:", "blob:"]
                .into_iter()
                .chain(places.iter().map(String::as_str).filter(|place| place.starts_with("http")))
                .collect::<Vec<_>>()
                .join(" ");
            format!("default-src 'none'; {scripts}; style-src 'unsafe-inline' {media}; img-src {media}; font-src {media}; media-src {media}; base-uri 'none'; form-action 'none'")
        }
    }
}

fn decode(value: &str) -> Option<String> {
    percent_encoding::percent_decode_str(value).decode_utf8().ok().map(|text| text.into_owned())
}

/// The places in `?connect=`, each checked. Anything else in the address is refused.
fn places(query: Option<&str>) -> Option<Vec<String>> {
    let Some(query) = query else { return Some(Vec::new()) };
    let (key, value) = query.split_once('=')?;
    if key != "connect" || value.contains('&') {
        return None;
    }
    let text = decode(value)?;
    let places: Vec<String> = text.split(' ').filter(|place| !place.is_empty()).map(str::to_owned).collect();
    (places.len() <= MAX_PLACES && places.iter().all(|place| is_network_origin(place))).then_some(places)
}

fn page(label: &str, request: &Request<Vec<u8>>) -> Option<(Kind, Vec<String>)> {
    // Only the main editor runs plugins.
    if label != "main" || request.method() != Method::GET {
        return None;
    }
    let kind = match request.uri().path() {
        "/sandbox" => Kind::Worker,
        "/panel" => Kind::Panel,
        _ => return None,
    };
    Some((kind, places(request.uri().query())?))
}

pub fn serve(context: UriSchemeContext<'_, Wry>, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let Some((kind, places)) = page(context.webview_label(), &request) else {
        return Response::builder().status(StatusCode::NOT_FOUND).body(Vec::new()).unwrap();
    };
    let flags = if kind == Kind::Worker { "sandbox allow-scripts" } else { "sandbox allow-scripts allow-forms" };
    let body = if kind == Kind::Worker { WORKER_PAGE } else { PANEL_PAGE }.replace("<!--splash-csp-->", "");
    Response::builder()
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header(header::CONTENT_SECURITY_POLICY, format!("{flags}; {}", policy(kind, &places)))
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::REFERRER_POLICY, "no-referrer")
        .body(body.into_bytes())
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn network_places_are_secure_sites_or_this_computer() {
        for good in ["https://api.example.com", "wss://live.example.com:8443", "http://localhost:5173", "ws://127.0.0.1:9000", "https://localhost"] {
            assert!(is_network_origin(good), "{good}");
        }
        for bad in [
            "http://example.com", "https://example.com/", "https://example.com/path", "https://*.example.com", "https://EXAMPLE.com",
            "https://ipc.localhost", "http://ipc.localhost", "https://splash-plugin.localhost", "https://example.com:0", "https://example.com:08080",
            "https://example.com:70000", "ftp://example.com", "https://-bad.example.com", "https://user@example.com", "https://example..com",
            "https://example.com:", "javascript://x", "",
        ] {
            assert!(!is_network_origin(bad), "{bad}");
        }
    }

    #[test]
    fn the_policy_matches_the_browser_sandbox() {
        // The same strings as tests/plugin-sandbox.test.ts expects from sandboxPolicy.
        assert_eq!(policy(Kind::Worker, &[]), "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'");
        assert_eq!(
            policy(Kind::Panel, &["https://api.example.com".into(), "wss://live.example.com".into()]),
            "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src https://api.example.com wss://live.example.com; style-src 'unsafe-inline' data: blob: https://api.example.com; img-src data: blob: https://api.example.com; font-src data: blob: https://api.example.com; media-src data: blob: https://api.example.com; base-uri 'none'; form-action 'none'"
        );
    }

    fn get(path: &str) -> Request<Vec<u8>> {
        Request::builder().uri(format!("http://splash-plugin.localhost{path}")).body(Vec::new()).unwrap()
    }

    #[test]
    fn serves_only_its_pages_to_the_main_editor_with_checked_places() {
        assert_eq!(page("main", &get("/sandbox")), Some((Kind::Worker, vec![])));
        assert_eq!(page("main", &get("/sandbox?connect=")), Some((Kind::Worker, vec![])));
        assert_eq!(
            page("main", &get("/panel?connect=https%3A%2F%2Fapi.example.com%20http%3A%2F%2Flocalhost%3A3000")),
            Some((Kind::Panel, vec!["https://api.example.com".into(), "http://localhost:3000".into()]))
        );
        assert_eq!(page("script-playback", &get("/sandbox")), None);
        assert_eq!(page("main", &get("/")), None);
        assert_eq!(page("main", &get("/sandbox?connect=https%3A%2F%2Fipc.localhost")), None);
        assert_eq!(page("main", &get("/sandbox?connect=http%3A%2F%2Fexample.com")), None);
        assert_eq!(page("main", &get("/sandbox?other=1")), None);
        assert_eq!(page("main", &get("/sandbox?connect=&connect=https%3A%2F%2Fa.example.com")), None);
        let nine = (0..9).map(|index| format!("https%3A%2F%2Fs{index}.example.com")).collect::<Vec<_>>().join("%20");
        assert_eq!(page("main", &get(&format!("/sandbox?connect={nine}"))), None);
    }

    #[test]
    fn pages_carry_no_policy_of_their_own() {
        for page in [WORKER_PAGE, PANEL_PAGE] {
            assert!(page.contains("<!--splash-csp-->"));
            assert!(!page.contains("Content-Security-Policy"));
        }
    }
}
