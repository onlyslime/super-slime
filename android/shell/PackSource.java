package app.superslime.toolbox;

import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.util.HashMap;
import java.util.Map;

import javax.net.ssl.HttpsURLConnection;

/** Streams fetch() responses only. The page verifies its locked digest before using the pack. */
final class PackSource {
    private static final long LIMIT = 64L * 1024 * 1024;
    static final String MODEL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny-q5_1.bin";
    static final String STORAGE = "https://us.aws.cdn.hf.co/xet-bridge-us/641ab5d15d107c5c5f346372/3e8822ab7e529860cd1844c54901cab7615db4e74c414caf40131e17036794d3";
    private static final long MODEL_BYTES = 32152673L;
    private PackSource() {}

    interface OpenLocation {
        HttpsURLConnection connect(URL address) throws IOException;
    }
    // This public, immutable file is served via one temporary redirect. The
    // second host is never accessible to the page or exposed to WebView.
    private static boolean approvedStorage(String location) {
        if (location == null || location.length() > 8192 || !location.startsWith(STORAGE + "?")
                || location.length() == STORAGE.length() + 1 || location.indexOf('#') >= 0) return false;
        for (int n=0; n<location.length(); n++) {
            char c = location.charAt(n);
            if (c < 33 || c > 126 || c == '\\') return false;
        }
        return true;
    }

    static WebResourceResponse open(WebResourceRequest request) {
        try {
            Map<String, String> headers = request.getRequestHeaders();
            for (Map.Entry<String, String> entry : headers.entrySet()) {
                if ("Sec-Fetch-Dest".equalsIgnoreCase(entry.getKey()) && !"empty".equals(entry.getValue()))
                    return WebResponses.denied();
            }
            URL source = new URL(request.getUrl().toString());
            return response((HttpsURLConnection) source.openConnection());
        } catch (IOException | RuntimeException failed) {
            return WebResponses.denied();
        }
    }

    static WebResourceResponse response(HttpsURLConnection http) {
        return response(http, target -> (HttpsURLConnection) target.openConnection());
    }

    static WebResourceResponse response(HttpsURLConnection http, OpenLocation opener) {
        boolean model = MODEL.equals(http.getURL().toExternalForm());
        return stream(http, opener, model);
    }

    private static WebResourceResponse stream(HttpsURLConnection http, OpenLocation opener, boolean model) {
        try {
            http.setInstanceFollowRedirects(false);
            http.setConnectTimeout(15000);
            http.setReadTimeout(30000);
            http.setUseCaches(false);
            http.setRequestMethod("GET");
            http.setRequestProperty("Accept-Encoding", "identity");
            http.setRequestProperty("User-Agent", "super-slime Android");
            int status = http.getResponseCode();
            if (model && status == 302 && opener != null) {
                String next = http.getHeaderField("Location");
                http.disconnect();
                if (!approvedStorage(next)) return WebResponses.denied();
                return stream(opener.connect(new URL(next)), null, true);
            }
            long size = http.getContentLengthLong();
            long limit = model ? MODEL_BYTES : LIMIT;
            if (status != 200 || size > limit || (model && size >= 0 && size != MODEL_BYTES)) {
                http.disconnect();
                return WebResponses.denied();
            }
            Map<String, String> reply = new HashMap<>();
            reply.put("Access-Control-Allow-Origin", "https://appassets.androidplatform.net");
            reply.put("Cache-Control", "no-store");
            reply.put("X-Content-Type-Options", "nosniff");
            reply.put("Content-Security-Policy", "default-src 'none'; sandbox");
            reply.put("Content-Disposition", "attachment");
            if (size >= 0) reply.put("Content-Length", Long.toString(size));
            return new WebResourceResponse("application/octet-stream", null, 200, "OK",
                    reply, new CappedStream(http.getInputStream(), http, limit));
        } catch (IOException | RuntimeException failed) {
            http.disconnect();
            return WebResponses.denied();
        }
    }

    private static final class CappedStream extends FilterInputStream {
        private final HttpsURLConnection connection;
        private long total;
        private final long limit;
        CappedStream(InputStream stream, HttpsURLConnection connection, long limit) {
            super(stream);
            this.connection = connection;
            this.limit = limit;
        }
        @Override public int read() throws IOException {
            int value = in.read();
            if (value != -1) count(1);
            return value;
        }
        @Override public int read(byte[] data, int start, int length) throws IOException {
            int read = in.read(data, start, length);
            if (read > 0) count(read);
            return read;
        }
        private void count(int n) throws IOException {
            total += n;
            if (total > limit) {
                close();
                throw new IOException("组件大小超过限制");
            }
        }
        @Override public void close() throws IOException {
            try { super.close(); } finally { connection.disconnect(); }
        }
    }
}
