package app.superslime.toolbox;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.OpenableColumns;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import static app.superslime.toolbox.WebResponses.denied;

/** A single, signed in-package HTML document. No external navigation or generic message dispatcher. */
public final class MainActivity extends Activity implements FolderTask.Listener, ShareIntent.Listener, DoiTask.Listener {
    private static final int OPEN = 101;
    private static final int CREATE = 102;
    private static final int TREE = 103;
    private static final String BRIDGE = "SuperSlimeAndroid";

    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean(false);
    private volatile boolean foreground;
    private volatile boolean trusted;
    private volatile boolean closed;
    private ClipboardManager clipboard;
    private final PasteRequest paste = new PasteRequest(busy, SystemClock::elapsedRealtime);
    private AlertDialog pasteDialog;
    private Runnable pasteTimeout;
    private WebView web;
    private ValueCallback<Uri[]> openResult;
    private boolean multiple;
    private PendingFile pending;
    private PendingFile writing;
    private volatile FolderTask folder;
    private volatile ShareIntent share;
    private volatile DoiTask doi;
    private AlertDialog doiDialog;
    private Runnable doiTimeout;
    private ValueCallback<Uri[]> sharedResult;
    private Runnable shareExpiry;
    private boolean pageReady;
    private final StagedSave.Receiver receiving = new StagedSave.Receiver();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private Runnable expiry;
    private int backToken;
    private boolean awaitingBack;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        Intent launch = getIntent();
        if (ShareIntent.handles(launch)) {
            setIntent(new Intent(Intent.ACTION_MAIN));
            if (state == null && (launch.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0)
                receiveShare(launch);
        }
        writer.execute(() -> StagedSave.cleanOnce(getCacheDir()));
        try {
            showLocalToolbox();
        } catch (RuntimeException | IOException failure) {
            showFailure("无法载入本地工具箱。请检查 Android 系统 WebView 是否可用，或重新安装完整的应用包。");
        }
    }

    private void showFailure(String reason) {
        trusted = false;
        awaitingBack = false;
        pageReady = false;
        stopPaste();
        stopDoi();
        discardShare();
        if (closed || isFinishing()) return;
        LinearLayout panel = new LinearLayout(this);
        int gap = (int) (24 * getResources().getDisplayMetrics().density);
        panel.setPadding(gap, gap * 3, gap, gap);
        panel.setOrientation(LinearLayout.VERTICAL);
        TextView title = new TextView(this);
        title.setText("super-slime");
        title.setTextSize(22);
        panel.addView(title);
        TextView message = new TextView(this);
        message.setPadding(0, gap, 0, gap);
        message.setText(reason);
        message.setTextSize(16);
        panel.addView(message);
        Button retry = new Button(this);
        retry.setText("重新打开");
        retry.setOnClickListener(v -> {
            if (busy.get()) message("请先完成文件操作");
            else recreate();
        });
        panel.addView(retry);
        setContentView(panel);
    }

    // Check runtime features, not package identifiers, to support vendor WebViews.
    private void checkPage(WebView view, int tries) {
        if (closed || view != web || !trusted) return;
        if (!foreground) {
            view.postDelayed(() -> checkPage(view, tries), 1000);
            return;
        }
        view.evaluateJavascript(PageMessages.READY, response -> {
            if (closed || view != web || !trusted) return;
            if ("true".equals(response)) {
                pageReady = true;
                announceShare();
                return;
            }
            if (tries > 0) view.postDelayed(() -> checkPage(view, tries - 1), 500);
            else showFailure("页面未能启动。请更新 Android 系统 WebView，再重新打开工具箱。");
        });
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void showLocalToolbox() throws IOException {
        WebView.setWebContentsDebuggingEnabled(false);
        web = new WebView(this);
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        web.setBackgroundColor(dark ? 0xff191715 : 0xfffcfbf9);
        web.setSaveEnabled(false);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setGeolocationEnabled(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(true); // WebChromeClient declines creation.
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setBlockNetworkLoads(false); // LocalPage accepts only pinned component URLs.
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setSaveFormData(false);
        CookieManager.getInstance().setAcceptCookie(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new LocalPage());
        web.setWebChromeClient(new LocalChrome());
        web.addJavascriptInterface(new Bridge(), BRIDGE);
        FrameLayout frame = new FrameLayout(this);
        frame.addView(web, new FrameLayout.LayoutParams(-1, -1));
        if (Build.VERSION.SDK_INT >= 35) {
            frame.setOnApplyWindowInsetsListener((view, insets) -> {
                view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
                return insets.consumeSystemWindowInsets();
            });
        }
        setContentView(frame);
        web.loadDataWithBaseURL(BridgePolicy.ORIGIN, readEntry(), "text/html", "UTF-8", BridgePolicy.ORIGIN);
    }

    private String readEntry() throws IOException {
        try (InputStream input = getAssets().open("index.html");
             ByteArrayOutputStream buffer = new ByteArrayOutputStream(128 * 1024)) {
            byte[] block = new byte[16384];
            for (int n; (n = input.read(block)) != -1;) {
                if (buffer.size() + n > 24 * 1024 * 1024) throw new IOException();
                buffer.write(block, 0, n);
            }
            return buffer.toString(StandardCharsets.UTF_8.name());
        }
    }

    private final class LocalPage extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
        @Override public boolean shouldOverrideUrlLoading(WebView view, String url) { return true; }
        @Override public void onPageStarted(WebView view, String url, Bitmap icon) {
            trusted = false;
            stopPaste();
            stopDoi();
            if (pageReady) discardShare();
            pageReady = false;
            stopFolder();
            if (!BridgePolicy.ORIGIN.equals(url)) {
                view.removeJavascriptInterface(BRIDGE);
                view.stopLoading();
            }
        }
        @Override public void onPageFinished(WebView view, String url) {
            trusted = !closed && view == web && BridgePolicy.ORIGIN.equals(url) && BridgePolicy.ORIGIN.equals(view.getUrl());
            if (trusted) checkPage(view, 12);
        }
        @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view == web) {
                web = null;
                trusted = false;
                stopPaste();
                stopDoi();
                stopFolder();
                openResult = null;
                discardTransfer();
                if (pending != null) pending.release();
                pending = null;
                busy.set(writing != null);
                if (view.getParent() instanceof FrameLayout) ((FrameLayout) view.getParent()).removeView(view);
                view.destroy();
                showFailure("系统已停止当前页面，未保存的结果无法恢复。请重新打开工具箱，分批处理较大的文件。");
            }
            return true;
        }
        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            if (closed) return denied();
            // WebView invokes this callback even for inline data: fonts and images.
            // CSP limits their contexts. A top-level load can only receive the signed entry.
            String scheme = request.getUrl().getScheme();
            if (!request.isForMainFrame() && "data".equals(scheme)) return null;
            if (request.isForMainFrame() && "GET".equals(request.getMethod()) &&
                    (BridgePolicy.ORIGIN.equals(request.getUrl().toString()) || "data".equals(scheme))) {
                try {
                    return new WebResourceResponse("text/html", "UTF-8", getAssets().open("index.html"));
                } catch (IOException broken) {
                    return denied();
                }
            }
            if (!BridgePolicy.allowedRequest(BuildProfile.ORIGINS,
                    request.getUrl().toString(), request.getMethod(), request.isForMainFrame())) return denied();
            if (!BridgePolicy.pinned(BuildProfile.URLS, request.getUrl().toString())) return denied();
            return PackSource.open(request);
        }
    }

    private final class LocalChrome extends WebChromeClient {
        @Override public void onPermissionRequest(PermissionRequest request) { request.deny(); }
        @Override public boolean onConsoleMessage(android.webkit.ConsoleMessage message) { return true; }
        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            int mode = params.getMode();
            String[] types = params.getAcceptTypes();
            if (ShareIntent.dedicated(types)) {
                openShared(callback, types, mode == FileChooserParams.MODE_OPEN_MULTIPLE);
                return true;
            }
            // Never fall through to an unrelated system picker if a vendor
            // WebView omitted our one-off accept marker.
            ShareIntent currentShare = share;
            if (currentShare != null && currentShare.armed()) {
                finishShare(currentShare, "invalid", null);
                callback.onReceiveValue(null);
                return true;
            }
            if (!available() || (mode != FileChooserParams.MODE_OPEN && mode != FileChooserParams.MODE_OPEN_MULTIPLE)
                    || !busy.compareAndSet(false, true)) {
                callback.onReceiveValue(null);
                return true;
            }
            openResult = callback;
            multiple = mode == FileChooserParams.MODE_OPEN_MULTIPLE;
            try {
                startActivityForResult(Documents.open(multiple), OPEN);
            } catch (RuntimeException unavailable) {
                finishOpen(null);
                message("系统文件选择器不可用");
            }
            return true;
        }
    }

    @Override protected void onNewIntent(Intent incoming) {
        super.onNewIntent(incoming);
        if (!ShareIntent.handles(incoming) || closed) return;
        // The framework may redeliver launcher Intents. Retain only a bounded
        // request, never a second copy of the full sender-controlled Intent.
        setIntent(new Intent(Intent.ACTION_MAIN));
        receiveShare(incoming);
    }

    private static ShareIntent.Grant grants(Context app) {
        return uri -> app.checkUriPermission(uri, android.os.Process.myPid(), android.os.Process.myUid(),
                Intent.FLAG_GRANT_READ_URI_PERMISSION) == PackageManager.PERMISSION_GRANTED;
    }

    private void receiveShare(Intent incoming) {
        if (share != null && share.expired(SystemClock.elapsedRealtime())) finishShare(share, "timeout", null);
        try {
            ShareIntent request = ShareIntent.incoming(incoming, grants(getApplicationContext()),
                    SystemClock.elapsedRealtime(), busy.get(), share);
            if (request == null) {
                message("请先完成当前文件操作或确认首页的分享");
                return;
            }
            share = request;
            expireShare(share, ShareIntent.OFFER_MS);
            announceShare();
        } catch (RuntimeException malformed) {
            message("请选择有读取授权的本机文件，最多 32 份。也可从首页手动选择");
        }
    }

    private void announceShare() {
        ShareIntent ticket = share;
        if (!pageReady || !available() || ticket == null || !ticket.offered()) return;
        if (ticket.expired(SystemClock.elapsedRealtime())) finishShare(ticket, "timeout", null);
        else shareEvent(ticket, "offer");
    }

    private void expireShare(ShareIntent ticket, long delay) {
        if (shareExpiry != null) ui.removeCallbacks(shareExpiry);
        shareExpiry = () -> finishShare(ticket, "timeout", null);
        ui.postDelayed(shareExpiry, delay);
    }

    private void shareEvent(ShareIntent ticket, String state) {
        // Values are an app-generated UUID, bounded integer and local state name.
        if (!closed && trusted && web != null) web.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('super-slime-share',{detail:{id:'" + ticket.id
                        + "',count:" + ticket.count + ",state:'" + state + "'}}));", null);
    }

    private void openShared(ValueCallback<Uri[]> callback, String[] types, boolean multiple) {
        ShareIntent ticket = share;
        long now = SystemClock.elapsedRealtime();
        if (ticket == null || !ticket.accepts(types, now)) {
            callback.onReceiveValue(null);
            return;
        }
        if (!multiple || !available() || !busy.compareAndSet(false, true)) {
            finishShare(ticket, "busy", null);
            callback.onReceiveValue(null);
            return;
        }
        sharedResult = callback;
        Context app = getApplicationContext();
        ContentResolver resolver = app.getContentResolver();
        if (!ticket.start(types, now, grants(app), (uri, columns, signal) -> {
            if (!ShareIntent.fileType(resolver.getType(uri))) throw new IllegalArgumentException();
            signal.throwIfCanceled();
            return resolver.query(uri, columns, null, null, null, signal);
        }, ui::post, this)) {
            finishShare(ticket, "busy", null);
            return;
        }
        expireShare(ticket, ShareIntent.CHECK_MS);
    }

    @Override public void shared(ShareIntent ticket, String state, Uri[] uris) {
        if (ticket != share) return;
        if (!available() || ticket.declined()) finishShare(ticket, "cancelled", null);
        else if (ticket.expired(SystemClock.elapsedRealtime())) finishShare(ticket, "timeout", null);
        else finishShare(ticket, state, uris);
    }

    private void discardShare() {
        if (share != null) finishShare(share, "cancelled", null);
    }

    private void finishShare(ShareIntent ticket, String state, Uri[] uris) {
        if (ticket != share || !ticket.close(ticket.id)) return;
        share = null;
        if (shareExpiry != null) ui.removeCallbacks(shareExpiry);
        shareExpiry = null;
        ValueCallback<Uri[]> callback = sharedResult;
        sharedResult = null;
        if (callback != null) busy.set(false);
        if (uris == null) shareEvent(ticket, state);
        if (callback != null) callback.onReceiveValue(uris);
    }

    private static final class PendingFile {
        final String name;
        final String mime;
        final String encoded;
        final StagedSave staged;
        PendingFile(String name, String mime, String encoded) {
            this.name = BridgePolicy.filename(name);
            this.mime = BridgePolicy.mime(mime);
            this.encoded = encoded;
            this.staged = null;
        }
        PendingFile(StagedSave staged) {
            this.name = staged.name;
            this.mime = staged.mime;
            this.encoded = null;
            this.staged = staged;
        }
        void writeTo(OutputStream stream) throws IOException {
            if (staged != null) staged.copyTo(stream);
            else BridgePolicy.writeDecoded(encoded, stream);
        }
        void release() { if (staged != null) staged.close(); }
    }

    private boolean available() { return !closed && foreground && trusted; }

    // JS interface callbacks run on WebView's bridge thread. Lifecycle callbacks
    // run on the UI thread. Only the short, bounded staging calls share this lock.
    private void stopExpiry() {
        if (expiry != null) ui.removeCallbacks(expiry);
        expiry = null;
    }

    private void armExpiry() {
        stopExpiry();
        expiry = new Runnable() {
            @Override public void run() {
                synchronized (receiving) {
                    if (expiry == this) discardTransfer();
                }
            }
        };
        ui.postDelayed(expiry, 120000);
    }

    private boolean discardTransfer() {
        synchronized (receiving) {
            stopExpiry();
            if (!receiving.discard()) return false;
            busy.set(false);
            return true;
        }
    }

    private void scheduleDoiTimeout(DoiTask task, int millis) {
        if (doiTimeout != null) ui.removeCallbacks(doiTimeout);
        doiTimeout = () -> finishDoi(task, new DoiTask.Result("timeout"));
        ui.postDelayed(doiTimeout, millis);
    }

    private boolean mayAsk() { return available() && !isFinishing() && !isDestroyed(); }

    private void showDoi(DoiTask task) {
        if (task != doi) return;
        if (task.doi == null) { finishDoi(task, new DoiTask.Result("invalid")); return; }
        if (!task.ask(mayAsk())) { finishDoi(task, new DoiTask.Result("cancelled")); return; }
        try {
            doiDialog = new AlertDialog.Builder(this).setTitle("向 Crossref 查询文献？")
                    .setMessage(DoiSource.prompt(task.doi))
                    .setNegativeButton("取消", (dialog, which) -> finishDoi(task, new DoiTask.Result("cancelled")))
                    .setPositiveButton("查询文献", (dialog, which) -> {
                        if (task != doi) return;
                        if (!mayAsk()) { finishDoi(task, new DoiTask.Result("cancelled")); return; }
                        if (!task.approve(true, DoiSource::lookup, ui::post, this)) {
                            finishDoi(task, new DoiTask.Result("unavailable"));
                            return;
                        }
                        scheduleDoiTimeout(task, DoiTask.GET_MS);
                    })
                    .setOnCancelListener(dialog -> finishDoi(task, new DoiTask.Result("cancelled")))
                    .create();
            doiDialog.setOnDismissListener(dialog -> {
                if (task == doi && task.asking()) finishDoi(task, new DoiTask.Result("cancelled"));
            });
            doiDialog.show();
            scheduleDoiTimeout(task, DoiTask.ASK_MS);
        } catch (RuntimeException unavailable) {
            finishDoi(task, new DoiTask.Result("unavailable"));
        }
    }

    @Override public void doiComplete(DoiTask task, DoiTask.Result result) {
        finishDoi(task, mayAsk() ? result : new DoiTask.Result("cancelled"));
    }

    private void stopDoi() {
        DoiTask current = doi;
        if (current != null) {
            current.cancel(current.id);
            finishDoi(current, new DoiTask.Result("cancelled"));
        }
    }

    private void finishDoi(DoiTask task, DoiTask.Result result) {
        if (task != doi) return;
        DoiTask.Result finalResult = task.finish(result);
        if (finalResult == null) return;
        doi = null;
        if (doiTimeout != null) ui.removeCallbacks(doiTimeout);
        doiTimeout = null;
        AlertDialog dialog = doiDialog;
        doiDialog = null;
        if (dialog != null && dialog.isShowing()) {
            try { dialog.dismiss(); }
            catch (RuntimeException dismissed) { /* Activity window already detached. */ }
        }
        event(finalResult.event(task.id));
    }

    public final class Bridge {
        @JavascriptInterface public boolean requestDoi(String id, String value) {
            if (!available()) return false;
            DoiTask task = DoiTask.create(id, value);
            if (task == null || !busy.compareAndSet(false, true)) return false;
            doi = task;
            ui.post(() -> showDoi(task));
            return true;
        }

        @JavascriptInterface public boolean cancelDoi(String id) {
            DoiTask task = doi;
            if (task == null || !task.cancel(id)) return false;
            ui.post(() -> finishDoi(task, new DoiTask.Result("cancelled")));
            return true;
        }

        @JavascriptInterface public boolean resolveShare(String id, boolean accept) {
            ShareIntent ticket = share;
            if (!available() || ticket == null) return false;
            if (!accept) {
                if (!ticket.decline(id)) return false;
                ui.post(() -> finishShare(ticket, "cancelled", null));
                return true;
            }
            if (busy.get() || !ticket.confirm(id, SystemClock.elapsedRealtime())) return false;
            ui.post(() -> {
                if (ticket == share && ticket.armed()) expireShare(ticket, ShareIntent.ARM_MS);
            });
            return true;
        }

        @JavascriptInterface public boolean startFolderScan(String id, double depth, double limit) {
            FolderTask task = FolderTask.create(id, depth, limit);
            if (task == null || !available() || !busy.compareAndSet(false, true)) return false;
            folder = task;
            runOnUiThread(() -> {
                if (folder != task) return;
                if (!available() || !task.launch()) {
                    finishFolder(task, "error", "paused");
                    return;
                }
                try { startActivityForResult(Documents.tree(), TREE); }
                catch (RuntimeException unsupported) { finishFolder(task, "error", "picker"); }
            });
            return true;
        }

        @JavascriptInterface public boolean cancelFolderScan(String id) {
            FolderTask task = folder;
            if (task == null || !task.cancel(id)) return false;
            runOnUiThread(() -> {
                // While the picker owns the screen, consume its result before
                // freeing this request code for the next task.
                if (!task.picking()) finishFolder(task, "cancelled", "");
            });
            return true;
        }

        // Synchronous read on the WebView bridge thread. Never start a poll or touch the UI.
        @JavascriptInterface public String systemSnapshot(String scope) {
            if (!available()) return "";
            String json = new SystemSnapshot(getApplicationContext()).read(scope);
            return available() ? json : "";
        }

        @JavascriptInterface public String beginSave(String name, String mime, double size) {
            synchronized (receiving) {
                if (!available() || !busy.compareAndSet(false, true)) return "";
                try {
                    String id = receiving.begin(getCacheDir(), name, mime, size);
                    if (id.isEmpty()) busy.set(false);
                    else armExpiry();
                    return id;
                } catch (IOException | RuntimeException failure) {
                    discardTransfer();
                    busy.set(false);
                    return "";
                }
            }
        }

        @JavascriptInterface public boolean appendSave(String id, String chunk) {
            synchronized (receiving) {
                if (!receiving.owns(id)) return false;
                try {
                    if (available() && receiving.append(id, chunk)) {
                        armExpiry();
                        return true;
                    }
                } catch (IOException | RuntimeException ignored) { /* discard partial result */ }
                discardTransfer();
                return false;
            }
        }

        @JavascriptInterface public boolean finishSave(String id) {
            synchronized (receiving) {
                if (!receiving.owns(id)) return false;
                StagedSave ready = null;
                try {
                    if (available()) ready = receiving.finish(id);
                    if (ready != null) {
                        // Detach before launching ACTION_CREATE_DOCUMENT. Its onPause()
                        // must not discard the file entrusted to the system picker.
                        stopExpiry();
                        PendingFile file = new PendingFile(ready);
                        runOnUiThread(() -> startSave(file));
                        return true;
                    }
                } catch (IOException | RuntimeException failure) {
                    if (ready != null) {
                        ready.close();
                        busy.set(false);
                    }
                }
                discardTransfer();
                return false;
            }
        }

        @JavascriptInterface public boolean abortSave(String id) {
            synchronized (receiving) {
                return receiving.owns(id) && discardTransfer();
            }
        }

        @JavascriptInterface public boolean saveBase64(String name, String mime, String base64) {
            if (!available() || BridgePolicy.decodedBytes(base64) < 0 || !busy.compareAndSet(false, true)) return false;
            PendingFile file = new PendingFile(name, mime, base64);
            runOnUiThread(() -> startSave(file));
            return true;
        }

        @JavascriptInterface public boolean copyText(String text) {
            if (!available() || !BridgePolicy.plainText(text) || clipboard == null) return false;
            try {
                clipboard.setPrimaryClip(ClipData.newPlainText("super-slime", text));
                return true;
            } catch (RuntimeException denied) {
                return false;
            }
        }

        @JavascriptInterface public boolean requestPaste() {
            if (clipboard == null) return false;
            PasteRequest.Ticket ticket = paste.begin(MainActivity.this::available);
            if (ticket == null) return false;
            if (ui.post(() -> showPaste(ticket))) return true;
            // The UI Looper is shutting down. No dialog was presented.
            paste.finish(ticket, false, PasteRequest.CANCELLED, () -> false, () -> null);
            return false;
        }
    }

    private void showPaste(PasteRequest.Ticket ticket) {
        if (!paste.show(ticket, mayAsk())) {
            finishPaste(ticket, false, PasteRequest.CANCELLED);
            return;
        }
        try {
            pasteDialog = new AlertDialog.Builder(this)
                    .setTitle("从剪贴板粘贴")
                    .setMessage("允许将当前剪贴板中的一段文字交给工具箱？")
                    .setPositiveButton("粘贴", (dialog, which) -> finishPaste(ticket, true, ""))
                    .setNegativeButton("取消", (dialog, which) -> finishPaste(ticket, false, PasteRequest.CANCELLED))
                    .setOnCancelListener(dialog -> finishPaste(ticket, false, PasteRequest.CANCELLED))
                    .create();
            pasteDialog.setOnDismissListener(dialog -> finishPaste(ticket, false, PasteRequest.CANCELLED));
            pasteDialog.show();
            pasteTimeout = () -> finishPaste(ticket, false, PasteRequest.EXPIRED);
            if (!ui.postDelayed(pasteTimeout, paste.remaining(ticket))) stopPaste();
        } catch (RuntimeException invalidWindow) {
            finishPaste(ticket, false, "无法显示粘贴确认，请重新打开工具");
        }
    }

    private void stopPaste() {
        PasteRequest.Ticket ticket = paste.current();
        if (ticket != null) finishPaste(ticket, false, PasteRequest.CANCELLED);
    }

    private void finishPaste(PasteRequest.Ticket ticket, boolean consent, String error) {
        String script = paste.finish(ticket, consent, error, this::mayAsk, () -> clipboard.getPrimaryClip());
        if (script == null) return;
        if (pasteTimeout != null) ui.removeCallbacks(pasteTimeout);
        pasteTimeout = null;
        AlertDialog dialog = pasteDialog;
        pasteDialog = null;
        if (dialog != null) {
            try {
                dialog.setOnDismissListener(null);
                dialog.setOnCancelListener(null);
                if (dialog.isShowing()) dialog.dismiss();
            } catch (RuntimeException detached) { /* Activity window already gone. */ }
        }
        // PasteRequest already released its own busy flag. Never release it again.
        if (!closed && trusted && web != null) web.evaluateJavascript(script, null);
    }

    private void startSave(PendingFile file) {
        if (!available()) { file.release(); finishSave(file.name, false, "应用未在前台"); return; }
        pending = file;
        try {
            startActivityForResult(Documents.create(file.name, file.mime), CREATE);
        } catch (RuntimeException unavailable) {
            pending = null;
            file.release();
            finishSave(file.name, false, "系统保存对话框不可用");
        }
    }

    private void startSelectedFolder() {
        FolderTask task = folder;
        if (task == null || !task.ready() || !foreground) return;
        if (!available() || task.cancelled()) {
            finishFolder(task, "cancelled", "");
            return;
        }
        ContentResolver resolver = getApplicationContext().getContentResolver();
        // No openInputStream, write, persisted grant, absolute path or user-provided URI.
        if (!task.start(true, (children, columns, signal) ->
                resolver.query(children, columns, null, null, null, signal), ui::post, this)) {
            finishFolder(task, "error", "busy");
            return;
        }
        task.expiry = () -> finishFolder(task, "error", "timeout");
        ui.postDelayed(task.expiry, FolderScan.MAX_MILLIS);
        folderEvent(task, "progress", "0");
    }

    @Override public void folderEvent(FolderTask task, String state, String data) {
        if (folder != task) return;
        if (!available()) { finishFolder(task, "error", "paused"); return; }
        if ("progress".equals(state)) {
            if (web != null) web.evaluateJavascript(PageMessages.folder(task.id, state, data), null);
        } else finishFolder(task, state, data);
    }

    private void finishFolder(FolderTask task, String state, String data) {
        if (folder != task || !task.finish()) return;
        folder = null;
        if (task.expiry != null) ui.removeCallbacks(task.expiry);
        task.expiry = null;
        if (task.cancelled()) { state = "cancelled"; data = ""; }
        event(PageMessages.folder(task.id, state, data));
    }

    private void stopFolder() {
        FolderTask task = folder;
        if (task != null) finishFolder(task, "cancelled", "");
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (closed) return;
        boolean success = resultCode == RESULT_OK && data != null;
        if (requestCode == TREE) {
            FolderTask task = folder;
            if (task == null || !task.picking()) return;
            if (!success || task.cancelled()) { finishFolder(task, "cancelled", ""); return; }
            Uri uri;
            try { uri = Documents.selectedTree(data); }
            catch (RuntimeException invalid) { uri = null; }
            if (!task.select(uri)) { finishFolder(task, "error", "denied"); return; }
            // onActivityResult commonly runs before onResume. In that case the
            // selected URI waits only until the next foreground transition.
            startSelectedFolder();
        } else if (requestCode == OPEN && openResult != null) {
            if (!success) { finishOpen(null); return; }
            try {
                finishOpen(Documents.selected(data, getPackageName(), multiple));
            } catch (RuntimeException invalid) {
                finishOpen(null);
                message("请选择有效文件，一次最多 " + (multiple ? BridgePolicy.MAX_FILES : 1) + " 个");
            }
        } else if (requestCode == CREATE && pending != null) {
            PendingFile file = pending;
            pending = null;
            Uri uri = success ? data.getData() : null;
            if (!Documents.allowed(uri, getPackageName())) {
                file.release();
                finishSave(file.name, false, success ? "目标位置无效" : "已取消");
                return;
            }
            writing = file;
            writer.execute(() -> {
                boolean ok;
                try (OutputStream output = getContentResolver().openOutputStream(uri, "w")) {
                    if (output == null) throw new IOException();
                    file.writeTo(output);
                    output.flush();
                    ok = true;
                } catch (IOException | RuntimeException failure) {
                    ok = false;
                } finally { file.release(); }
                final boolean result = ok;
                String display = result ? chosenName(uri, file.name) : file.name;
                runOnUiThread(() -> {
                    if (writing != file) return;
                    writing = null;
                    finishSave(display, result, result ? "" : "写入失败，目标位置可能有未完成文件");
                });
            });
        }
    }

    private String chosenName(Uri uri, String fallback) {
        try (Cursor cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) return BridgePolicy.filename(cursor.getString(0));
        } catch (RuntimeException unavailable) {
            // A write-only provider need not expose the final display name.
        }
        return fallback;
    }

    private void finishOpen(Uri[] uris) {
        ValueCallback<Uri[]> callback = openResult;
        openResult = null;
        busy.set(false);
        if (callback != null) callback.onReceiveValue(uris);
    }

    private void finishSave(String name, boolean ok, String error) { event(PageMessages.save(ok, name, error)); }

    private void event(String js) {
        busy.set(false);
        if (closed || !trusted || web == null) return;
        web.evaluateJavascript(js, null);
    }

    private void message(String text) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show();
    }

    @Override public void onBackPressed() {
        if (paste.current() != null) { stopPaste(); return; }
        if (doi != null) { stopDoi(); return; }
        if (web == null || !trusted || closed) { super.onBackPressed(); return; }
        if (awaitingBack) return;
        awaitingBack = true;
        int token = ++backToken;
        web.evaluateJavascript(PageMessages.BACK,
                answer -> handleBack(token, "true".equals(answer)));
        web.postDelayed(() -> handleBack(token, false), 1800);
    }

    private void handleBack(int token, boolean handled) {
        if (closed || !awaitingBack || token != backToken) return;
        awaitingBack = false;
        if (!handled && foreground) super.onBackPressed();
    }

    @Override protected void onResume() {
        super.onResume();
        foreground = true;
        if (web != null) web.onResume();
        startSelectedFolder();
        announceShare();
    }
    @Override protected void onPause() {
        foreground = false;
        stopPaste();
        stopDoi();
        ShareIntent offered = share;
        if (offered != null && !offered.offered()) discardShare();
        FolderTask current = folder;
        if (current != null && current.running()) finishFolder(current, "error", "paused");
        discardTransfer();
        if (web != null) web.onPause();
        super.onPause();
    }
    @Override protected void onDestroy() {
        closed = true;
        trusted = false;
        stopPaste();
        stopDoi();
        discardShare();
        stopFolder();
        discardTransfer();
        if (pending != null) pending.release();
        pending = null;
        if (openResult != null) finishOpen(null);
        writer.shutdownNow();
        if (writing != null) writing.release();
        writing = null;
        if (web != null) {
            web.removeJavascriptInterface(BRIDGE);
            web.stopLoading();
            web.setWebChromeClient(null);
            web.setWebViewClient(null);
            if (web.getParent() instanceof FrameLayout) ((FrameLayout) web.getParent()).removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
