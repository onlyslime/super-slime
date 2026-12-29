package app.superslime.toolbox;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.util.Base64;
import java.util.Random;
import java.util.zip.CRC32;

/** Runs with a 32 MiB JVM heap, including the synthetic input and expected CRC. */
public final class StagedSaveTest {
    private static int checks;
    private static void check(boolean result) {
        if (!result) throw new AssertionError("Staging check " + (checks + 1));
        checks++;
    }

    private static final class Sink extends OutputStream {
        final CRC32 crc = new CRC32();
        int bytes;
        @Override public void write(int b) { throw new AssertionError("Unexpected byte write"); }
        @Override public void write(byte[] block, int offset, int count) {
            if (count > 65536) throw new AssertionError("Excessive copy buffer");
            crc.update(block, offset, count);
            bytes += count;
        }
    }

    private static void roundTrip(File root, int size) throws Exception {
        StagedSave.Receiver receiver = new StagedSave.Receiver();
        StagedSave.Receiver second = new StagedSave.Receiver();
        String id = receiver.begin(root, "中文 结果_第002页.png", "image/png", size);
        check(!id.isEmpty());
        check(!receiver.owns(id + "x") && receiver.owns(id));
        check(receiver.begin(root, "2.txt", "text/plain", 1).isEmpty());
        check(second.begin(root, "2.txt", "text/plain", 1).isEmpty());
        check(!receiver.append(id + "x", "AA=="));
        Random source = new Random(343 + size);
        CRC32 expected = new CRC32();
        for (int n = 0; n < size; n += StagedSave.CHUNK) {
            byte[] part = new byte[Math.min(size - n, StagedSave.CHUNK)];
            source.nextBytes(part);
            expected.update(part);
            if (!receiver.append(id, Base64.getEncoder().encodeToString(part))) {
                throw new AssertionError("chunk at " + n);
            }
        }
        check(receiver.finish(id + "x") == null);
        try (StagedSave ready = receiver.finish(id)) {
            check(ready != null && ready.name.equals("中文 结果_第002页.png") && ready.mime.equals("image/png"));
            // The system picker pauses the activity. The same discard operation
            // used by onPause() must leave the detached export available.
            check(!receiver.discard() && !receiver.owns(id));
            check(receiver.finish(id) == null && !receiver.append(id, "AA=="));
            check(second.begin(root, "2.txt", "text/plain", 1).isEmpty());
            Sink sink = new Sink();
            ready.copyTo(sink);
            check(sink.bytes == size && sink.crc.getValue() == expected.getValue());
        }
        check(!second.begin(root, "2.txt", "text/plain", 1).isEmpty());
        check(second.discard() && !second.discard());
    }

    public static void main(String[] args) throws Exception {
        File root = Files.createTempDirectory(new File(args[0]).toPath(), "stage-").toFile();
        File directory = new File(root, "super-slime-exports");
        check(directory.mkdir());
        File old = new File(directory, "12345678-1234-4000-8000-123456789abc.part");
        File unrelated = new File(directory, "keep.txt");
        check(old.createNewFile() && unrelated.createNewFile());
        StagedSave.cleanOnce(root);
        check(!old.exists() && unrelated.exists());

        StagedSave.Receiver r = new StagedSave.Receiver();
        for (double length : new double[]{-1, .5, Double.NaN, Double.POSITIVE_INFINITY, BridgePolicy.MAX_BYTES + 1}) {
            check(r.begin(root, "sample.pdf", "application/pdf", length).isEmpty());
        }
        String id = r.begin(root, "sample.pdf", "application/pdf", 10);
        check(!r.append(id, null) && !r.append(id, "") && !r.append(id, "AAAAA") && !r.append(id, "****"));
        check(!r.append(id, Base64.getEncoder().encodeToString(new byte[StagedSave.CHUNK + 1])));
        check(r.append(id, "AQI="));
        check(r.finish(id) == null);
        check(!r.append(id, Base64.getEncoder().encodeToString(new byte[9])));
        check(r.discard()); // interruption while still receiving
        check(!r.append(id, "AA==") && r.finish(id) == null);
        check(directory.listFiles().length == 1 && unrelated.exists());

        for (int size : new int[]{0, 1, 2, StagedSave.CHUNK - 1, StagedSave.CHUNK,
                StagedSave.CHUNK + 1, BridgePolicy.MAX_BYTES}) roundTrip(root, size);
        for (int state = 0; state < 3; state++) {
            String token = r.begin(root, "sample.pdf", "application/pdf", 3);
            check(r.append(token, "AQID"));
            try (StagedSave pending = r.finish(token)) {
                check(pending != null && !r.discard());
                if (state == 0) continue; // picker cancellation
                if (state == 1) Thread.currentThread().interrupt();
                try {
                    pending.copyTo(new OutputStream() {
                        @Override public void write(int b) throws IOException { throw new IOException("provider"); }
                    });
                    throw new AssertionError("Failed write unexpectedly succeeded");
                } catch (IOException expected) {
                    check(state == 1 ? Thread.currentThread().isInterrupted() : "provider".equals(expected.getMessage()));
                } finally { Thread.interrupted(); }
            }
        }
        check(directory.listFiles().length == 1 && unrelated.exists());
        System.out.println("StagedSave " + checks + " checks passed, including 32 MiB round trip and picker pause");
    }
}
