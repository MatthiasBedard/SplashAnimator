import SwiftUI
import WebKit

@main
struct SplashPlayerApp: App {
    var body: some Scene {
        WindowGroup {
            if let animation = Bundle.main.url(forResource: "index", withExtension: "html") {
                AnimationView(animation: animation)
                    .background(Color(red: 0.125, green: 0.137, blue: 0.165))
            } else {
                Text("The bundled animation could not be loaded.")
            }
        }
    }
}

struct AnimationView: UIViewRepresentable {
    @Environment(\.scenePhase) private var scenePhase
    let animation: URL

    func makeCoordinator() -> Navigation {
        Navigation(animation: animation)
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        // Saved games and settings stay on the device.
        configuration.websiteDataStore = .default()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.isOpaque = false
        webView.scrollView.isScrollEnabled = false
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.loadFileURL(animation, allowingReadAccessTo: animation)
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        if scenePhase != .active {
            webView.pauseAllMediaPlayback(completionHandler: nil)
            webView.evaluateJavaScript("window.dispatchEvent(new Event('splash-app-pause'))", completionHandler: nil)
        } else {
            webView.evaluateJavaScript("window.dispatchEvent(new Event('splash-app-resume'))", completionHandler: nil)
        }
    }

    static func dismantleUIView(_ webView: WKWebView, coordinator: Navigation) {
        webView.pauseAllMediaPlayback(completionHandler: nil)
        webView.evaluateJavaScript("window.dispatchEvent(new Event('splash-app-pause'))", completionHandler: nil)
        webView.stopLoading()
        webView.navigationDelegate = nil
        webView.uiDelegate = nil
    }

    final class Navigation: NSObject, WKNavigationDelegate, WKUIDelegate {
        private let animation: URL

        init(animation: URL) {
            self.animation = animation
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            let isBundledAnimation = action.targetFrame?.isMainFrame == true &&
                action.request.url == animation
            decisionHandler(isBundledAnimation ? .allow : .cancel)
        }

        // Links the movie opens go to the browser.
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url, ["https", "http", "mailto"].contains(url.scheme ?? "") {
                UIApplication.shared.open(url)
            }
            return nil
        }
    }
}
