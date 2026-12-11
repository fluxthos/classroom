package app.fluxthos.canvas.shell;

import android.graphics.Bitmap;
import android.net.http.SslError;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Navigation and load failures of the page. Every navigation goes through UrlPolicy (AC11): in-app URLs load in place, other http(s)
 * main-frame navigations go to the default browser, everything else is dropped. A web card's iframe may load any http(s) URL in place.
 * Only main-frame failures reach the offline screen (AC19).
 */
final class ShellWebViewClient extends WebViewClient {
    interface Listener {
        void onLoadStarted();

        void onLoadFailed(LoadFailurePolicy.Failure failure);

        void onLoadFinished();
    }

    private final UrlPolicy policy;
    private final Platform platform;
    private final Listener listener;

    ShellWebViewClient(UrlPolicy policy, Platform platform, Listener listener) {
        this.policy = policy;
        this.platform = platform;
        this.listener = listener;
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        String url = request.getUrl().toString();
        switch (policy.decide(url)) {
            case STAY:
                return false;
            case EXTERNAL:
                if (!request.isForMainFrame()) return false; // a web card's iframe loads in place
                platform.openExternal(url);
                return true;
            default: // BLOCK: nothing is launched, nothing is loaded
                return true;
        }
    }

    @Override
    public void onPageStarted(WebView view, String url, Bitmap favicon) {
        listener.onLoadStarted();
    }

    @Override
    public void onPageFinished(WebView view, String url) {
        listener.onLoadFinished();
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        report(LoadFailurePolicy.classify(request.isForMainFrame(), 0, false, true));
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
        report(LoadFailurePolicy.classify(request.isForMainFrame(), response.getStatusCode(), false, false));
    }

    @Override
    public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
        handler.cancel(); // a certificate problem is never clicked through
        report(LoadFailurePolicy.classify(policy.decide(error.getUrl()) == UrlPolicy.Decision.STAY, 0, true, false));
    }

    private void report(LoadFailurePolicy.Failure failure) {
        if (failure != LoadFailurePolicy.Failure.NONE) listener.onLoadFailed(failure);
    }
}
