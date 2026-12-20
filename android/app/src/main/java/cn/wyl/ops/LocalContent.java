package cn.wyl.ops;

import android.content.Context;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

import java.io.ByteArrayInputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/** Only the local application bundle can load. No redirects, frames or remote requests. */
final class LocalContent extends WebViewClient {
    static final String ORIGIN = "https://" + WebViewAssetLoader.DEFAULT_DOMAIN;
    static final String INDEX = ORIGIN + "/app/index.html";

    private final WebViewAssetLoader loader;

    LocalContent(Context context) {
        loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/app/", new WebViewAssetLoader.AssetsPathHandler(context))
                .build();
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        return true;
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        String url = request.getUrl().toString();
        if (url.startsWith(ORIGIN + "/app/") && "GET".equals(request.getMethod())
                && (!request.isForMainFrame() || INDEX.equals(url))) {
            WebResourceResponse response = loader.shouldInterceptRequest(request.getUrl());
            if (response != null && response.getData() != null) {
                // Old Android MIME maps can serve modules/WASM as application/octet-stream.
                String path = request.getUrl().getPath();
                if (path.endsWith(".js")) response.setMimeType("text/javascript");
                if (path.endsWith(".css")) response.setMimeType("text/css");
                if (path.endsWith(".wasm")) response.setMimeType("application/wasm");
                Map<String, String> headers = new HashMap<>();
                headers.put("Content-Security-Policy", "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; "
                        + "style-src 'self' 'unsafe-inline'; font-src 'self' data:; "
                        + "img-src 'self' data: blob:; connect-src 'self' ws://127.0.0.1:*; "
                        + "base-uri 'none'; object-src 'none'; "
                        + "frame-src 'none'; frame-ancestors 'none'; form-action 'none'");
                headers.put("X-Content-Type-Options", "nosniff");
                headers.put("Cache-Control", "no-store");
                response.setResponseHeaders(headers);
                return response;
            }
        }
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }
}
