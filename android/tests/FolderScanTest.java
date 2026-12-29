package app.superslime.toolbox;

import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.OperationCanceledException;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Real AOSP Uri, Intent, MatrixCursor and CancellationSignal. No user directory is opened. */
public final class FolderScanTest {
    private static final String BASE = "content://com.android.externalstorage.documents/tree/";
    private static final Uri ROOT = Uri.parse(BASE + "primary%3ATest");
    private static final String ID = "0c43a3fd-7812-4c71-a8c1-4e2f35ecbcfe";
    private static final String DIR = Document.MIME_TYPE_DIR;
    private static final String TXT = "text/plain";
    private static int count;
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError("Folder scan check " + (count + 1));
        count++;
    }

    private static Intent result(Uri uri) {
        return new Intent().setData(uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    private static void picker() {
        Intent open = Documents.tree();
        check(Intent.ACTION_OPEN_DOCUMENT_TREE.equals(open.getAction()));
        check(open.getBooleanExtra(Intent.EXTRA_LOCAL_ONLY, false));
        check(!open.hasCategory(Intent.CATEGORY_OPENABLE));
        check(open.getType() == null && open.getData() == null);
        check(open.getFlags() == Intent.FLAG_GRANT_READ_URI_PERMISSION);
        check(Documents.selectedTree(null) == null);
        check(Documents.selectedTree(new Intent().setData(ROOT)) == null);
        check(ROOT.equals(Documents.selectedTree(result(ROOT))));
        check(ROOT.equals(Documents.selectedTree(result(ROOT).addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION))));
        for (String uri : new String[]{"file:///tmp", "https://example.invalid/tree/x", BASE + "primary%3A",
                "content://unknown.provider/tree/primary%3AA", "content://app.superslime.toolbox/tree/primary%3AB",
                BASE + "primary%3AExample/document/primary%3AExample", BASE + "primary%3ATest?q=1",
                BASE + "primary%3ATest#fragment", BASE + "primary%3ATest%2F..%2FP", BASE + "primary%3A%2F"}) {
            check(Documents.selectedTree(result(Uri.parse(uri))) == null);
        }
        Intent multiple = result(ROOT);
        multiple.setClipData(ClipData.newRawUri("other", Uri.parse(BASE + "primary%3AUnknown")));
        check(Documents.selectedTree(multiple) == null);
    }

    private static class Entries extends MatrixCursor {
        final Bundle extras = new Bundle();
        Entries() { super(new String[]{Document.COLUMN_DISPLAY_NAME, Document.COLUMN_DOCUMENT_ID,
                Document.COLUMN_SIZE, Document.COLUMN_MIME_TYPE}); }
        Entries add(String id, String name, String type, Object size) {
            addRow(new Object[]{name, id, size, type});
            return this;
        }
        @Override public Bundle getExtras() { return extras; }
    }

    private static JSONObject read(int depth, int limit, FolderScan.Query query) throws Exception {
        return new JSONObject(FolderScan.read(ROOT, depth, limit, new CancellationSignal(), query,
                System.nanoTime() + 12_000_000_000L, n -> {}));
    }
    private static boolean warning(JSONObject result, String code) throws Exception {
        JSONArray warnings = result.getJSONArray("warnings");
        for (int i = 0; i < warnings.length(); i++) if (code.equals(warnings.getString(i))) return true;
        return false;
    }
    private static void failure(String message, Runnable action) {
        try { action.run(); throw new AssertionError("Expected failure " + message); }
        catch (RuntimeException expected) { check(message.equals(expected.getMessage())); }
    }

    private static void normal() throws Exception {
        final List<Entries> opened = new ArrayList<>();
        JSONObject report = read(8, 1000, (uri, projection, signal) -> {
            check(DocumentsContract.getTreeDocumentId(uri).equals("primary:Test"));
            check(uri.getLastPathSegment().equals("children"));
            check(Arrays.equals(projection, new String[]{Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME,
                    Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE}));
            String parent = DocumentsContract.getDocumentId(uri);
            Entries rows = new Entries();
            opened.add(rows);
            if (parent.equals("primary:Test")) {
                rows.add("folder-a", "中文 目录", DIR, null).add("folder-b", "空目录", DIR, null)
                        .add("a", "重复名", TXT, 0L).add("b", "重复名", TXT, 2L)
                        .add("no-size", "未知", TXT, null).add("large", "大文件", TXT, 9L << 30);
            } else if (parent.equals("folder-a")) rows.add("first", "计划😀.md", TXT, 512L);
            else check(parent.equals("folder-b"));
            return rows;
        });
        check(report.length() == 2 && report.getJSONArray("warnings").length() == 0);
        check(!report.toString().contains("primary:") && !report.toString().contains("content:")
                && !report.toString().contains("folder-a"));
        JSONArray items = report.getJSONArray("items");
        check(items.length() == 7 && opened.size() == 3);
        check(items.getJSONArray(0).getBoolean(2) && items.getJSONArray(0).getInt(0) == -1);
        check(items.getJSONArray(2).getLong(3) == 0 && items.getJSONArray(4).isNull(3));
        check(items.getJSONArray(5).getLong(3) == 9L << 30);
        check(items.getJSONArray(6).getInt(0) == 0 && items.getJSONArray(6).getString(1).equals("计划😀.md"));
        for (Entries c : opened) check(c.isClosed());
    }

    private static void limits() throws Exception {
        int[] depth = {0};
        JSONObject report = read(3, 1000, (uri, projection, signal) -> {
            int n = ++depth[0];
            return new Entries().add("d" + n, "目录" + n, DIR, null);
        });
        check(depth[0] == 3 && warning(report, "depth"));
        check(report.getJSONArray("items").length() == 3);
        Entries many = new Entries();
        for (int i = 0; i < 600; ++i) many.add("n" + i, "同名", TXT, 42L);
        report = read(4, 100, (uri, projection, signal) -> many);
        check(many.isClosed() && warning(report, "limit") && report.getJSONArray("items").length() == 100);
        Entries repeated = new Entries();
        for (int i = 0; i < 600; ++i) repeated.add("same", "同名", TXT, null);
        report = read(2, 50, (uri, projection, signal) -> repeated);
        check(repeated.isClosed() && warning(report, "limit") && warning(report, "duplicate"));
        check(report.getJSONArray("items").length() == 1);
        Entries wide = new Entries();
        for (int i = 0; i < 1000; ++i) wide.add("s" + i, repeat('长', 240), TXT, null);
        report = read(2, 1000, (uri, projection, signal) -> wide);
        check(wide.isClosed() && warning(report, "length"));
        check(report.toString().length() < 98_304);
        Entries folders = new Entries();
        for (int i = 0; i < 300; ++i) folders.add("names" + i, "a", DIR, null);
        int[] opened = {0};
        report = read(4, 1000, (uri, projection, signal) -> ++opened[0] == 1 ? folders : new Entries());
        check(opened[0] <= 128 && warning(report, "directory"));
        report = read(8, 1000, (uri, projection, signal) -> new Entries().add("primary:Test", "循环", DIR, null));
        check(report.getJSONArray("items").length() == 0 && warning(report, "duplicate"));
    }

    private static String repeat(char c, int n) {
        char[] data = new char[n];
        Arrays.fill(data, c);
        return new String(data);
    }

    private static void failures() throws Exception {
        for (FolderScan.Query query : Arrays.<FolderScan.Query>asList(
                (uri, projection, signal) -> null,
                (uri, projection, signal) -> { throw new SecurityException("private-path"); },
                (uri, projection, signal) -> new MatrixCursor(new String[]{"unknown"}))) {
            failure("provider", () -> FolderScan.read(ROOT, 4, 500, new CancellationSignal(), query,
                    System.nanoTime() + 5_000_000_000L, n -> {}));
        }
        Entries root = new Entries().add("bad", "没有权限的子目录", DIR, null)
                .add("pending", "加载中", DIR, null).add("file", "项目.txt", TXT, 57L)
                .add("invalid", "../name", TXT, 123L).add(null, "bad ID", DIR, null);
        JSONObject result = read(8, 1000, (uri, projection, signal) -> {
            String id = DocumentsContract.getDocumentId(uri);
            if ("bad".equals(id)) throw new SecurityException("private-path");
            if ("pending".equals(id)) {
                Entries nested = new Entries();
                nested.extras.putBoolean(DocumentsContract.EXTRA_LOADING, true);
                return nested;
            }
            return root;
        });
        check(warning(result, "pending") && warning(result, "unreadable"));
        check(!result.toString().contains("private-path") && !result.toString().contains("../name"));
        check(root.isClosed() && result.getJSONArray("items").length() == 3);
        Entries malformed = new Entries().add("a", "OK", TXT, -1L)
                .add("b", "溢出", TXT, Long.MAX_VALUE).add("c", "错误类型", TXT, "123")
                .add("d", "换\n行", TXT, 0L);
        JSONArray rows = read(8, 1000, (uri, projection, signal) -> malformed).getJSONArray("items");
        check(rows.length() == 3 && rows.getJSONArray(0).isNull(3) && rows.getJSONArray(1).isNull(3)
                && rows.getJSONArray(2).isNull(3));
        Entries cursorError = new Entries() {
            @Override public String getString(int column) { throw new IllegalStateException("private-path"); }
        };
        cursorError.add("error", "name", TXT, 2);
        failure("provider", () -> FolderScan.read(ROOT, 4, 500, new CancellationSignal(),
                (uri, projection, signal) -> cursorError, System.nanoTime() + 2_000_000_000L, n -> {}));
        check(cursorError.isClosed());
        failure("timeout", () -> FolderScan.read(ROOT, 4, 500, new CancellationSignal(),
                (uri, projection, signal) -> { throw new AssertionError("read after timeout"); }, System.nanoTime() - 1, n -> {}));
        for (int n : new int[]{-1, 0, 1001}) {
            failure("limits", () -> FolderScan.read(ROOT, 1, n, new CancellationSignal(),
                    (uri, projection, signal) -> null, 0, i -> {}));
        }
        CancellationSignal stop = new CancellationSignal();
        Entries inFlight = new Entries() {
            @Override public String getString(int column) {
                if (stop.isCanceled()) throw new AssertionError("read another field after cancellation");
                return super.getString(column);
            }
        };
        for (int i = 0; i < 50; i++) inFlight.add(String.valueOf(i), "name", TXT, 0);
        try {
            FolderScan.read(ROOT, 3, 1000, stop, (uri, projection, signal) -> inFlight,
                    System.nanoTime() + 2_000_000_000L, n -> stop.cancel());
            throw new AssertionError("scan continued after cancellation");
        } catch (OperationCanceledException expected) { check(inFlight.isClosed()); }
    }

    private static FolderTask task() {
        FolderTask request = FolderTask.create(ID, 4, 1000);
        check(request != null && !request.picking() && !request.running() && !request.ready());
        return request;
    }

    private static void session() throws Exception {
        check(FolderTask.create(null, 1, 1) == null && FolderTask.create("not a key", 1, 1) == null);
        for (double n : new double[]{0, -1, 1.5, Double.NaN, Double.POSITIVE_INFINITY, 1001}) {
            check(FolderTask.create(ID, n, 10) == null && FolderTask.create(ID, 4, n) == null);
        }
        check(FolderTask.create(ID, 9, 1) == null);
        FolderTask task = task();
        check(task.launch() && task.picking() && !task.launch() && !task.running());
        check(!task.cancel("stale") && task.select(ROOT) && task.ready());
        check(!task.start(false, null, null, null) && task.ready());
        check(task.cancel(ID) && !task.start(true, null, null, null));
        check(task.finish() && !task.finish() && !task.select(ROOT) && !task.cancel(ID));

        FolderTask receiver = task();
        check(receiver.launch() && receiver.cancel(ID) && !receiver.select(ROOT));
        check(receiver.finish());

        FolderTask active = task();
        check(active.launch() && active.select(ROOT));
        java.util.concurrent.CountDownLatch begun = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch cancelled = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch release = new java.util.concurrent.CountDownLatch(1);
        List<Runnable> messages = java.util.Collections.synchronizedList(new ArrayList<>());
        FolderTask.Listener listener = (request, state, data) -> { throw new AssertionError("stale result"); };
        Entries blocked = new Entries();
        check(active.start(true, (uri, columns, signal) -> {
            signal.setOnCancelListener(cancelled::countDown);
            begun.countDown();
            // A provider may delay cancellation. Even then it cannot spawn an
            // unbounded queue or publish any payload after the page has gone.
            long deadline = System.nanoTime() + 4_000_000_000L;
            while (release.getCount() != 0 && System.nanoTime() < deadline) {
                try { release.await(20, java.util.concurrent.TimeUnit.MILLISECONDS); }
                catch (InterruptedException ignored) {}
            }
            return blocked;
        }, messages::add, listener));
        check(begun.await(2, java.util.concurrent.TimeUnit.SECONDS));
        check(active.running() && active.finish());
        check(cancelled.await(2, java.util.concurrent.TimeUnit.SECONDS));
        FolderTask next = task();
        check(next.launch() && next.select(ROOT));
        check(!next.start(true, (uri, columns, signal) -> new Entries(), messages::add, listener));
        release.countDown();
        java.util.concurrent.CountDownLatch delivered = new java.util.concurrent.CountDownLatch(1);
        FolderTask.Listener ready = (request, state, data) -> {
            if (request == next && "done".equals(state) && data.contains("recovered")) delivered.countDown();
        };
        long until = System.nanoTime() + 2_000_000_000L;
        while (!next.start(true, (uri, columns, signal) -> new Entries().add("a", "recovered", TXT, 12L), Runnable::run, ready)) {
            if (System.nanoTime() > until) throw new AssertionError("reader not released");
            Thread.sleep(10);
        }
        check(delivered.await(2, java.util.concurrent.TimeUnit.SECONDS));
        check(blocked.isClosed() && messages.isEmpty());
        check(next.finish());

        FolderTask queued = task();
        check(queued.launch() && queued.select(ROOT));
        java.util.concurrent.LinkedBlockingQueue<Runnable> callbacks = new java.util.concurrent.LinkedBlockingQueue<>();
        check(queued.start(true, (uri, columns, signal) -> new Entries().add("secret", "late", TXT, 10), callbacks::add, listener));
        Runnable late = callbacks.poll(2, java.util.concurrent.TimeUnit.SECONDS);
        check(late != null && queued.finish());
        late.run();
        check(!queued.running());
    }

    public static void main(String[] args) throws Exception {
        picker();
        normal();
        limits();
        failures();
        session();
        String js = PageMessages.folder(ID, "done", "中文 \"quote\" \u2028 \u2029\n");
        check(js.contains("super-slime-folder") && js.contains(ID) && !js.contains("\u2028") && !js.contains("\u2029"));
        System.out.println("Folder picker, AOSP cursors and lifecycle " + count + " checks passed");
    }
}
