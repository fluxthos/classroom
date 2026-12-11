package app.fluxthos.canvas.shell;

import android.app.Activity;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ServiceWorkerController;
import android.webkit.ServiceWorkerWebSettings;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * Pizarra: one activity, one WebView. It loads the start URL and nothing else in its main frame (AC4); the page is the product. The
 * shell adds the bridge (WebMessageListener scoped to the page's origin), the file picker, the navigation policy, a native offline
 * screen, and two window extras: the screen stays on (AC15) and the system bars are hidden, a swipe from the edge brings them back (AC16).
 */
public final class MainActivity extends Activity implements ShellWebViewClient.Listener, ShellChromeClient.FilePicker {
    private static final String TAG = AndroidPlatform.TAG;
    private static final int REQUEST_FILE = 1;
    private static final int MAX_AUTO_RETRIES = 3;

    private FrameLayout container;
    private WebView webView;
    private ShellChromeClient chromeClient;
    private OfflineView offline;
    private ConnectivityManager.NetworkCallback networkCallback;
    private ValueCallback<Uri[]> fileCallback;
    private boolean loadFailed;
    private boolean retried;
    private int autoRetries;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams attrs = getWindow().getAttributes();
            attrs.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(attrs);
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);

        int board = getColor(R.color.board);
        container = new FrameLayout(this);
        container.setBackgroundColor(board);
        webView = new WebView(this);
        webView.setBackgroundColor(board); // plain board colour until the page paints: no spinner, no flash
        container.addView(webView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(container);
        applyImmersive();

        UrlPolicy policy = new UrlPolicy(BuildConfig.START_URL);
        Platform platform = new AndroidPlatform(this);
        configureWebView(webView.getSettings());
        configureServiceWorkers();
        webView.setWebViewClient(new ShellWebViewClient(policy, platform, this));
        chromeClient = new ShellChromeClient(policy, platform, this);
        webView.setWebChromeClient(chromeClient);
        installBridge(platform, UrlPolicy.originOf(BuildConfig.START_URL));

        webView.loadUrl(BuildConfig.START_URL);
    }

    /** JS and DOM storage on (the page is an app); no file or content access, no mixed content, windows go through onCreateWindow. */
    private static void configureWebView(WebSettings s) {
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportZoom(false); // the board does its own pinch zoom with Pointer Events
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setUseWideViewPort(true);
    }

    /** The page's service worker (D6) controls this WebView too: same offline behaviour as in a browser (AC23). */
    private static void configureServiceWorkers() {
        ServiceWorkerWebSettings sw = ServiceWorkerController.getInstance().getServiceWorkerWebSettings();
        sw.setAllowFileAccess(false);
        sw.setAllowContentAccess(false);
        sw.setBlockNetworkLoads(false);
        sw.setCacheMode(WebSettings.LOAD_DEFAULT);
    }

    /**
     * window.PizarraShell, injected only into frames of the page's origin and answered only for the top frame of exactly that origin
     * (OriginRule). Without a WebView that supports it the page runs as the plain web page (feature-detected on its side, AC6).
     */
    private void installBridge(Platform platform, String origin) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            Log.w(TAG, "This WebView has no WEB_MESSAGE_LISTENER: the page runs without the bridge");
            return;
        }
        final BridgeDispatcher dispatcher = new BridgeDispatcher(platform, new OriginRule(origin), BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE,
            BridgeDispatcher.CONTRACT_VERSION);
        WebViewCompat.addWebMessageListener(webView, BridgeDispatcher.OBJECT_NAME, Collections.singleton(origin),
            (view, message, sourceOrigin, isMainFrame, replyProxy) -> {
                String reply = dispatcher.handle(String.valueOf(sourceOrigin), isMainFrame, message.getData());
                if (reply != null) replyProxy.postMessage(reply);
            });
    }

    // ---- system bars (AC16) -------------------------------------------------------------------------------------------------

    private void applyImmersive() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                controller.hide(WindowInsets.Type.systemBars());
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyImmersive(); // coming back from another app, or after the bars were swiped in and dismissed
    }

    @Override
    protected void onResume() {
        super.onResume();
        applyImmersive();
    }

    // ---- native offline screen (AC19) ---------------------------------------------------------------------------------------

    @Override
    public void onLoadStarted() {
        loadFailed = false;
    }

    @Override
    public void onLoadFailed(LoadFailurePolicy.Failure failure) {
        loadFailed = true;
        if (offline == null) offline = new OfflineView(this, this::retry);
        if (offline.view().getParent() == null) {
            container.addView(offline.view(), new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        offline.show(failure, retried);
        if (failure == LoadFailurePolicy.Failure.OFFLINE) watchNetwork();
    }

    @Override
    public void onLoadFinished() {
        if (loadFailed || offline == null || offline.view().getParent() == null) return;
        container.removeView(offline.view());
        retried = false;
        autoRetries = 0;
        unwatchNetwork();
    }

    private void retry() {
        retried = true;
        loadFailed = false;
        if (offline != null) offline.showLoading();
        webView.loadUrl(BuildConfig.START_URL);
    }

    /**
     * One automatic retry when Android reports that a network became available (no countdown, no timer). Only while offline and
     * only if no network is up right now, so a server error cannot turn into a retry loop; a few tries per episode at most.
     */
    private void watchNetwork() {
        if (networkCallback != null) return;
        ConnectivityManager cm = getSystemService(ConnectivityManager.class);
        if (cm == null || cm.getActiveNetwork() != null) return;
        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network network) {
                runOnUiThread(() -> {
                    unwatchNetwork();
                    if (offline != null && offline.view().getParent() != null && autoRetries < MAX_AUTO_RETRIES) {
                        autoRetries++;
                        retry();
                    }
                });
            }
        };
        try {
            cm.registerDefaultNetworkCallback(networkCallback);
        } catch (RuntimeException e) {
            networkCallback = null;
        }
    }

    private void unwatchNetwork() {
        if (networkCallback == null) return;
        ConnectivityManager cm = getSystemService(ConnectivityManager.class);
        try {
            if (cm != null) cm.unregisterNetworkCallback(networkCallback);
        } catch (RuntimeException e) {
            // already unregistered
        }
        networkCallback = null;
    }

    // ---- file picker (AC8, AC10) --------------------------------------------------------------------------------------------

    @Override
    public boolean pick(ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        if (fileCallback != null) fileCallback.onReceiveValue(null);
        fileCallback = callback;
        String[] accept = params.getAcceptTypes();
        List<String> mime = AcceptTypes.toMimeTypes(accept == null ? Collections.<String>emptyList() : Arrays.asList(accept));
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
        if (mime.size() == 1) {
            intent.setType(mime.get(0));
        } else {
            intent.setType(AcceptTypes.ANY);
            intent.putExtra(Intent.EXTRA_MIME_TYPES, mime.toArray(new String[0]));
        }
        if (params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
            startActivityForResult(intent, REQUEST_FILE);
        } catch (RuntimeException e) {
            Log.w(TAG, "no document picker", e);
            fileCallback = null;
            callback.onReceiveValue(null);
        }
        return true;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQUEST_FILE || fileCallback == null) return;
        ValueCallback<Uri[]> callback = fileCallback;
        fileCallback = null;
        callback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
    }

    // ---- lifecycle ----------------------------------------------------------------------------------------------------------

    @Override
    protected void onDestroy() {
        unwatchNetwork();
        if (fileCallback != null) {
            fileCallback.onReceiveValue(null);
            fileCallback = null;
        }
        chromeClient.discardCatcher();
        container.removeView(webView);
        webView.destroy();
        super.onDestroy();
    }
}
