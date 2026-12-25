package cn.wyl.ops;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Insets;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Collections;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public final class MainActivity extends Activity implements HostKeys.Store {
    private final ExecutorService workers = Executors.newFixedThreadPool(6);
    private final ExecutorService input = Executors.newSingleThreadExecutor();
    private WebView web;
    private SharedPreferences knownHosts;
    private Documents documents;
    private Client client;
    private Devices devices;
    private AlertDialog prompt;
    private volatile boolean closed;

    @SuppressLint("SetJavaScriptEnabled")
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            new AlertDialog.Builder(this)
                    .setMessage("请先更新 Android System WebView，再重新打开客户端。")
                    .setPositiveButton("关闭", (dialog, which) -> finish())
                    .setOnCancelListener(dialog -> finish()).show();
            return;
        }
        knownHosts = getSharedPreferences("known_hosts", MODE_PRIVATE);
        documents = new Documents(this);
        devices = new Devices(this);
        client = new Client(new HostKeys(this), documents, devices, new SecretVault(getSharedPreferences("secret_vault", MODE_PRIVATE)));
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebViewClient(new LocalContent(this));
        web.setWebChromeClient(new WebChromeClient());
        WebViewCompat.addWebMessageListener(web, "WylAndroid", Collections.singleton(LocalContent.ORIGIN),
                (view, message, origin, mainFrame, reply) -> {
                    if (mainFrame && !closed && LocalContent.ORIGIN.equals(origin.toString())) {
                        receive(message.getData(), reply);
                    }
                });
        if (Build.VERSION.SDK_INT >= 35) {
            web.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(web);
        // Let the selected terminal take hardware keyboard input even before a tap.
        web.setFocusableInTouchMode(true);
        web.requestFocus();
        web.loadUrl(LocalContent.INDEX);
    }

    private void receive(String message, JavaScriptReplyProxy reply) {
        if (message == null) return;
        try {
            JSONObject request = new JSONObject(message);
            String id = request.getString("id");
            String method = request.getString("method");
            JSONObject params = request.optJSONObject("params");
            ExecutorService queue = Client.isTerminalInput(method) ? input : workers;
            queue.execute(() -> {
                try {
                    Object result = client.invoke(method, params == null ? new JSONObject() : params,
                            event -> post(reply, event));
                    post(reply, new JSONObject().put("id", id)
                            .put("result", result == null ? JSONObject.NULL : result));
                } catch (Exception e) {
                    try {
                        post(reply, new JSONObject().put("id", id).put("error", Client.error(e)));
                    } catch (JSONException impossible) {
                        throw new AssertionError(impossible);
                    }
                }
            });
        } catch (JSONException ignored) {
            // Invalid messages have no request ID to correlate.
        }
    }

    private void post(JavaScriptReplyProxy reply, JSONObject message) {
        String encoded = message.toString();
        runOnUiThread(() -> {
            if (!closed) reply.postMessage(encoded);
        });
    }

    @Override public String read(String address) {
        return knownHosts.getString(address, null);
    }

    @Override public java.util.Map<String, String> listAll() {
        java.util.Map<String, String> out = new java.util.LinkedHashMap<>();
        for (java.util.Map.Entry<String, ?> entry : knownHosts.getAll().entrySet()) {
            if (entry.getValue() instanceof String) {
                out.put(entry.getKey(), (String) entry.getValue());
            }
        }
        return out;
    }

    @Override public void remove(String address) {
        knownHosts.edit().remove(address).apply();
    }

    @Override public boolean approve(String address, String fingerprint) {
        CompletableFuture<Boolean> decision = new CompletableFuture<>();
        runOnUiThread(() -> {
            if (closed || decision.isDone()) return;
            prompt = new AlertDialog.Builder(this)
                    .setTitle("确认服务器身份")
                    .setMessage("第一次连接 " + address + "，请向管理员核对主机密钥指纹。\n\n" + fingerprint)
                    .setNegativeButton("取消", (d, which) -> decision.complete(false))
                    .setPositiveButton("信任并连接", (d, which) -> decision.complete(true))
                    .setOnDismissListener(d -> decision.complete(false))
                    .show();
        });
        try {
            return decision.get(90, TimeUnit.SECONDS) && !closed
                    && knownHosts.edit().putString(address, fingerprint).commit();
        } catch (Exception cancelled) {
            decision.cancel(true);
            runOnUiThread(() -> { if (prompt != null) prompt.dismiss(); });
            return false;
        }
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(request, permissions, grants);
        if (devices != null) devices.onPermissions(request, grants);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (documents != null) documents.onResult(request, result, data);
    }

    @Override protected void onDestroy() {
        closed = true;
        if (prompt != null) prompt.dismiss();
        if (documents != null) documents.close();
        input.shutdownNow();
        workers.shutdownNow();
        if (client != null) new Thread(client::close, "ssh-cleanup").start();
        if (web != null) {
            WebViewCompat.removeWebMessageListener(web, "WylAndroid");
            web.destroy();
        }
        super.onDestroy();
    }
}
