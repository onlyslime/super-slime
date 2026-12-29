package app.superslime.toolbox;

import org.json.JSONException;
import org.json.JSONObject;

import java.lang.ref.WeakReference;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import java.util.function.LongSupplier;
import java.util.regex.Pattern;

/** The UI thread grants consent once. Each task owns at most one worker and one GET. */
final class DoiTask {
    static final int ASK_MS = 120_000, GET_MS = 15_000;
    private static final Pattern ID = Pattern.compile("[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}");
    private static final Pattern DOI = Pattern.compile("10\\.[0-9]{4,9}/[-._;()/:a-zA-Z0-9]+");
    private static final AtomicBoolean READING = new AtomicBoolean();
    interface Query { Result get(DoiTask task); }
    interface Listener { void doiComplete(DoiTask task, Result result); }

    static final class Result {
        final String state;
        final String json;
        Result(String state) { this(state, ""); }
        Result(String state, String json) {
            this.state = state;
            this.json = "ok".equals(state) ? json : "";
        }

        String event(String id) {
            try {
                String detail = new JSONObject().put("id", id).put("state", state).put("json", json).toString();
                // This JSON literal is the sole nonconstant part of the script.
                return "window.dispatchEvent(new CustomEvent('super-slime-doi',{detail:"
                        + detail.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
                                .replace("<", "\\u003c").replace(">", "\\u003e")
                        + "}));";
            } catch (JSONException impossible) { throw new IllegalStateException(impossible); }
        }
    }

    private enum State { NEW, ASKING, RUNNING, FINISHED }
    final String id, doi;
    private State stage = State.NEW;
    private boolean cancelled, dispatched;
    private final LongSupplier clock;
    private long deadline;
    private Thread worker;
    private Runnable disconnect;

    private DoiTask(String id, String doi, LongSupplier clock) {
        this.clock = clock;
        this.id = id;
        this.doi = doi;
    }

    static boolean valid(String value) {
        if (value == null || value.length() > 255 || !DOI.matcher(value).matches()) return false;
        String[] parts = value.split("/", -1);
        for (String part : parts) if (part.isEmpty() || part.equals(".") || part.equals("..")) return false;
        for (int i = value.indexOf('/') + 1; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9') return true;
        }
        return false;
    }

    static DoiTask create(String id, String doi) { return create(id, doi, System::nanoTime); }

    static DoiTask create(String id, String doi, LongSupplier clock) {
        if (id == null || id.length() != 36 || !ID.matcher(id).matches()) return null;
        // Never retain an overlong or invalid value until the UI catches up.
        return new DoiTask(id, valid(doi) ? doi : null, clock);
    }

    synchronized boolean ask(boolean foreground) {
        if (!foreground || stage != State.NEW || cancelled || doi == null) return false;
        stage = State.ASKING;
        deadline = clock.getAsLong() + ASK_MS * 1_000_000L;
        return true;
    }

    synchronized boolean asking() { return stage == State.ASKING; }
    synchronized boolean expired() { return deadline != 0 && clock.getAsLong() - deadline >= 0; }
    synchronized boolean active() { return stage == State.RUNNING && !cancelled && !expired(); }
    synchronized boolean cancel(String expected) {
        if (!id.equals(expected) || stage == State.FINISHED || cancelled) return false;
        cancelled = true;
        return true;
    }

    // Even an accidentally repeated invocation by the adapter cannot start a
    // second request. A late worker can never reuse an expired consent.
    synchronized boolean claim() {
        if (!active() || dispatched || Thread.currentThread() != worker) return false;
        dispatched = true;
        return true;
    }
    synchronized boolean track(Runnable close) {
        if (!active() || !dispatched || disconnect != null) return false;
        disconnect = close;
        return true;
    }
    synchronized void release() { disconnect = null; }

    synchronized boolean approve(boolean foreground, Query source, Consumer<Runnable> ui, Listener listener) {
        if (!foreground || !asking() || cancelled || expired() || !READING.compareAndSet(false, true)) return false;
        stage = State.RUNNING;
        deadline = clock.getAsLong() + GET_MS * 1_000_000L;
        WeakReference<Listener> owner = new WeakReference<>(listener);
        worker = new Thread(() -> {
            Result reply;
            try { reply = active() ? source.get(this) : new Result("cancelled"); }
            catch (RuntimeException failed) { reply = new Result("error"); }
            finally { READING.set(false); }
            Result result = reply;
            ui.accept(() -> {
                Listener target = owner.get();
                synchronized (DoiTask.this) {
                    if (target == null || stage != State.RUNNING || cancelled) return;
                }
                target.doiComplete(this, result);
            });
        }, "doi-lookup");
        try { worker.start(); return true; }
        catch (RuntimeException failure) { READING.set(false); return false; }
    }

    synchronized Result finish(Result result) {
        if (stage == State.FINISHED) return null;
        stage = State.FINISHED;
        Thread active = worker;
        worker = null;
        Runnable close = disconnect;
        disconnect = null;
        if (active != null && active.isAlive()) active.interrupt();
        // The platform TLS stack may block disconnect. Do not block the UI.
        if (close != null) new Thread(close, "doi-stop").start();
        if (cancelled) return new Result("cancelled");
        return expired() ? new Result("timeout") : result;
    }
}
