package app.superslime.toolbox;

import java.io.IOException;
import java.io.OutputStream;
import java.net.URI;
import java.util.Base64;
import java.util.Locale;
import java.util.regex.Pattern;

/** Shared validations are independent from Android and exercised on the desktop JVM. */
final class BridgePolicy {
    static final String ORIGIN = "https://appassets.androidplatform.net/";
    static final int MAX_FILES = 64;
    static final int MAX_TEXT = 128 * 1024;
    static final int MAX_BYTES = 32 * 1024 * 1024;
    private static final int BLOCK = 32 * 1024;
    private static final int MAX_NAME_BYTES = 220;
    private static final int KEEP_NAME_TAIL = 40;
    private static final Pattern MIME = Pattern.compile("[a-z0-9][a-z0-9.+_-]{0,80}/[a-z0-9][a-z0-9.+_-]{0,120}");

    private BridgePolicy() {}

    static boolean plainText(String value) {
        return value != null && value.length() <= MAX_TEXT;
    }

    static boolean pinned(String[] approved, String requested) {
        for (String resource : approved) if (resource.equals(requested)) return true;
        return false;
    }

    static String mime(String value) {
        if (value == null || value.length() > 300) return "application/octet-stream";
        String candidate = value.split(";", 2)[0].trim().toLowerCase(Locale.US);
        return MIME.matcher(candidate).matches() ? candidate : "application/octet-stream";
    }

    private static int utf8Length(int cp) {
        return cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
    }

    static String filename(String value) {
        if (value == null || value.isEmpty()) return "super-slime.bin";
        // Keep the cost bounded even if the browser supplies an unusually long title.
        if (value.length() > 512) value = value.substring(0, 256) + value.substring(value.length() - 256);
        StringBuilder result = new StringBuilder();
        for (int i = 0; i < value.length();) {
            int cp = value.codePointAt(i);
            i += Character.charCount(cp);
            if (Character.isISOControl(cp) || Character.getType(cp) == Character.FORMAT
                    || Character.getType(cp) == Character.SURROGATE || "\\/:*?\"<>|".indexOf(cp) >= 0) cp = '_';
            if (result.length() == 0 && (cp == '.' || Character.isWhitespace(cp))) continue;
            result.appendCodePoint(cp);
        }
        String cleaned = result.toString().replaceFirst("[.\\s]+$", "");
        if (cleaned.isEmpty()) return "super-slime.bin";
        if (cleaned.getBytes(java.nio.charset.StandardCharsets.UTF_8).length <= MAX_NAME_BYTES) return cleaned;

        // Page numbers, duplicate suffixes and extensions are at the end. Preserve
        // at least the final 40 UTF-8 bytes without splitting a Unicode code point.
        int tail = cleaned.length(), kept = 0;
        while (kept < KEEP_NAME_TAIL) {
            int cp = cleaned.codePointBefore(tail);
            kept += utf8Length(cp);
            tail -= Character.charCount(cp);
        }
        int prefix = 0, budget = MAX_NAME_BYTES - utf8Length('…') - kept;
        while (prefix < tail) {
            int cp = cleaned.codePointAt(prefix);
            budget -= utf8Length(cp);
            if (budget < 0) break;
            prefix += Character.charCount(cp);
        }
        return cleaned.substring(0, prefix) + '…' + cleaned.substring(tail);
    }

    static int decodedBytes(String encoded) {
        if (encoded == null || encoded.length() > (MAX_BYTES + 2) / 3 * 4 || encoded.length() % 4 != 0) return -1;
        int length = encoded.length();
        int pad = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
        int bytes = length / 4 * 3 - pad;
        if (bytes > MAX_BYTES) return -1;
        for (int i = 0; i < length - pad; i++) {
            char c = encoded.charAt(i);
            if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                    (c >= '0' && c <= '9') || c == '+' || c == '/') continue;
            return -1;
        }
        return bytes;
    }

    static void writeDecoded(String encoded, OutputStream stream) throws IOException {
        Base64.Decoder decoder = Base64.getDecoder();
        for (int i = 0; i < encoded.length(); i += BLOCK) {
            if (Thread.currentThread().isInterrupted()) throw new IOException("保存已取消");
            stream.write(decoder.decode(encoded.substring(i, Math.min(i + BLOCK, encoded.length()))));
        }
    }

    /** Only direct GET subrequests to secure origins explicitly selected by the build. */
    static boolean allowedRequest(String[] origins, String absolute, String method, boolean mainFrame) {
        if (mainFrame || !"GET".equals(method) || absolute == null || absolute.length() > 4096) return false;
        try {
            URI uri = URI.create(absolute);
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getRawUserInfo() != null || uri.getHost() == null
                    || uri.getPort() != -1 && uri.getPort() != 443 || uri.getFragment() != null) return false;
            String host = uri.getHost().toLowerCase(Locale.US);
            if ("appassets.androidplatform.net".equals(host) || host.endsWith(".") || host.indexOf(':') >= 0) return false;
            String path = uri.getPath();
            if (path == null || path.indexOf('\\') >= 0 || path.contains("/../") || path.contains("/./")
                    || path.endsWith("/..") || path.endsWith("/.") || path.indexOf('\0') >= 0) return false;
            if ("cdn.jsdelivr.net".equals(host) && (!path.startsWith("/npm/") || !uri.getRawPath().startsWith("/npm/")))
                return false;
            for (String origin : origins) if (origin.equals("https://" + host)) return true;
        } catch (IllegalArgumentException invalid) {
            return false;
        }
        return false;
    }
}
