package app.superslime.toolbox;

import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.security.cert.Certificate;
import javax.net.ssl.HttpsURLConnection;

/** No sockets are opened. Test the response policy with deterministic connection doubles. */
public final class PackSourceTest {
    private static int count;
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError("Component transfer case " + (count + 1));
        count++;
    }

    private static final class TestConnection extends HttpsURLConnection {
        final int status;
        final long length;
        final InputStream bytes;
        boolean disconnected;
        String location;
        TestConnection at(String value, String target) throws Exception {
            this.url = new URL(value);
            this.location = target;
            return this;
        }
        @Override public String getHeaderField(String key) { return "Location".equals(key) ? location : null; }
        TestConnection(int status, long length, InputStream bytes) throws Exception {
            super(new URL("https://cdn.jsdelivr.net/npm/sample/data.js"));
            this.status = status;
            this.length = length;
            this.bytes = bytes;
        }
        @Override public String getCipherSuite() { return ""; }
        @Override public Certificate[] getLocalCertificates() { return null; }
        @Override public Certificate[] getServerCertificates() { return null; }
        @Override public void disconnect() { disconnected = true; }
        @Override public boolean usingProxy() { return false; }
        @Override public void connect() { throw new AssertionError("No network in the boundary tests"); }
        @Override public int getResponseCode() { return status; }
        @Override public long getContentLengthLong() { return length; }
        @Override public InputStream getInputStream() throws IOException {
            if (bytes == null) throw new IOException();
            return bytes;
        }
    }

    public static void main(String[] args) throws Exception {
        TestConnection ok = new TestConnection(200, 3, new ByteArrayInputStream(new byte[]{1, 2, 3}));
        WebResourceResponse reply = PackSource.response(ok);
        check(!ok.getInstanceFollowRedirects() && !ok.getUseCaches());
        check("GET".equals(ok.getRequestMethod()) && ok.getRequestProperty("Authorization") == null);
        check(ok.getRequestProperty("Cookie") == null && ok.getRequestProperty("Referer") == null);
        check("application/octet-stream".equals(reply.getMimeType()));
        check("no-store".equals(reply.getResponseHeaders().get("Cache-Control")));
        check("nosniff".equals(reply.getResponseHeaders().get("X-Content-Type-Options")));
        check("https://appassets.androidplatform.net".equals(reply.getResponseHeaders().get("Access-Control-Allow-Origin")));
        try (InputStream in = reply.getData()) { check(in.read() == 1 && in.read() == 2 && in.read() == 3 && in.read() == -1); }
        check(ok.disconnected);
        for (int code : new int[]{301, 302, 303, 307, 308, 400, 404, 500}) {
            TestConnection failed = new TestConnection(code, 0, null);
            check(PackSource.response(failed).getStatusCode() == 403 && failed.disconnected);
        }
        String target = PackSource.STORAGE + "?temporary=fixture";
        TestConnection redirect = new TestConnection(302, -1, null).at(PackSource.MODEL, target);
        TestConnection storage = new TestConnection(200, 32152673, new ByteArrayInputStream(new byte[]{9})).at(target, null);
        WebResourceResponse model = PackSource.response(redirect, address -> {
            check(target.equals(address.toExternalForm()));
            return storage;
        });
        check(redirect.disconnected && model.getStatusCode() == 200);
        check(!storage.getInstanceFollowRedirects() && "GET".equals(storage.getRequestMethod()));
        check(storage.getRequestProperty("Authorization") == null && storage.getRequestProperty("Cookie") == null);
        check(storage.getRequestProperty("Referer") == null && !model.getResponseHeaders().containsKey("Location"));
        try (InputStream input = model.getData()) { check(input.read() == 9); }
        check(storage.disconnected);
        for (String candidate : new String[]{null, PackSource.MODEL, PackSource.STORAGE, PackSource.STORAGE+"?",
                "https://example.org/?file=sample", target+"#fragment", target+"\nextra", target.replace("https:", "http:"),
                target.replace("us.aws.", "us.other."), target.replace("?", "/file?")}) {
            TestConnection first = new TestConnection(302,-1,null).at(PackSource.MODEL, candidate);
            check(PackSource.response(first, address->{ throw new AssertionError("unexpected redirect"); })
                    .getStatusCode()==403 && first.disconnected);
        }
        TestConnection tiny = new TestConnection(200, 100, null).at(PackSource.MODEL, null);
        check(PackSource.response(tiny).getStatusCode() == 403 && tiny.disconnected);
        TestConnection chain = new TestConnection(302,-1,null).at(PackSource.MODEL,target);
        TestConnection repeated = new TestConnection(302,-1,null).at(target,target);
        check(PackSource.response(chain, address->repeated).getStatusCode()==403 && repeated.disconnected);
        TestConnection excessive = new TestConnection(200, 64L * 1024 * 1024 + 1, null);
        check(PackSource.response(excessive).getStatusCode() == 403 && excessive.disconnected);
        TestConnection broken = new TestConnection(200, -1, null);
        check(PackSource.response(broken).getStatusCode() == 403 && broken.disconnected);
        TestConnection unbounded = new TestConnection(200, -1, new InputStream() {
            @Override public int read() { return 0; }
            @Override public int read(byte[] data, int start, int length) { return length; }
        });
        InputStream input = PackSource.response(unbounded).getData();
        byte[] block = new byte[65536];
        for (int i = 0; i < 1024; i++) if (input.read(block) != block.length) throw new AssertionError();
        try {
            input.read();
            throw new AssertionError("unknown length exceeded limit");
        } catch (IOException limit) { check(unbounded.disconnected); }
        System.out.println("Component HTTPS response policy " + count + " checks passed");
    }
}
