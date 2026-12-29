package app.superslime.toolbox;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.Random;

public final class BridgePolicyTest {
    private static int count;
    private static void check(boolean expected) {
        if (!expected) throw new AssertionError("Bridge policy case " + (count + 1));
        count++;
    }
    private static String copies(String value, int count) {
        StringBuilder out = new StringBuilder();
        while (count-- > 0) out.append(value);
        return out.toString();
    }

    private static String verifyTail(String original) {
        String name = BridgePolicy.filename(original);
        byte[] source = original.getBytes(StandardCharsets.UTF_8);
        byte[] bytes = name.getBytes(StandardCharsets.UTF_8);
        check(bytes.length <= 220 && bytes.length >= 40);
        check(Arrays.equals(Arrays.copyOfRange(source, source.length - 40, source.length),
                Arrays.copyOfRange(bytes, bytes.length - 40, bytes.length)));
        check(name.equals(new String(bytes, StandardCharsets.UTF_8)));
        check(BridgePolicy.filename(name).equals(name));
        return name;
    }

    public static void main(String[] args) throws Exception {
        String[] origins = {"https://cdn.jsdelivr.net"};
        String valid = "https://cdn.jsdelivr.net/npm/demo/data.js";
        check(BridgePolicy.allowedRequest(origins, valid, "GET", false));
        check(BridgePolicy.pinned(new String[]{valid}, valid));
        check(!BridgePolicy.pinned(new String[]{valid}, valid + "?x=1"));
        check(!BridgePolicy.pinned(new String[0], valid));
        check(BridgePolicy.allowedRequest(origins, "https://cdn.jsdelivr.net/npm/@scope/package@1.2.3/file.js", "GET", false));
        check(!BridgePolicy.allowedRequest(origins, "https://raw.githubusercontent.com/a/b/c/data.js", "GET", false));
        check(!BridgePolicy.allowedRequest(new String[0], valid, "GET", false));
        check(!BridgePolicy.allowedRequest(origins, valid, "POST", false));
        check(!BridgePolicy.allowedRequest(origins, valid, "GET", true));
        for (String url : new String[]{"file:///data/local", "content://provider/item", "http://cdn.jsdelivr.net/",
                "https://github.io/", "https://other.test/", "https://cdn.jsdelivr.net:8443/x",
                "https://appassets.androidplatform.net/", "https://a.github.io.example.org/x",
                "https://cdn.jsdelivr.net/gh/foo/bar", "https://cdn.jsdelivr.net/npm/../gh/foo/bar",
                "https://myproject.github.io/app.js", "https://cdn.jsdelivr.net/",
                "https://github.io@cdn.jsdelivr.net/x", "javascript:void(0)"}) {
            check(!BridgePolicy.allowedRequest(origins, url, "GET", false));
        }
        check("中文 报告.pdf".equals(BridgePolicy.filename("中文 报告.pdf")));
        String stem = copies("图", 72);
        String exact = stem + ".pdf";
        check(exact.equals(BridgePolicy.filename(exact))); // Exactly 220 UTF-8 bytes.
        String one = verifyTail(stem + "_第001页.png");
        String two = verifyTail(stem + "_第002页.png");
        check(!one.equals(two) && one.endsWith("_第001页.png") && two.endsWith("_第002页.png"));
        check(verifyTail(stem + "_第002页 (2).webp").endsWith("_第002页 (2).webp"));
        check(verifyTail(copies("😀", 145) + "_第一批.xlsx").endsWith("_第一批.xlsx"));
        check(verifyTail(copies("中😀", 600) + "_最终版.docx").endsWith("_最终版.docx"));
        check(verifyTail(copies("a", 217) + ".jpg").endsWith(".jpg"));
        check(BridgePolicy.filename(stem + "_第003页.jpg. ").endsWith("_第003页.jpg"));
        check("super-slime.bin".equals(BridgePolicy.filename("..")));
        check(!BridgePolicy.filename("..\\目录/文件.bin").contains("/"));
        check(!BridgePolicy.filename("财务\u202Etxt").contains("\u202E"));
        check("text/plain".equals(BridgePolicy.mime("TEXT/PLAIN; charset=utf-8")));
        check("application/octet-stream".equals(BridgePolicy.mime("text/html\nincorrect")));
        check(!BridgePolicy.plainText(new String(new char[BridgePolicy.MAX_TEXT + 1])));
        check(BridgePolicy.plainText("中文与\n换行"));
        for (String malformed : new String[]{"a", "AAA", "AB==AA==", "AAAA\n", "data:,QQ==", "==a=", "===="}) {
            check(BridgePolicy.decodedBytes(malformed) < 0);
        }
        for (int n : new int[]{0, 1, 2, 3, 24575, 24576, 24577, 512000}) {
            byte[] expected = new byte[n];
            new Random(n + 13).nextBytes(expected);
            String encoded = Base64.getEncoder().encodeToString(expected);
            check(BridgePolicy.decodedBytes(encoded) == n);
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            BridgePolicy.writeDecoded(encoded, data);
            check(Arrays.equals(data.toByteArray(), expected));
        }
        check(BridgePolicy.decodedBytes(new String(new char[(BridgePolicy.MAX_BYTES + 2) / 3 * 4 + 4])) < 0);
        System.out.println("BridgePolicy " + count + " checks passed");
    }
}
