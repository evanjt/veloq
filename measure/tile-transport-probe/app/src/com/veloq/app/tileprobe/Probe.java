package com.veloq.app.tileprobe;

import android.app.Activity;
import android.app.Instrumentation;
import android.net.Uri;
import android.net.http.SslCertificate;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebMessagePortCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.security.MessageDigest;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Draws no window: the page runs in a detached WebView and reports through the bridge. */
public class Probe extends Instrumentation {
    private Bundle args;
    private WebView web;
    private final CountDownLatch done = new CountDownLatch(1);
    private final StringBuilder sslLog = new StringBuilder();
    private final StringBuilder console = new StringBuilder();
    private volatile String result = "";
    private int sslCalls;
    private byte[] tile;
    private String tileBase64;

    @Override
    public void onCreate(Bundle arguments) {
        args = arguments;
        start();
    }

    private String arg(String key, String fallback) {
        String value = args.getString(key);
        return value == null ? fallback : value;
    }

    @Override
    public void onStart() {
        tile = new byte[30000];
        long state = 0x9e3779b97f4a7c15L;
        for (int i = 0; i < tile.length; i++) {
            state ^= state << 13;
            state ^= state >>> 7;
            state ^= state << 17;
            tile[i] = (byte) state;
        }
        tileBase64 = Base64.encodeToString(tile, Base64.NO_WRAP);
        runOnMainSync(this::load);
        boolean finished = false;
        try {
            finished = done.await(Long.parseLong(arg("timeout", "180")), TimeUnit.SECONDS);
        } catch (InterruptedException ignored) {
        }
        Bundle out = new Bundle();
        out.putString("finished", String.valueOf(finished));
        out.putString("sslCalls", String.valueOf(sslCalls));
        out.putString("sslLog", sslLog.toString());
        out.putString("console", console.toString());
        out.putString("json", result);
        finish(Activity.RESULT_OK, out);
    }

    private static String sha256(byte[] bytes) throws Exception {
        StringBuilder hex = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(bytes)) {
            hex.append(String.format("%02x", b));
        }
        return hex.toString();
    }

    private void load() {
        final String wanted = arg("fp", "");
        final Handler main = new Handler(Looper.getMainLooper());
        web = new WebView(getTargetContext());
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setMixedContentMode("never".equals(arg("mixed", "always"))
                ? WebSettings.MIXED_CONTENT_NEVER_ALLOW
                : WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                console.append(message.message()).append(" @").append(message.lineNumber()).append(" ; ");
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                sslCalls++;
                String verdict = "cancel";
                try {
                    Uri url = Uri.parse(error.getUrl());
                    // The framework hands the DER out only through the saved state before API 29.
                    byte[] der = SslCertificate.saveState(error.getCertificate()).getByteArray("x509-certificate");
                    boolean ours = "127.0.0.1".equals(url.getHost()) && der != null && sha256(der).equals(wanted);
                    if (ours) verdict = "proceed";
                } catch (Exception e) {
                    verdict = "cancel " + e;
                }
                sslLog.append(error.getUrl()).append(" primary=").append(error.getPrimaryError())
                        .append(' ').append(verdict).append(" ; ");
                if (verdict.equals("proceed")) handler.proceed(); else handler.cancel();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                openChannel(main);
            }
        });
        web.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public void done(String json) {
                result = json;
                done.countDown();
            }

            @JavascriptInterface
            public String features() {
                return "arrayBuffer=" + WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)
                        + " listener=" + WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
                        + " channel=" + WebViewFeature.isFeatureSupported(WebViewFeature.CREATE_WEB_MESSAGE_CHANNEL)
                        + " postMessage=" + WebViewFeature.isFeatureSupported(WebViewFeature.POST_WEB_MESSAGE);
            }
        }, "probe");
        try (InputStream in = getContext().getAssets().open("page.html")) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            for (int n; (n = in.read(chunk)) > 0; ) bytes.write(chunk, 0, n);
            String html = bytes.toString("UTF-8")
                    .replace("__FIRST__", arg("first", "main"))
                    .replace("__DELAY__", arg("d", "0"))
                    .replace("__ROUNDS__", arg("rounds", "3"));
            web.loadDataWithBaseURL("https://veloq.fit/", html, "text/html", "UTF-8", null);
        } catch (Exception e) {
            result = "load failed " + e;
            done.countDown();
        }
    }

    /** A request is `<id>|<delay ms>|<t or b>`; the answer carries the id back in front of the tile. */
    private void openChannel(final Handler main) {
        final boolean binary = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER);
        final WebMessagePortCompat[] ports = WebViewCompat.createWebMessageChannel(web);
        ports[0].setWebMessageCallback(main, new WebMessagePortCompat.WebMessageCallbackCompat() {
            @Override
            public void onMessage(final WebMessagePortCompat port, WebMessageCompat message) {
                final String[] parts = message.getData().split("\\|");
                Runnable answer = () -> {
                    if (parts[2].equals("b") && binary) {
                        ByteBuffer framed = ByteBuffer.allocate(4 + tile.length).order(ByteOrder.LITTLE_ENDIAN);
                        framed.putInt(Integer.parseInt(parts[0])).put(tile);
                        port.postMessage(new WebMessageCompat(framed.array()));
                    } else {
                        port.postMessage(new WebMessageCompat(parts[0] + "|" + tileBase64));
                    }
                };
                main.postDelayed(answer, Long.parseLong(parts[1]));
            }
        });
        WebViewCompat.postWebMessage(web, new WebMessageCompat("port", new WebMessagePortCompat[] {ports[1]}),
                Uri.parse("https://veloq.fit"));
    }
}
