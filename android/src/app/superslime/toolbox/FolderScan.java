package app.superslime.toolbox;

import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.OperationCanceledException;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;

import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.function.IntConsumer;
import java.util.regex.Pattern;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** A bounded, metadata-only SAF walk. Document IDs are private, opaque traversal keys. */
final class FolderScan {
    static final int MAX_DEPTH = 8;
    static final int MAX_ITEMS = 1000;
    static final int MAX_MILLIS = 12_000;
    private static final int MAX_QUERIES = 128;
    private static final int MAX_CHARS = 90_000;
    private static final long MAX_SAFE_INTEGER = 9007199254740991L;
    private static final Pattern UNSAFE_NAME = Pattern.compile("[/\\\\\\p{Cc}\\p{Cs}\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069]");
    private static final String[] COLUMNS = {Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME,
            Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE};

    private FolderScan() {}

    interface Query {
        Cursor open(Uri children, String[] projection, CancellationSignal signal);
    }

    private static final class Branch {
        final String id;
        final int parent, depth;
        Branch(String id, int parent, int depth) {
            this.id = id;
            this.parent = parent;
            this.depth = depth;
        }
    }

    private static final class Failure extends IllegalStateException {
        Failure(String code) { super(code); }
    }

    private static void check(CancellationSignal signal, long deadline) {
        signal.throwIfCanceled();
        if (Thread.currentThread().isInterrupted()) throw new OperationCanceledException();
        if (System.nanoTime() - deadline >= 0) throw new Failure("timeout");
    }

    private static Object size(Cursor cursor, int column) {
        if (column < 0 || cursor.isNull(column) || cursor.getType(column) != Cursor.FIELD_TYPE_INTEGER) return JSONObject.NULL;
        long bytes = cursor.getLong(column);
        return bytes < 0 || bytes > MAX_SAFE_INTEGER ? JSONObject.NULL : bytes;
    }

    static String read(Uri tree, int depth, int limit, CancellationSignal signal, Query query,
                       long deadline, IntConsumer progress) {
        if (depth < 1 || depth > MAX_DEPTH || limit < 1 || limit > MAX_ITEMS) throw new Failure("limits");
        Set<String> seen = new HashSet<>(), warnings = new LinkedHashSet<>();
        String root = DocumentsContract.getTreeDocumentId(tree);
        ArrayDeque<Branch> queue = new ArrayDeque<>();
        queue.add(new Branch(root, -1, 1));
        seen.add(root);
        JSONArray items = new JSONArray();
        int examined = 0, chars = 0, queued = 1;

        scan: while (!queue.isEmpty()) {
            check(signal, deadline);
            if (examined == limit) { warnings.add("limit"); break; }
            Branch dir = queue.remove();
            Uri uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, dir.id);
            try (Cursor cursor = query.open(uri, COLUMNS.clone(), signal)) {
                check(signal, deadline);
                if (cursor == null) throw new IllegalStateException();
                int idColumn = cursor.getColumnIndexOrThrow(Document.COLUMN_DOCUMENT_ID);
                int nameColumn = cursor.getColumnIndexOrThrow(Document.COLUMN_DISPLAY_NAME);
                int typeColumn = cursor.getColumnIndexOrThrow(Document.COLUMN_MIME_TYPE);
                int sizeColumn = cursor.getColumnIndex(Document.COLUMN_SIZE);
                Bundle extras = cursor.getExtras();
                if (extras != null && extras.getBoolean(DocumentsContract.EXTRA_LOADING, false)) warnings.add("pending");
                if (extras != null && extras.containsKey(DocumentsContract.EXTRA_ERROR)) warnings.add("unreadable");

                while (true) {
                    check(signal, deadline);
                    if (!cursor.moveToNext()) break;
                    check(signal, deadline);
                    if (examined == limit) { warnings.add("limit"); break scan; }
                    // Count malformed rows and repeats too, before any continue.
                    if (++examined % 32 == 0) {
                        progress.accept(examined);
                        check(signal, deadline);
                    }
                    String id = cursor.getString(idColumn);
                    String name = cursor.getString(nameColumn);
                    String type = cursor.getString(typeColumn);
                    if (id == null || id.isEmpty() || id.length() > 1024 || name == null || name.isEmpty()
                            || name.length() > 255 || name.equals(".") || name.equals("..")
                            || UNSAFE_NAME.matcher(name).find() || type == null || type.isEmpty()) {
                        warnings.add("unreadable");
                        continue;
                    }
                    if (!seen.add(id)) { warnings.add("duplicate"); continue; }
                    boolean folder = Document.MIME_TYPE_DIR.equals(type);
                    JSONArray item = new JSONArray().put(dir.parent).put(name).put(folder)
                            .put(folder ? JSONObject.NULL : size(cursor, sizeColumn));
                    chars += item.toString().length() + 1;
                    if (chars > MAX_CHARS) { warnings.add("length"); break scan; }
                    items.put(item);
                    if (folder) {
                        if (dir.depth >= depth) warnings.add("depth");
                        else if (queued >= MAX_QUERIES) warnings.add("directory");
                        else {
                            queue.add(new Branch(id, items.length() - 1, dir.depth + 1));
                            queued++;
                        }
                    }
                }
            } catch (Failure | OperationCanceledException interrupted) {
                throw interrupted;
            } catch (RuntimeException unavailable) {
                check(signal, deadline);
                if (dir.parent < 0) throw new Failure("provider");
                warnings.add("unreadable");
            }
        }
        check(signal, deadline);
        try {
            return new JSONObject().put("items", items).put("warnings", new JSONArray(warnings)).toString();
        } catch (JSONException failure) {
            throw new Failure("provider");
        }
    }
}
