package app.superslime.toolbox;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.StandardOpenOption;
import java.util.Base64;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * One app-private, bounded staging file per process. No user-supplied path.
 * The receiver owns a file only until finish() hands it off to the picker.
 */
final class StagedSave implements AutoCloseable {
    static final int CHUNK = 192 * 1024;
    private static final AtomicBoolean RESERVED = new AtomicBoolean();
    private static boolean cleaned;
    private static final String SUBDIR = "super-slime-exports";

    static synchronized void cleanOnce(File cache) {
        if (cleaned || cache == null) return;
        cleaned = true;
        // DELETE_ON_CLOSE normally unlinks the file immediately on Android.
        // Only remove our generated, incomplete exports from an earlier process.
        File[] leftovers = new File(cache, SUBDIR).listFiles();
        if (leftovers != null) for (File file : leftovers) {
            if (file.getName().matches("[a-f0-9-]{36}\\.part") && file.isFile()) file.delete();
        }
    }

    static final class Receiver {
        private StagedSave current;

        String begin(File cache, String name, String mime, double bytes) throws IOException {
            if (current != null || cache == null || !(bytes >= 0 && bytes <= BridgePolicy.MAX_BYTES)
                    || bytes != (int) bytes || !RESERVED.compareAndSet(false, true)) return "";
            try {
                current = new StagedSave(cache, name, mime, (int) bytes);
                return current.id;
            } finally {
                if (current == null) RESERVED.set(false);
            }
        }

        boolean owns(String id) { return current != null && current.id.equals(id); }

        boolean append(String id, String encoded) throws IOException {
            if (!owns(id)) return false;
            if (encoded == null || encoded.length() > CHUNK / 3 * 4) return false;
            int count = BridgePolicy.decodedBytes(encoded);
            if (count < 1 || count > CHUNK || count > current.expected - current.received) return false;
            byte[] bytes = Base64.getDecoder().decode(encoded);
            if (bytes.length != count) return false;
            ByteBuffer block = ByteBuffer.wrap(bytes);
            while (block.hasRemaining()) {
                if (current.file.write(block) <= 0) throw new IOException("无法暂存文件");
            }
            current.received += count;
            return true;
        }

        StagedSave finish(String id) throws IOException {
            if (!owns(id) || current.received != current.expected || current.file.size() != current.expected) return null;
            current.file.position(0);
            StagedSave ready = current;
            current = null;
            return ready;
        }

        boolean discard() {
            if (current == null) return false;
            current.close();
            current = null;
            return true;
        }
    }

    final String name;
    final String mime;
    private final String id = UUID.randomUUID().toString();
    private final int expected;
    private int received;
    private final File path;
    private final FileChannel file;
    private final AtomicBoolean closed = new AtomicBoolean();

    private StagedSave(File cache, String name, String mime, int expected) throws IOException {
        this.name = BridgePolicy.filename(name);
        this.mime = BridgePolicy.mime(mime);
        this.expected = expected;
        cleanOnce(cache);
        File folder = new File(cache, SUBDIR);
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("暂存目录不可用");
        path = new File(folder, UUID.randomUUID() + ".part");
        file = FileChannel.open(path.toPath(), StandardOpenOption.CREATE_NEW,
                StandardOpenOption.READ, StandardOpenOption.WRITE, StandardOpenOption.DELETE_ON_CLOSE);
    }

    void copyTo(OutputStream target) throws IOException {
        int remaining = expected;
        byte[] block = new byte[64 * 1024];
        while (remaining > 0) {
            if (Thread.currentThread().isInterrupted()) throw new IOException("保存已取消");
            int count = file.read(ByteBuffer.wrap(block, 0, Math.min(remaining, block.length)));
            if (count <= 0) throw new IOException("暂存文件不完整");
            target.write(block, 0, count);
            remaining -= count;
        }
    }

    @Override public void close() {
        if (!closed.compareAndSet(false, true)) return;
        try { file.close(); } catch (IOException ignored) { /* best effort clean-up below */ }
        finally {
            try { path.delete(); } finally { RESERVED.set(false); }
        }
    }
}
