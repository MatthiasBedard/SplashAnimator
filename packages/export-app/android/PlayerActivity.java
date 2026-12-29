package com.splashanimator.player;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Insets;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;

public final class PlayerActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net/";
    private static final int BACKGROUND = 0xff20232a;
    private WebView player;
    private FrameLayout content;

    @Override
    protected void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        // Playing with a controller does not touch the screen.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        content = new FrameLayout(this);
        content.setBackgroundColor(BACKGROUND);
        content.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            } else {
                view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        player = new WebView(this);
        player.setBackgroundColor(BACKGROUND);
        WebSettings settings = player.getSettings();
        settings.setJavaScriptEnabled(true);
        // Saved games and settings.
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUseWideViewPort(true);
        player.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // Links the movie opens go to the browser, and only after a touch or key press.
                String scheme = request.getUrl().getScheme();
                if (request.hasGesture() && ("https".equals(scheme) || "http".equals(scheme) || "mailto".equals(scheme))
                        && !request.getUrl().toString().startsWith(ORIGIN)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
                    } catch (ActivityNotFoundException ignored) {
                        // No app opens this link.
                    }
                }
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if ("GET".equals(request.getMethod())) {
                    String url = request.getUrl().toString();
                    try {
                        if ((ORIGIN + "index.html").equals(url)) {
                            return new WebResourceResponse("text/html", "UTF-8", getAssets().open("index.html"));
                        }
                        if ((ORIGIN + "player.js").equals(url)) {
                            return new WebResourceResponse("text/javascript", "UTF-8", getAssets().open("player.js"));
                        }
                    } catch (IOException ignored) {
                        // Missing bundled resources must not fall through to the network.
                    }
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                    Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
        });
        content.addView(player, new FrameLayout.LayoutParams(-1, -1));
        setContentView(content);
        player.loadUrl(ORIGIN + "index.html");
        // Keys and controller buttons go to the focused view.
        player.requestFocus();
    }

    @Override
    protected void onPause() {
        player.evaluateJavascript("window.dispatchEvent(new Event('splash-app-pause'));", null);
        player.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        player.onResume();
        player.evaluateJavascript("window.dispatchEvent(new Event('splash-app-resume'));", null);
    }

    @Override
    protected void onDestroy() {
        content.removeView(player);
        player.destroy();
        super.onDestroy();
    }
}
