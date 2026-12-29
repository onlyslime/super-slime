package app.superslime.toolbox;

import android.content.ClipData;
import android.content.Intent;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.CancellationSignal;
import android.provider.OpenableColumns;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** AOSP Intent, ClipData, Uri, MatrixCursor and CancellationSignal.
 * Only the external provider and OS grant decision use controlled fixtures. */
public final class ShareIntentTest {
    private static final Uri A = Uri.parse("content://media/external/images/media/123");
    private static final Uri B = Uri.parse("content://com.android.externalstorage.documents/document/primary%3ADCIM%2F1.jpg");
    private static final ShareIntent.Grant READ = uri -> true;
    private static final long NOW = 1234567L;
    private static int count;
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError("share check " + (count + 1));
        count++;
    }
    private static void reject(Runnable action) {
        try { action.run(); throw new AssertionError("accepted invalid request " + (count + 1)); }
        catch (RuntimeException expected) { check(true); }
    }
    private static Intent single(Uri uri) {
        return new Intent(Intent.ACTION_SEND).setType("image/jpeg")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION).putExtra(Intent.EXTRA_STREAM, uri);
    }
    private static Intent many(Uri... values) {
        return new Intent(Intent.ACTION_SEND_MULTIPLE).setType("*/*")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                .putParcelableArrayListExtra(Intent.EXTRA_STREAM, new ArrayList<>(Arrays.asList(values)));
    }
    private static ShareIntent offer(Intent intent) { return ShareIntent.incoming(intent, READ, NOW, false, null); }
    private static String[] marker(ShareIntent ticket) { return new String[]{ShareIntent.PICKER + ticket.id}; }
    private static MatrixCursor cursor(String name, Object size) {
        MatrixCursor rows = new MatrixCursor(new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
        rows.addRow(new Object[]{name, size});
        return rows;
    }
    private static void incoming() {
        check(ShareIntent.handles(single(A)) && ShareIntent.handles(many(A, B)));
        check(!ShareIntent.handles(null) && !ShareIntent.handles(Documents.open(true)));
        check(!ShareIntent.fileType("vnd.android.document/directory") && !ShareIntent.fileType("application/vnd.android.package-archive"));
        check(ShareIntent.fileType("audio/mp4") && ShareIntent.fileType("application/json"));
        ShareIntent current = offer(single(A));
        check(current.offered() && current.count == 1);
        ShareIntent.Grant noCheck = uri -> { throw new AssertionError("busy request must not query grants"); };
        check(ShareIntent.incoming(single(B), noCheck, NOW, true, null) == null);
        check(ShareIntent.incoming(single(B), noCheck, NOW, false, current) == null);
        check(current.offered());
        reject(() -> ShareIntent.incoming(single(A), uri -> false, NOW, false, null));
        reject(() -> ShareIntent.incoming(many(A, B), A::equals, NOW, false, null));
        reject(() -> ShareIntent.incoming(single(A), uri -> { throw new SecurityException(); }, NOW, false, null));
        reject(() -> offer(single(A).setFlags(0)));
        for (int flag : new int[]{Intent.FLAG_GRANT_WRITE_URI_PERMISSION, Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION,
                Intent.FLAG_GRANT_PREFIX_URI_PERMISSION, Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY})
            reject(() -> offer(single(A).addFlags(flag)));
        reject(() -> offer(single(A).setAction(Intent.ACTION_VIEW)));
        reject(() -> offer(single(A).setType("application/vnd.android.package-archive")));
        reject(() -> offer(single(A).setDataAndType(B, "image/jpeg")));
        reject(() -> offer(single(A).putExtra(Intent.EXTRA_STREAM, "content://media/external/file/123")));
        reject(() -> offer(new Intent(Intent.ACTION_SEND).setType("text/plain")
                .putExtra(Intent.EXTRA_TEXT, "https://example.invalid").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)));
        reject(() -> offer(single(A).setAction(Intent.ACTION_SEND_MULTIPLE)));
        reject(() -> offer(many(A, B).setAction(Intent.ACTION_SEND).setType("image/*")));
        reject(() -> offer(many()));
        reject(() -> offer(many(A, A)));
        reject(() -> offer(many(A, null)));
        Uri[] files = new Uri[33];
        for (int i = 0; i < files.length; i++) files[i] = Uri.parse("content://media/external/file/" + i);
        check(offer(many(Arrays.copyOf(files, 32))).count == 32);
        reject(() -> offer(many(files)));
        for (String src : new String[]{"file:///photo.jpg", "/storage/foo.png", "http://example.invalid/a.png",
                "https://example.invalid/u", "content://third.party/a.png", "content://app.superslime.toolbox/private",
                "content://0@media/external/images/media/1", "content://media/picker/0/cloud/media/4",
                "content://media/external/images/media/1?x=2", "content://media/external/images/media/4#view",
                "content://media/external/file/../23", "content://media/internal/file/24", "content://media/external/images/media",
                "content://com.android.externalstorage.documents/tree/primary%3Afoo",
                "content://com.android.externalstorage.documents/document/primary%3A..%2Ffoo",
                "content://com.android.externalstorage.documents/document/primary%3Afoo%2F%2Fbar",
                "content://com.android.providers.downloads.documents/document/raw%3A%2Ftmp",
                "content://com.android.providers.media.documents/document/image%3A..",
                A.toString() + new String(new char[2050])}) reject(() -> offer(single(Uri.parse(src))));
        for (String src : new String[]{"content://media/external_primary/video/media/18",
                "content://media/A029-A228/audio/media/34", "content://media/external/downloads/9",
                "content://com.android.providers.media.documents/document/image%3A12",
                "content://com.android.providers.downloads.documents/document/msf%3A3",
                "content://com.android.providers.downloads.documents/document/3"})
            check(offer(single(Uri.parse(src))).count == 1);

        ClipData clip = ClipData.newRawUri("sample", A);
        clip.addItem(new ClipData.Item(B));
        Intent both = many(A, B);
        both.setClipData(clip);
        check(offer(both).count == 2);
        both.removeExtra(Intent.EXTRA_STREAM);
        check(offer(both).count == 2);
        Intent conflicting = many(B, A);
        conflicting.setClipData(clip);
        reject(() -> offer(conflicting));
        Intent wrong = single(A);
        wrong.setClipData(clip);
        reject(() -> offer(wrong));
        wrong.setClipData(ClipData.newPlainText("fake", "content://media/external/file/1"));
        reject(() -> offer(wrong));
        wrong.setClipData(ClipData.newIntent("nested", single(A)));
        reject(() -> offer(wrong));
    }

    private static void jsonLines() {
        Uri data = Uri.parse("content://com.android.externalstorage.documents/document/primary%3ADownload%2Frecords.ndjson");
        for (String type : new String[]{"application/jsonl", "application/x-ndjson", "text/plain", "application/json"}) {
            check(offer(single(data).setType(type)).count == 1);
            reject(() -> offer(single(data).setType(type).setFlags(0)));
            reject(() -> offer(single(Uri.parse("content://third.party/records.ndjson")).setType(type)));
        }
        for (String type : new String[]{"application/*", "application/x-ndjson-extra", "application/jsonlines"})
            reject(() -> offer(single(data).setType(type)));
        for (String name : new String[]{"记录 明细.JsOnL", "数据.NDJSON"}) {
            MatrixCursor dataRow = cursor(name, 128L);
            validate(dataRow);
            check(dataRow.isClosed());
        }
        for (String name : new String[]{".jsonl", "bad.jsonl.exe", "bad.ndjson.apk", "bad.jsonlines", "bad.js"})
            reject(() -> validate(cursor(name, 128L)));
        reject(() -> ShareIntent.validate(new Uri[]{data, B}, READ,
                (uri, columns, signal) -> cursor(uri.equals(data) ? "合法.ndjson" : "拒绝.jsonl.cmd", 128L),
                new CancellationSignal(), Long.MAX_VALUE));
    }

    private static void metadata() {
        MatrixCursor rows = cursor("中文 计划😀.PdF", 0L);
        ShareIntent.validate(new Uri[]{B}, READ, (uri, columns, signal) -> {
            check(uri.equals(B));
            check(Arrays.equals(columns, new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}));
            return rows;
        }, new CancellationSignal(), Long.MAX_VALUE);
        check(rows.isClosed());
        for (Object size : new Object[]{-1L, null, 1.5, "10", Long.MAX_VALUE, ShareIntent.MAX_FILE + 1}) {
            MatrixCursor invalid = cursor("图片.png", size);
            reject(() -> validate(invalid));
            check(invalid.isClosed());
        }
        for (String name : new String[]{"..", "bad.exe", ".jpg", "a/b.txt", "..\\bad.png", "b\u202E.jpg",
                "hidden\n.txt", "files", new String(new char[256]).replace('\0', 'f') + ".txt"})
            reject(() -> validate(cursor(name, 1)));
        MatrixCursor extra = cursor("一.txt", 3);
        extra.addRow(new Object[]{"二.txt", 3});
        reject(() -> validate(extra));
        reject(() -> validate(null));
        ShareIntent.Query huge = (uri, cols, signal) -> cursor("照片.jpg", ShareIntent.MAX_FILE);
        ShareIntent.validate(new Uri[]{A, B}, READ, huge, new CancellationSignal(), Long.MAX_VALUE);
        reject(() -> ShareIntent.validate(new Uri[]{A, B, A}, READ, huge, new CancellationSignal(), Long.MAX_VALUE));
        reject(() -> ShareIntent.validate(new Uri[]{A}, READ, huge, new CancellationSignal(), System.nanoTime() - 1));
        CancellationSignal stop = new CancellationSignal();
        stop.cancel();
        reject(() -> ShareIntent.validate(new Uri[]{A}, READ, (u,c,s) -> { throw new AssertionError(); }, stop, Long.MAX_VALUE));
    }
    private static void validate(MatrixCursor rows) {
        ShareIntent.validate(new Uri[]{A}, READ, (uri, cols, signal) -> rows, new CancellationSignal(), Long.MAX_VALUE);
    }

    private static class Listener implements ShareIntent.Listener {
        String state;
        Uri[] files;
        @Override public void shared(ShareIntent ticket, String state, Uri[] files) {
            this.state = state;
            this.files = files;
        }
    }

    private static void lifecycle() throws Exception {
        ShareIntent old = offer(single(A));
        check(!old.expired(NOW + ShareIntent.OFFER_MS - 1));
        check(!old.confirm(old.id, NOW + ShareIntent.OFFER_MS));
        check(!old.confirm("wrong", NOW));
        check(!old.close("wrong"));
        check(old.decline(old.id) && !old.confirm(old.id, NOW));
        check(old.close(old.id) && !old.close(old.id));
        ShareIntent ticket = offer(many(A, B));
        check(ShareIntent.dedicated(marker(ticket)) && !ShareIntent.dedicated(new String[]{"image/*"}));
        check(!ShareIntent.dedicated(null) && !ShareIntent.dedicated(new String[0]));
        check(!ticket.accepts(marker(ticket), NOW));
        check(ticket.confirm(ticket.id, NOW) && !ticket.confirm(ticket.id, NOW));
        check(!ticket.accepts(marker(old), NOW) && !ticket.accepts(new String[]{}, NOW));
        check(!ticket.accepts(new String[]{"image/*", marker(ticket)[0]}, NOW));
        check(!ticket.accepts(marker(ticket), NOW + ShareIntent.ARM_MS));
        check(ticket.accepts(marker(ticket), NOW));
        LinkedBlockingQueue<Runnable> queue = new LinkedBlockingQueue<>();
        Listener listener = new Listener();
        AtomicInteger calls = new AtomicInteger();
        Thread caller = Thread.currentThread();
        ShareIntent.Query read = (uri, columns, signal) -> {
            if (caller == Thread.currentThread()) throw new AssertionError("UI query");
            calls.incrementAndGet();
            return cursor("照片 😀.jpg", 2);
        };
        check(!ticket.start(marker(old), NOW, READ, read, queue::add, listener));
        check(calls.get() == 0);
        check(ticket.start(marker(ticket), NOW, READ, read, queue::add, listener));
        check(!ticket.start(marker(ticket), NOW, READ, read, queue::add, listener));
        queue.poll(3, TimeUnit.SECONDS).run();
        check(calls.get() == 2 && "done".equals(listener.state) && Arrays.equals(listener.files, new Uri[]{A, B}));
        check(ticket.close(ticket.id));

        // Losing a grant after delivery but before the user taps must not query a provider.
        ShareIntent revoked = offer(single(A));
        check(revoked.confirm(revoked.id, NOW));
        check(revoked.start(marker(revoked), NOW, uri -> false, read, queue::add, listener));
        queue.poll(3, TimeUnit.SECONDS).run();
        check("invalid".equals(listener.state) && listener.files == null && calls.get() == 2);
        check(revoked.close(revoked.id));

        ShareIntent late = offer(single(A));
        check(late.confirm(late.id, NOW));
        check(late.start(marker(late), NOW, READ, read, queue::add, listener));
        Runnable delivery = queue.poll(3, TimeUnit.SECONDS);
        check(late.expired(NOW + ShareIntent.CHECK_MS) && late.close(late.id));
        delivery.run();
        check(listener.files == null);

        CountDownLatch inQuery = new CountDownLatch(1), stopped = new CountDownLatch(1), proceed = new CountDownLatch(1);
        ShareIntent cancel = offer(single(A));
        check(cancel.confirm(cancel.id, NOW));
        check(cancel.start(marker(cancel), NOW, READ, (uri, columns, signal) -> {
            signal.setOnCancelListener(stopped::countDown);
            inQuery.countDown();
            try { proceed.await(3, TimeUnit.SECONDS); }
            catch (InterruptedException ignored) {
                try { proceed.await(3, TimeUnit.SECONDS); } catch (InterruptedException again) { throw new AssertionError(again); }
            }
            return cursor("cancelled.jpg", 40);
        }, queue::add, listener));
        check(inQuery.await(3, TimeUnit.SECONDS));
        check(cancel.decline(cancel.id) && cancel.close(cancel.id));
        check(stopped.await(3, TimeUnit.SECONDS));
        ShareIntent next = offer(single(B));
        check(next.confirm(next.id, NOW));
        check(!next.start(marker(next), NOW, READ, read, queue::add, listener));
        proceed.countDown();
        queue.poll(3, TimeUnit.SECONDS).run();
        check(listener.files == null);
        check(next.start(marker(next), NOW, READ, read, queue::add, listener));
        queue.poll(3, TimeUnit.SECONDS).run();
        check(Arrays.equals(listener.files, new Uri[]{B}));
        check(next.close(next.id));
    }
    public static void main(String[] args) throws Exception {
        incoming();
        jsonLines();
        metadata();
        lifecycle();
        System.out.println("Share intake, grants, metadata and lifecycle " + count + " checks passed");
    }
}
