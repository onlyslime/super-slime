package app.superslime.toolbox;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import java.util.Arrays;
import java.util.HashSet;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import javax.net.ssl.HttpsURLConnection;

/** Exercise the real single-GET and streaming parser with an in-memory TLS fixture. */
public final class DoiSourceTest {
    private static final String DOI = DoiTaskTest.DOI;
    private static final String GOOD = "{\"status\":\"ok\",\"message\":{\"DOI\":\"10.1038/NPHYS1170\",\"title\":[\"中文 题名 😀\",\"drop\"],"
            + "\"container-title\":[\"测试期刊\"],\"author\":[{\"given\":\"甲\",\"family\":\"张\",\"ORCID\":\"private\"},{\"name\":\"研究所\"}],"
            + "\"published\":{\"date-parts\":[[2024,1,9,91],[1900]]},\"issue\":3,\"volume\":\"IV\",\"page\":\"99-100\","
            + "\"type\":\"journal-article\",\"publisher\":\"示例出版社\",\"abstract\":\"<script>private</script>\","
            + "\"reference\":[{\"x\":[null,true,1,{}]}],\"URL\":\"https://example.invalid/private\"}}";
    private static int count;
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError("DOI source " + (count + 1));
        count++;
    }
    private static final class Fake extends HttpsURLConnection implements DoiSource.Open {
        int status = 200, opened, requests, reads, disconnects;
        long length = -1;
        String content = "application/vnd.crossref-api-message+json; charset=UTF-8", encoding;
        boolean wrong, timeout, failure, streamClosed;
        InputStream stream;
        String requested;
        Fake(String body) throws Exception {
            super(new URL(DoiSource.BASE));
            stream = new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)) {
                @Override public void close() throws IOException { streamClosed = true; super.close(); }
            };
        }
        @Override public HttpsURLConnection connection(URL location) {
            opened++;
            requested = location.toExternalForm();
            if (!wrong) url = location;
            return this;
        }
        @Override public void disconnect() { disconnects++; }
        @Override public void connect() { throw new AssertionError("real HTTP disabled"); }
        @Override public boolean usingProxy() { return false; }
        @Override public String getCipherSuite() { return ""; }
        @Override public Certificate[] getLocalCertificates() { return null; }
        @Override public Certificate[] getServerCertificates() { return null; }
        @Override public long getContentLengthLong() { return length; }
        @Override public String getContentType() { return content; }
        @Override public String getContentEncoding() { return encoding; }
        @Override public String getHeaderField(String key) { return "Location".equalsIgnoreCase(key) ? "https://example.invalid" : null; }
        @Override public int getResponseCode() throws IOException {
            requests++;
            if (timeout) throw new SocketTimeoutException();
            if (failure) throw new IOException("private network message");
            return status;
        }
        @Override public InputStream getInputStream() { reads++; return stream; }
        @Override public InputStream getErrorStream() { throw new AssertionError("read error body"); }
    }

    private static DoiTask.Result run(String doi, Fake http, String expected) throws Exception {
        DoiTask task = DoiTask.create(DoiTaskTest.ID, doi);
        DoiTaskTest.Owner owner = new DoiTaskTest.Owner();
        LinkedBlockingQueue<Runnable> queue = new LinkedBlockingQueue<>();
        check(task.ask(true) && task.approve(true, current -> DoiSource.lookup(current, http), queue::add, owner));
        DoiTaskTest.posted(queue);
        DoiTask.Result result = owner.received;
        if (!expected.equals(result.state)) throw new AssertionError("expected " + expected + " got " + result.state + " at check " + count);
        check(http.opened == 1 && http.disconnects == 1 && http.requests == (http.wrong ? 0 : 1));
        check(result.json.isEmpty() == !"ok".equals(expected));
        return result;
    }

    public static void main(String[] args) throws Exception {
        check(DoiSource.BASE.equals("https://api.crossref.org/works/"));
        Fake fixture = new Fake(GOOD);
        check("unavailable".equals(DoiSource.lookup(DoiTask.create(DoiTaskTest.ID, DOI), fixture).state));
        check("invalid".equals(DoiSource.lookup(DoiTask.create(DoiTaskTest.ID, "file:///x"), fixture).state));
        check(fixture.opened == 0);
        DoiTask.Result result = run(DOI, fixture, "ok");
        check(fixture.requested.equals(DoiSource.BASE + "10.1038%2Fnphys1170"));
        check("GET".equals(fixture.getRequestMethod()) && !fixture.getInstanceFollowRedirects() && !fixture.getDoOutput());
        check(!fixture.getUseCaches() && !fixture.getAllowUserInteraction());
        check(fixture.getReadTimeout() == 15000 && fixture.getConnectTimeout() == 15000);
        check(fixture.getRequestProperties().keySet().equals(new HashSet<>(Arrays.asList("User-Agent","Accept","Accept-Encoding"))));
        check("identity".equals(fixture.getRequestProperty("Accept-Encoding")) && "application/json".equals(fixture.getRequestProperty("Accept")));
        check("super-slime (Android DOI metadata lookup)".equals(fixture.getRequestProperty("User-Agent")));
        check(fixture.streamClosed && fixture.reads == 1 && !result.json.contains("private"));
        JSONObject received = new JSONObject(result.json);
        JSONObject data = received.getJSONObject("message");
        check("ok".equals(received.getString("status")) && DOI.equalsIgnoreCase(data.getString("DOI")));
        check(data.getJSONArray("title").length() == 1 && "中文 题名 😀".equals(data.getJSONArray("title").getString(0)));
        check("测试期刊".equals(data.getJSONArray("container-title").getString(0)));
        check(data.getJSONArray("author").length() == 2 && data.getInt("authorCount") == 2);
        check("研究所".equals(data.getJSONArray("author").getJSONObject(1).getString("name")));
        check(!data.has("reference") && !data.has("abstract") && !data.has("URL") && "3".equals(data.getString("issue")));
        JSONArray dates = data.getJSONObject("published").getJSONArray("date-parts");
        check(dates.length() == 1 && dates.getJSONArray(0).length() == 3 && dates.getJSONArray(0).getInt(0) == 2024);

        String special = "10.1234/A(1);B:c/2";
        Fake escaped = new Fake(GOOD.replace("10.1038/NPHYS1170", special));
        escaped.content = "application/json";
        run(special, escaped, "ok");
        check(escaped.requested.equals(DoiSource.BASE + "10.1234%2FA%281%29%3BB%3Ac%2F2"));

        for (int code : new int[]{301,302,303,307,308,401,403,404,429,500,503}) {
            Fake http = new Fake(GOOD);
            http.status = code;
            run(DOI, http, code == 404 ? "not-found" : code == 429 ? "limited" : "error");
            check(http.reads == 0);
        }
        Fake redirect = new Fake(GOOD);
        redirect.wrong = true;
        run(DOI, redirect, "error");
        check(redirect.requests == 0);
        Fake timeout = new Fake(GOOD);
        timeout.timeout = true;
        run(DOI, timeout, "timeout");
        Fake failure = new Fake(GOOD);
        failure.failure = true;
        run(DOI, failure, "error");
        Fake compressed = new Fake(GOOD);
        compressed.encoding = "gzip";
        run(DOI, compressed, "error");
        check(compressed.reads == 0);
        Fake html = new Fake(GOOD);
        html.content = "text/html";
        run(DOI, html, "error");
        check(html.reads == 0);
        Fake declared = new Fake(GOOD);
        declared.length = DoiSource.LIMIT + 1;
        run(DOI, declared, "error");
        check(declared.reads == 0);
        Fake truncated = new Fake(GOOD);
        truncated.length = GOOD.getBytes(StandardCharsets.UTF_8).length + 1;
        run(DOI, truncated, "error");
        char[] padding = new char[DoiSource.LIMIT - GOOD.getBytes(StandardCharsets.UTF_8).length];
        Arrays.fill(padding, ' ');
        Fake exact = new Fake(GOOD + new String(padding));
        exact.length = DoiSource.LIMIT;
        run(DOI, exact, "ok");
        Fake larger = new Fake(GOOD + new String(padding) + "       ");
        run(DOI, larger, "error");
        check(larger.streamClosed && larger.stream.available() == 6);
        for (String invalid : new String[]{"{}", "[]", "{", GOOD + "{}", GOOD.replace("NPHYS1170", "different"),
                GOOD.replace("\"ok\"", "\"error\""), GOOD.replace("\"DOI\"", "\"DOI\":\"10.1038/x\",\"DOI\""),
                GOOD.replace("\"message\"", "\"wrong\"")}) run(DOI, new Fake(invalid), "invalid");
        StringBuilder people = new StringBuilder("{\"message\":{\"DOI\":\"" + DOI + "\",\"author\":[");
        for (int i = 0; i < 51; i++) people.append(i > 0 ? "," : "").append("{\"name\":\"作者\"}");
        people.append("],\"authorCount\":1},\"status\":\"ok\"}");
        JSONObject group = new JSONObject(run(DOI, new Fake(people.toString()), "ok").json).getJSONObject("message");
        check(group.getInt("authorCount") == 51 && group.getJSONArray("author").length() == 40);
        StringBuilder excessive = new StringBuilder("{\"message\":{\"DOI\":\"" + DOI + "\",\"author\":[{}");
        for (int i = 0; i < DoiSource.MAX_AUTHORS; i++) excessive.append(",{}");
        run(DOI, new Fake(excessive.append("]},\"status\":\"ok\"}").toString()), "invalid");

        CountDownLatch entered = new CountDownLatch(1);
        Fake held = new Fake(GOOD);
        held.stream = new InputStream() {
            @Override public int read() throws IOException {
                entered.countDown();
                try { Thread.sleep(3000); } catch (InterruptedException cancelled) { throw new IOException(); }
                throw new AssertionError("worker not interrupted");
            }
        };
        DoiTask task = DoiTask.create(DoiTaskTest.ID, DOI);
        DoiTaskTest.Owner owner = new DoiTaskTest.Owner();
        LinkedBlockingQueue<Runnable> queue = new LinkedBlockingQueue<>();
        check(task.ask(true) && task.approve(true, current -> DoiSource.lookup(current, held), queue::add, owner));
        check(entered.await(3, TimeUnit.SECONDS));
        check(task.cancel(task.id) && "cancelled".equals(task.finish(new DoiTask.Result("ok")).state));
        DoiTaskTest.posted(queue);
        check(owner.received == null && held.disconnects == 1 && held.opened == 1);
        run(DOI, new Fake(GOOD), "ok");
        System.out.println("Crossref offline HTTP fixture, redirect, privacy and quotas " + count + " checks passed");
    }
}
