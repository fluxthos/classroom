package app.fluxthos.canvas.shell;

import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** The file picker for the page's file inputs (AC8, AC10) and window.open, which never opens a window of its own (AC11). */
final class ShellChromeClient extends WebChromeClient {
    interface FilePicker {
        /** Opens the Android document picker; false when it cannot. The callback must be answered exactly once. */
        boolean pick(ValueCallback<Uri[]> callback, FileChooserParams params);
    }

    private final UrlPolicy policy;
    private final Platform platform;
    private final FilePicker picker;
    private WebView catcher;

    ShellChromeClient(UrlPolicy policy, Platform platform, FilePicker picker) {
        this.policy = policy;
        this.platform = platform;
        this.picker = picker;
    }

    @Override
    public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback, FileChooserParams params) {
        return picker.pick(callback, params);
    }

    /**
     * The page asked for a new window. Nothing is shown: a throwaway WebView with scripting off receives the target URL, which then
     * follows the navigation policy (another http(s) URL goes to the default browser, anything else is dropped), and is destroyed.
     */
    @Override
    public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
        if (resultMsg == null || !(resultMsg.obj instanceof WebView.WebViewTransport)) return false;
        discardCatcher();
        final WebView popup = new WebView(view.getContext());
        WebSettings settings = popup.getSettings();
        settings.setJavaScriptEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        popup.setWebViewClient(new WebViewClient() {
            private boolean handled;

            private void follow(String url) {
                if (handled) return;
                handled = true;
                if (policy.decide(url) == UrlPolicy.Decision.EXTERNAL) platform.openExternal(url);
                // not popup.post(): a WebView that was never attached to a window never runs what is posted to it
                new Handler(Looper.getMainLooper()).post(ShellChromeClient.this::discardCatcher);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                follow(request.getUrl().toString());
                return true;
            }

            @Override
            public void onPageStarted(WebView v, String url, Bitmap favicon) {
                follow(url);
            }
        });
        catcher = popup;
        ((WebView.WebViewTransport) resultMsg.obj).setWebView(popup);
        resultMsg.sendToTarget();
        return true;
    }

    void discardCatcher() {
        if (catcher == null) return;
        WebView old = catcher;
        catcher = null;
        old.stopLoading();
        old.destroy();
    }
}
