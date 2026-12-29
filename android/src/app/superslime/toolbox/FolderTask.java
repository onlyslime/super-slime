package app.superslime.toolbox;

import android.net.Uri;
import android.os.CancellationSignal;
import android.os.OperationCanceledException;

import java.lang.ref.WeakReference;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/** Single-use picker session. A paused picker must survive its own activity transition. */
final class FolderTask {
    interface Listener { void folderEvent(FolderTask task, String state, String data); }

    private static final Pattern ID = Pattern.compile("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}");
    // Bound even a provider ignoring CancellationSignal across activity recreation.
    private static final AtomicBoolean READING = new AtomicBoolean();
    private enum Stage { NEW, PICKER, READY, RUNNING, FINISHED }

    final String id;
    private final int depth, limit;
    private final CancellationSignal signal = new CancellationSignal();
    private Stage stage = Stage.NEW;
    private Uri pending;
    private Thread reader;
    private volatile boolean cancelled;
    Runnable expiry;

    private FolderTask(String id, int depth, int limit) {
        this.id = id;
        this.depth = depth;
        this.limit = limit;
    }

    static FolderTask create(String id, double depth, double limit) {
        if (id == null || id.length() != 36 || !ID.matcher(id).matches()
                || depth != (int) depth || limit != (int) limit
                || depth < 1 || depth > FolderScan.MAX_DEPTH || limit < 1 || limit > FolderScan.MAX_ITEMS) return null;
        return new FolderTask(id, (int) depth, (int) limit);
    }

    synchronized boolean launch() {
        if (stage != Stage.NEW || cancelled) return false;
        stage = Stage.PICKER;
        return true;
    }

    synchronized boolean select(Uri uri) {
        if (stage != Stage.PICKER || uri == null || cancelled) return false;
        pending = uri;
        stage = Stage.READY;
        return true;
    }

    synchronized boolean picking() { return stage == Stage.PICKER; }
    synchronized boolean ready() { return stage == Stage.READY; }
    synchronized boolean running() { return stage == Stage.RUNNING; }
    boolean cancelled() { return cancelled; }

    synchronized boolean cancel(String expectedId) {
        if (!id.equals(expectedId) || stage == Stage.FINISHED) return false;
        cancelled = true;
        pending = null;
        return true;
    }

    synchronized boolean finish() {
        if (stage == Stage.FINISHED) return false;
        stage = Stage.FINISHED;
        pending = null;
        Thread active = reader;
        reader = null;
        if (active != null && active.isAlive()) {
            active.interrupt();
            // Provider cancellation may make a blocking Binder call. Keep it off
            // both the main Looper and the WebView's JavaScript interface thread.
            new Thread(signal::cancel, "folder-cancel").start();
        }
        return true;
    }

    synchronized boolean start(boolean foreground, FolderScan.Query query, Consumer<Runnable> ui, Listener listener) {
        if (!foreground || stage != Stage.READY || cancelled || pending == null || !READING.compareAndSet(false, true)) return false;
        final Uri root = pending;
        pending = null;
        stage = Stage.RUNNING;
        final WeakReference<Listener> owner = new WeakReference<>(listener);
        reader = new Thread(() -> {
            String state, data;
            try {
                data = FolderScan.read(root, depth, limit, signal, query,
                        System.nanoTime() + FolderScan.MAX_MILLIS * 1_000_000L,
                        n -> deliver(owner, ui, "progress", Integer.toString(n)));
                state = "done";
            } catch (OperationCanceledException stopped) {
                state = "cancelled";
                data = "";
            } catch (RuntimeException failure) {
                state = "error";
                data = "timeout".equals(failure.getMessage()) ? "timeout" : "provider";
            } finally {
                READING.set(false);
            }
            deliver(owner, ui, state, data);
        }, "folder-scan");
        try { reader.start(); }
        catch (RuntimeException unavailable) { READING.set(false); reader = null; return false; }
        return true;
    }

    private void deliver(WeakReference<Listener> owner, Consumer<Runnable> ui, String state, String data) {
        if (cancelled || !running()) return;
        ui.accept(() -> {
            Listener current = owner.get();
            if (current != null && !cancelled && running()) current.folderEvent(this, state, data);
        });
    }
}
