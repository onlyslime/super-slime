package app.superslime.toolbox;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.json.JSONObject;

/**
 * AOSP Intent and JVM output-stream checks. Receives synthetic browser results
 * on stdin and returns the actual bytes written by the app's Android bridge.
 * No Activity, provider, user directory, library download or network is used.
 */
public final class PdfBridgeProbe {
    private static final String PACKAGE = "app.superslime.toolbox";
    private static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }

    private static String zeros(boolean overLimit) {
        // 32 MiB ends in one '='. Replacing that one character gives a
        // syntactically valid message of the same length, one byte too large.
        byte[] chars = new byte[(BridgePolicy.MAX_BYTES + 2) / 3 * 4];
        Arrays.fill(chars, (byte) 'A');
        if (!overLimit) chars[chars.length - 1] = '=';
        return new String(chars, StandardCharsets.US_ASCII);
    }

    private static final class CountingSink extends OutputStream {
        int bytes, largest;
        @Override public void write(int value) { throw new AssertionError("Unexpected byte write"); }
        @Override public void write(byte[] data, int offset, int length) {
            check(length > 0 && data[offset] == 0 && data[offset + length - 1] == 0, "block content");
            bytes += length;
            largest = Math.max(largest, length);
        }
    }

    private static CountingSink saveBoundary() throws Exception {
        String payload = zeros(false);
        check(BridgePolicy.decodedBytes(payload) == BridgePolicy.MAX_BYTES, "32 MiB rejected");
        CountingSink sink = new CountingSink();
        BridgePolicy.writeDecoded(payload, sink);
        check(sink.bytes == BridgePolicy.MAX_BYTES && sink.largest <= 32768, "output size or block size");
        return sink;
    }

    private static void failures() throws Exception {
        check(BridgePolicy.decodedBytes(zeros(true)) == -1, "32 MiB + 1 accepted");
        try {
            Thread.currentThread().interrupt();
            BridgePolicy.writeDecoded("AA==", new CountingSink());
            throw new AssertionError("Interrupted save succeeded");
        } catch (IOException expected) {
            check(Thread.currentThread().isInterrupted(), "interruption flag lost");
        } finally {
            Thread.interrupted();
        }
        try {
            BridgePolicy.writeDecoded("AA==", new OutputStream() {
                @Override public void write(int value) throws IOException { throw new IOException("provider"); }
            });
            throw new AssertionError("Provider failure was hidden");
        } catch (IOException expected) {
            check("provider".equals(expected.getMessage()), "unexpected write error");
        }
    }

    private static void picker() {
        ClipData clip = ClipData.newRawUri("files", Uri.parse("content://test/0"));
        for (int i = 1; i < BridgePolicy.MAX_FILES; i++) {
            clip.addItem(new ClipData.Item(Uri.parse("content://test/" + i)));
        }
        Intent result = new Intent().setData(Uri.parse("content://test/0"));
        result.setClipData(clip);
        Uri[] files = Documents.selected(result, PACKAGE, true);
        check(files.length == BridgePolicy.MAX_FILES, "duplicate result or incorrect limit");
        for (int i = 0; i < files.length; i++) {
            check(Integer.toString(i).equals(files[i].getLastPathSegment()), "selection order");
        }
        result.setData(Uri.parse("content://test/extra"));
        try {
            Documents.selected(result, PACKAGE, true);
            throw new AssertionError("combined data and ClipData exceeded limit");
        } catch (IllegalArgumentException expected) { /* both sources are counted */ }
    }

    public static void main(String[] args) throws Exception {
        if (args.length == 0) {
            picker();
            CountingSink sink = saveBoundary();
            failures();
            JSONObject events = new JSONObject();
            events.put("bytes", sink.bytes);
            events.put("largestWrite", sink.largest);
            events.put("back", PageMessages.BACK);
            events.put("ready", PageMessages.READY);
            events.put("cancel", PageMessages.save(false, "测试 图片.png", "已取消"));
            events.put("save", PageMessages.save(true, "样本 副本.txt", ""));
            System.out.write(events.toString().getBytes(StandardCharsets.UTF_8));
            System.out.flush();
            return;
        }
        check(args.length == 2 || args.length == 4, "expected filename and MIME type");
        String name = BridgePolicy.filename(args[0]);
        String mime = BridgePolicy.mime(args[1]);
        check(name.equals(args[0]) && mime.equals(args[1]), "unexpected output name or MIME type");
        Intent save = Documents.create(name, mime);
        check(Intent.ACTION_CREATE_DOCUMENT.equals(save.getAction()), "wrong document action");
        check(save.hasCategory(Intent.CATEGORY_OPENABLE) && save.getBooleanExtra(Intent.EXTRA_LOCAL_ONLY, false), "chooser scope");
        check(name.equals(save.getStringExtra(Intent.EXTRA_TITLE)) && mime.equals(save.getType()), "filename or content type");
        BufferedReader input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.US_ASCII));
        if (args.length == 4) {
            int bytes = Integer.parseInt(args[3]);
            StagedSave.Receiver receiver = new StagedSave.Receiver();
            String id = receiver.begin(new File(args[2]), name, mime, bytes);
            check(!id.isEmpty(), "no transfer");
            try {
                for (String part; (part = input.readLine()) != null;) {
                    check(receiver.append(id, part), "rejected chunk");
                }
                try (StagedSave committed = receiver.finish(id)) {
                    check(committed != null && !receiver.discard(), "picker pause lost the staged file");
                    committed.copyTo(System.out);
                    System.out.flush();
                }
            } finally { receiver.discard(); }
            return;
        }
        String encoded = input.readLine();
        int expected = BridgePolicy.decodedBytes(encoded);
        check(expected >= 0, "bridge rejected browser result");
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        BridgePolicy.writeDecoded(encoded, output);
        check(output.size() == expected, "wrong decoded length");
        output.writeTo(System.out);
        System.out.flush();
    }
}
