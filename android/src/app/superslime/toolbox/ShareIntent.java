package app.superslime.toolbox;

import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.CancellationSignal;
import android.os.OperationCanceledException;
import android.provider.OpenableColumns;

import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/** One short-lived, read-only offer. No storage paths or provider data cross the JS bridge. */
final class ShareIntent {
    interface Grant { boolean canRead(Uri uri); }
    interface Query { Cursor get(Uri uri, String[] columns, CancellationSignal signal); }
    interface Listener { void shared(ShareIntent ticket, String state, Uri[] files); }

    static final int MAX_FILES = 32;
    static final long MAX_FILE = 64L * 1024 * 1024;
    static final long MAX_TOTAL = 128L * 1024 * 1024;
    static final int OFFER_MS = 120_000, ARM_MS = 4_000, CHECK_MS = 12_000;
    static final String PICKER = "application/x-super-slime-share-";
    private static final String[] COLUMNS = { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
    private static final Pattern MEDIA = Pattern.compile(
            "/(?:external|external_primary|[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4})/(?:(?:images|video|audio)/media|file|downloads)/[0-9]{1,19}");
    private static final Pattern BAD_NAME = Pattern.compile("[/\\\\\\p{Cc}\\p{Cs}\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069]");
    private static final Pattern TYPES = Pattern.compile(
            "(?:image|audio|video|text)/(?:\\*|[a-z0-9][a-z0-9._+-]{0,94})|application/(?:pdf|zip|x-zip-compressed|json|jsonl|x-ndjson|xml|octet-stream|msword|vnd.ms-excel|vnd.openxmlformats-officedocument\\.(?:wordprocessingml.document|spreadsheetml.sheet))");
    private static final Pattern SUFFIX = Pattern.compile(
            "(?i)\\.(?:jpg|jpeg|png|gif|bmp|webp|svg|avif|heic|heif|tif|tiff|ico|mp3|mp4|m4a|aac|wav|webm|opus|ogg|flac|mov|mkv|m4v|avi|3gp|srt|vtt|pdf|docx?|xlsx?|csv|tsv|json|jsonl|ndjson|xml|yaml|yml|html?|md|markdown|txt|log|sql|tex|bib|zip)$");
    // A provider ignoring cancellation must not allow unbounded worker creation.
    private static final AtomicBoolean READING = new AtomicBoolean();
    private enum State { OFFERED, ARMED, READING, CLOSED }
    private State state = State.OFFERED;
    private final CancellationSignal signal = new CancellationSignal();
    private Uri[] uris;
    private Thread worker;
    private long expires;
    private boolean declined;
    final String id = UUID.randomUUID().toString();
    final int count;

    private ShareIntent(Uri[] items, long now) {
        uris = items;
        count = items.length;
        expires = now + OFFER_MS;
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("invalid"); }

    // Only _local_ Android system documents and MediaStore items. Untrusted
    // FileProviders, the cloud photo picker, tree URLs, raw paths and explicit
    // user/profile IDs are deliberately outside this import surface.
    private static Uri local(Object raw) {
        if (!(raw instanceof Uri)) throw invalid();
        String value = raw.toString();
        if (value.length() > 2048) throw invalid();
        Uri uri = Uri.parse(value);
        if (!"content".equals(uri.getScheme()) || uri.getQuery() != null || uri.getFragment() != null) throw invalid();
        String authority = uri.getEncodedAuthority();
        String path = uri.getEncodedPath();
        if (path == null) throw invalid();
        if ("media".equals(authority)) {
            if (!MEDIA.matcher(path).matches()) throw invalid();
            return uri;
        }
        if (!path.startsWith("/document/") || path.indexOf('/', 10) >= 0) throw invalid();
        String doc = Uri.decode(path.substring(10));
        if ("com.android.providers.media.documents".equals(authority) && doc.matches("(?:image|video|audio|document):[0-9]{1,19}")) return uri;
        if ("com.android.providers.downloads.documents".equals(authority) && doc.matches("(?:msf:)?[0-9]{1,19}")) return uri;
        if (!"com.android.externalstorage.documents".equals(authority) || !doc.matches("(?:primary|[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}):.+")) throw invalid();
        String[] names = doc.substring(doc.indexOf(':') + 1).split("/", -1);
        for (String name : names) {
            if (name.isEmpty() || name.equals(".") || name.equals("..") || BAD_NAME.matcher(name).find()) throw invalid();
        }
        return uri;
    }

    static boolean handles(Intent intent) {
        return intent != null && (Intent.ACTION_SEND.equals(intent.getAction()) || Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction()));
    }

    static boolean fileType(String mime) {
        return mime != null && mime.length() <= 128 && TYPES.matcher(mime.toLowerCase(Locale.ROOT)).matches();
    }

    /** Called for both a cold launch and onNewIntent. Grant checks query the
     * platform only. No provider is contacted until a user presses accept. */
    @SuppressWarnings("deprecation")
    static ShareIntent incoming(Intent intent, Grant grant, long now, boolean busy, ShareIntent current) {
        if (busy || current != null) return null;
        if (!handles(intent) || intent.getData() != null || intent.getSelector() != null) throw invalid();
        boolean multiple = Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction());
        int limit = multiple ? MAX_FILES : 1;
        int flags = intent.getFlags();
        if ((flags & Intent.FLAG_GRANT_READ_URI_PERMISSION) == 0 ||
                (flags & (Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
                        | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)) != 0) throw invalid();
        String mime = intent.getType();
        if (!(multiple && "*/*".equals(mime)) && !fileType(mime)) throw invalid();
        List<Uri> entries = new ArrayList<>();
        if (intent.hasExtra(Intent.EXTRA_STREAM)) {
            Object stream = intent.getExtras().get(Intent.EXTRA_STREAM);
            if (multiple) {
                if (!(stream instanceof ArrayList)) throw invalid();
                ArrayList<?> values = (ArrayList<?>) stream;
                if (values.isEmpty() || values.size() > limit) throw invalid();
                for (Object value : values) entries.add(local(value));
            } else entries.add(local(stream));
        }
        ClipData clip = intent.getClipData();
        if (clip != null) {
            boolean haveStream = !entries.isEmpty();
            int count = clip.getItemCount();
            if (count < 1 || count > limit || haveStream && count != entries.size()) throw invalid();
            for (int i = 0; i < count; i++) {
                ClipData.Item item = clip.getItemAt(i);
                if (item.getIntent() != null) throw invalid();
                Uri uri = local(item.getUri());
                if (!haveStream) entries.add(uri);
                else if (!entries.get(i).equals(uri)) throw invalid();
            }
        }
        if (entries.isEmpty() || new LinkedHashSet<>(entries).size() != entries.size()) throw invalid();
        for (Uri item : entries) if (!grant.canRead(item)) throw invalid();
        return new ShareIntent(entries.toArray(new Uri[0]), now);
    }

    static boolean dedicated(String[] types) {
        if (types != null) for (String type : types) if (type != null && type.startsWith(PICKER)) return true;
        return false;
    }
    synchronized boolean decline(String token) {
        if (!id.equals(token) || state == State.CLOSED || declined) return false;
        declined = true;
        return true;
    }
    synchronized boolean declined() { return declined; }
    synchronized boolean offered() { return state == State.OFFERED && !declined; }
    synchronized boolean armed() { return state == State.ARMED && !declined; }
    synchronized boolean expired(long now) { return now >= expires; }

    synchronized boolean confirm(String token, long now) {
        if (!id.equals(token) || !offered() || expired(now)) return false;
        state = State.ARMED;
        expires = now + ARM_MS;
        return true;
    }

    synchronized boolean accepts(String[] types, long now) {
        return armed() && !expired(now) && types != null && types.length == 1 && (PICKER + id).equals(types[0]);
    }

    private static void check(CancellationSignal signal, long deadline) {
        if (signal.isCanceled() || Thread.currentThread().isInterrupted()) throw new OperationCanceledException();
        if (System.nanoTime() >= deadline) throw new IllegalStateException("timeout");
    }

    // Metadata checks run on a dedicated worker only after explicit approval.
    static void validate(Uri[] files, Grant grant, Query query, CancellationSignal signal, long deadline) {
        long total = 0;
        for (Uri uri : files) {
            check(signal, deadline);
            if (!grant.canRead(uri)) throw invalid();
            try (Cursor cursor = query.get(uri, COLUMNS.clone(), signal)) {
                check(signal, deadline);
                if (cursor == null || !cursor.moveToFirst()) throw invalid();
                int label = cursor.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME);
                int size = cursor.getColumnIndexOrThrow(OpenableColumns.SIZE);
                if (cursor.getType(label) != Cursor.FIELD_TYPE_STRING || cursor.getType(size) != Cursor.FIELD_TYPE_INTEGER)
                    throw new IllegalStateException("size");
                String name = cursor.getString(label);
                long bytes = cursor.getLong(size);
                if (name == null || name.length() > 255 || name.lastIndexOf('.') < 1 ||
                        BAD_NAME.matcher(name).find() || !SUFFIX.matcher(name).find() || cursor.moveToNext()) throw invalid();
                if (bytes < 0 || bytes > MAX_FILE || (total += bytes) > MAX_TOTAL) throw new IllegalStateException("size");
            }
            check(signal, deadline);
        }
    }

    synchronized boolean start(String[] types, long now, Grant grant, Query query, Consumer<Runnable> ui, Listener listener) {
        if (!accepts(types, now) || !READING.compareAndSet(false, true)) return false;
        state = State.READING;
        expires = now + CHECK_MS;
        Uri[] files = uris;
        uris = null;
        WeakReference<Listener> target = new WeakReference<>(listener);
        worker = new Thread(() -> {
            String result;
            try {
                validate(files, grant, query, signal, System.nanoTime() + CHECK_MS * 1_000_000L);
                result = "done";
            } catch (OperationCanceledException stop) { result = "cancelled"; }
            catch (RuntimeException error) {
                result = "size".equals(error.getMessage()) ? "size" : "timeout".equals(error.getMessage()) ? "timeout" : "invalid";
            } finally { READING.set(false); }
            String state = result;
            ui.accept(() -> {
                Listener owner = target.get();
                synchronized (ShareIntent.this) {
                    if (owner == null || ShareIntent.this.state != State.READING || declined) return;
                }
                owner.shared(this, state, "done".equals(state) ? files : null);
            });
        }, "share-metadata");
        worker.start();
        return true;
    }

    synchronized boolean close(String token) {
        if (!id.equals(token) || state == State.CLOSED) return false;
        state = State.CLOSED;
        uris = null;
        Thread running = worker;
        worker = null;
        if (running != null && running.isAlive()) {
            running.interrupt();
            new Thread(signal::cancel, "share-cancel").start();
        }
        return true;
    }
}
