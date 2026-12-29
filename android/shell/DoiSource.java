package app.superslime.toolbox;

import android.util.JsonReader;
import android.util.JsonToken;
import android.util.MalformedJsonException;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.EOFException;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.CookieHandler;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.net.ssl.HttpsURLConnection;

/** Native only. No WebView origin, generic URL, file, or caller-defined header. */
final class DoiSource {
    static final String BASE = "https://api.crossref.org/works/";
    static final int LIMIT = 2 * 1024 * 1024, MAX_REPLY = 128 * 1024, MAX_AUTHORS = 100_000;
    interface Open { HttpsURLConnection connection(URL url) throws IOException; }
    private DoiSource() {}

    static String prompt(String doi) {
        return "本次仅向以下网站发送一个 DOI，查询文献题录。\n\n" + BASE + "\n\n" + doi
                + "\n\n不上传文件、邮箱或设备标识。Crossref 可看到请求内容和网络 IP。";
    }

    static DoiTask.Result lookup(DoiTask request) {
        return lookup(request, url -> (HttpsURLConnection) url.openConnection());
    }

    static DoiTask.Result lookup(DoiTask task, Open open) {
        if (!DoiTask.valid(task.doi)) return new DoiTask.Result("invalid");
        if (!task.claim()) return new DoiTask.Result("unavailable");
        Runnable close = null;
        try {
            // No shared cookie jar, credentials, ambient account or identifying
            // mailto query. Leave system-wide settings completely untouched.
            if (CookieHandler.getDefault() != null) return new DoiTask.Result("unavailable");
            URL url = new URL(BASE + URLEncoder.encode(task.doi, "UTF-8"));
            HttpsURLConnection http = open.connection(url);
            AtomicBoolean closed = new AtomicBoolean();
            close = () -> {
                if (closed.compareAndSet(false, true)) try { http.disconnect(); }
                catch (RuntimeException ignored) { /* Already closed by the platform. */ }
            };
            if (!task.track(close)) return new DoiTask.Result("cancelled");
            if (!url.toExternalForm().equals(http.getURL().toExternalForm())) return new DoiTask.Result("error");
            http.setAllowUserInteraction(false);
            http.setDoOutput(false);
            http.setUseCaches(false);
            http.setInstanceFollowRedirects(false);
            http.setConnectTimeout(DoiTask.GET_MS);
            http.setReadTimeout(DoiTask.GET_MS);
            http.setRequestMethod("GET");
            http.setRequestProperty("Accept", "application/json");
            http.setRequestProperty("Accept-Encoding", "identity");
            http.setRequestProperty("User-Agent", "super-slime (Android DOI metadata lookup)");
            if (!task.active()) return new DoiTask.Result("cancelled");
            int status = http.getResponseCode();
            if (status == 404) return new DoiTask.Result("not-found");
            if (status == 429) return new DoiTask.Result("limited");
            if (status != 200 || !task.active()) return new DoiTask.Result("error");
            long length = http.getContentLengthLong();
            String encoding = http.getContentEncoding();
            String mime = http.getContentType();
            if (length == 0 || length < -1 || length > LIMIT ||
                    encoding != null && !"identity".equalsIgnoreCase(encoding) ||
                    mime == null || !mime.split(";", 2)[0].trim().toLowerCase(Locale.ROOT)
                            .matches("application/(?:json|vnd\\.crossref-api-message\\+json)")) return new DoiTask.Result("error");
            try (Bounded input = new Bounded(http.getInputStream(), task);
                 JsonReader json = new JsonReader(new InputStreamReader(input, StandardCharsets.UTF_8.newDecoder()))) {
                String reply = extract(json, task.doi);
                if (length >= 0 && length != input.used) return new DoiTask.Result("error");
                return reply.length() > MAX_REPLY ? new DoiTask.Result("error") : new DoiTask.Result("ok", reply);
            }
        } catch (SocketTimeoutException timeout) { return new DoiTask.Result("timeout"); }
        catch (MalformedJsonException | EOFException | CharacterCodingException | JSONException | IllegalStateException badData) {
            return new DoiTask.Result("invalid");
        } catch (IOException | RuntimeException failed) { return new DoiTask.Result("error"); }
        finally {
            task.release();
            if (close != null) close.run();
        }
    }

    // Bound the actual stream even when Content-Length is unknown. Reading one
    // additional byte detects overflow without buffering an arbitrary response.
    private static final class Bounded extends FilterInputStream {
        private final DoiTask task;
        private int used;
        Bounded(InputStream source, DoiTask task) { super(source); this.task = task; }
        @Override public int read(byte[] data, int at, int length) throws IOException {
            if (!task.active()) throw new SocketTimeoutException();
            int n = in.read(data, at, Math.min(length, LIMIT + 1 - used));
            if (n > 0 && (used += n) > LIMIT) throw new IOException();
            return n;
        }
        @Override public int read() throws IOException {
            byte[] single = new byte[1];
            return read(single, 0, 1) < 0 ? -1 : single[0] & 255;
        }
    }

    // Skip references, links, identifiers, affiliations, abstracts and all
    // other unrelated fields without building a complete in-memory JSON tree.
    private static String extract(JsonReader reader, String doi) throws IOException, JSONException {
        String status = null;
        JSONObject result = null;
        reader.beginObject();
        while (reader.hasNext()) {
            String key = reader.nextName();
            if ("status".equals(key)) {
                if (status != null || reader.peek() != JsonToken.STRING) throw new IllegalStateException();
                status = reader.nextString();
            } else if ("message".equals(key)) {
                if (result != null) throw new IllegalStateException();
                result = message(reader);
            } else reader.skipValue();
        }
        reader.endObject();
        if (reader.peek() != JsonToken.END_DOCUMENT || !"ok".equals(status) || result == null ||
                !DoiTask.valid(result.optString("DOI")) || !doi.equalsIgnoreCase(result.getString("DOI")))
            throw new IllegalStateException();
        return new JSONObject().put("status", "ok").put("message", result).toString();
    }

    private static JSONObject message(JsonReader reader) throws IOException, JSONException {
        JSONObject data = new JSONObject();
        reader.beginObject();
        while (reader.hasNext()) {
            String name = reader.nextName();
            if (data.has(name) && !"authorCount".equals(name)) throw new IllegalStateException();
            switch (name) {
                case "DOI":
                    if (reader.peek() != JsonToken.STRING) throw new IllegalStateException();
                    data.put(name, reader.nextString());
                    break;
                case "title": case "container-title":
                    if (reader.peek() == JsonToken.BEGIN_ARRAY) {
                        reader.beginArray();
                        JSONArray first = new JSONArray();
                        if (reader.hasNext()) first.put(text(reader, 4096));
                        while (reader.hasNext()) reader.skipValue();
                        reader.endArray();
                        data.put(name, first);
                    } else data.put(name, text(reader, 4096));
                    break;
                case "publisher": case "type": case "volume": case "issue": case "page":
                    data.put(name, text(reader, 4096));
                    break;
                case "published": case "issued": case "published-online": case "published-print":
                    if (reader.peek() == JsonToken.BEGIN_OBJECT) data.put(name, date(reader));
                    else reader.skipValue();
                    break;
                case "author":
                    if (reader.peek() == JsonToken.BEGIN_ARRAY) authors(reader, data);
                    else reader.skipValue();
                    break;
                default: reader.skipValue();
            }
        }
        reader.endObject();
        return data;
    }

    private static String text(JsonReader reader, int max) throws IOException {
        if (reader.peek() != JsonToken.STRING && reader.peek() != JsonToken.NUMBER) {
            reader.skipValue();
            return "";
        }
        String value = reader.nextString();
        if (value.length() <= max) return value;
        int end = Character.isHighSurrogate(value.charAt(max - 1)) ? max - 1 : max;
        return value.substring(0, end);
    }

    private static JSONObject date(JsonReader reader) throws IOException, JSONException {
        JSONArray parts = new JSONArray();
        reader.beginObject();
        while (reader.hasNext()) {
            if (!"date-parts".equals(reader.nextName()) || reader.peek() != JsonToken.BEGIN_ARRAY) {
                reader.skipValue();
                continue;
            }
            reader.beginArray();
            if (reader.hasNext() && reader.peek() == JsonToken.BEGIN_ARRAY && parts.length() == 0) {
                reader.beginArray();
                JSONArray row = new JSONArray();
                while (reader.hasNext() && row.length() < 3) row.put(text(reader, 8));
                while (reader.hasNext()) reader.skipValue();
                reader.endArray();
                parts.put(row);
            }
            while (reader.hasNext()) reader.skipValue();
            reader.endArray();
        }
        reader.endObject();
        return new JSONObject().put("date-parts", parts);
    }

    private static void authors(JsonReader reader, JSONObject message) throws IOException, JSONException {
        JSONArray names = new JSONArray();
        int count = 0;
        reader.beginArray();
        while (reader.hasNext()) {
            if (++count > MAX_AUTHORS) throw new IllegalStateException();
            if (count > 40) { reader.skipValue(); continue; }
            JSONObject author = new JSONObject();
            if (reader.peek() == JsonToken.BEGIN_OBJECT) {
                reader.beginObject();
                while (reader.hasNext()) {
                    String field = reader.nextName();
                    if ("given".equals(field) || "family".equals(field) || "name".equals(field))
                        author.put(field, text(reader, 256));
                    else reader.skipValue();
                }
                reader.endObject();
            } else reader.skipValue();
            names.put(author);
        }
        reader.endArray();
        message.put("author", names).put("authorCount", count);
    }
}
