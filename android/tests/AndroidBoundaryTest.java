package app.superslime.toolbox;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceResponse;

import java.io.File;
import java.io.FileOutputStream;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;

import org.json.JSONObject;

/** Tests against the actual AOSP framework classes, with no device or user data. */
public final class AndroidBoundaryTest {
    private static final String PACKAGE = "app.superslime.toolbox";
    private static int count;
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError("Android boundary case " + (count + 1));
        count++;
    }


    // An unmodified AOSP MemoryInfo is available on the test JVM. Substitute
    // only the device services (Binder, Build properties and statvfs).
    private static class Sample extends SystemSnapshot {
        int ram, disk, info, cpu;
        boolean fail, invalid;

        Sample() { super(null); }
        @Override String release() { info++; return invalid ? "bad\nvalue" : "14"; }
        @Override int apiLevel() { info++; return invalid ? -1 : 34; }
        @Override long processCpuMillis() {
            cpu++;
            if (fail) throw new SecurityException("private");
            return invalid ? -1 : 250L * (cpu - 1);
        }
        @Override android.app.ActivityManager.MemoryInfo memory() {
            ram++;
            if (fail) throw new SecurityException("hidden path /data/private");
            android.app.ActivityManager.MemoryInfo m = new android.app.ActivityManager.MemoryInfo();
            m.totalMem = 6L << 30;
            m.availMem = invalid ? m.totalMem + 1 : 1L << 30;
            m.lowMemory = false;
            return m;
        }
        @Override Volume volume() {
            disk++;
            if (fail) throw new IllegalArgumentException("/data/private");
            return invalid ? new Volume(1, 3, 2) : new Volume(128L << 30, 20L << 30, 18L << 30);
        }
    }

    private static void systemChecks() throws Exception {
        Sample sample = new Sample();
        check(sample.read(null).isEmpty() && sample.read("disk").isEmpty() && sample.read("/data").isEmpty());
        check(sample.info == 0 && sample.ram == 0 && sample.disk == 0);
        JSONObject snap = new JSONObject(sample.read("disks"));
        check(snap.getInt("version") == 1 && snap.length() == 2 && !snap.has("info"));
        check(sample.ram == 0 && sample.info == 0 && sample.disk == 1);
        JSONObject volume = snap.getJSONObject("volume");
        check(volume.length() == 3 && volume.getLong("totalBytes") == 128L << 30);
        check(volume.getLong("freeBytes") == 20L << 30 && volume.getLong("availableBytes") == 18L << 30);
        snap = new JSONObject(sample.read("info"));
        check(snap.length() == 2 && !snap.has("volume") && sample.ram == 1 && sample.disk == 1);
        JSONObject info = snap.getJSONObject("info");
        check(info.length() == 6 && info.getString("androidVersion").equals("14") && info.getInt("apiLevel") == 34);
        check(info.getInt("logicalProcessors") == Runtime.getRuntime().availableProcessors());
        check(info.getLong("totalMemoryBytes") == 6L << 30 && info.getLong("availableMemoryBytes") == 1L << 30);
        check(!info.getBoolean("lowMemory"));
        snap = new JSONObject(sample.read("both"));
        check(snap.length() == 3 && sample.ram == 2 && sample.disk == 2);
        check(snap.getJSONObject("volume").getLong("availableBytes") == 18L << 30);
        sample.fail = true;
        snap = new JSONObject(sample.read("both"));
        check(!snap.toString().contains("private") && snap.getJSONObject("volume").isNull("availableBytes"));
        check(snap.getJSONObject("info").isNull("totalMemoryBytes") && snap.getJSONObject("info").isNull("lowMemory"));
        check(snap.getJSONObject("info").getInt("logicalProcessors") > 0);
        sample.fail = false;
        sample.invalid = true;
        snap = new JSONObject(sample.read("both"));
        check(snap.getJSONObject("info").isNull("androidVersion") && snap.getJSONObject("info").isNull("apiLevel"));
        check(snap.getJSONObject("info").isNull("availableMemoryBytes"));
        check(snap.getJSONObject("volume").isNull("freeBytes"));
        SystemSnapshot full = new Sample() {
            @Override Volume volume() { return new Volume(1000, 100, 0); }
        };
        check(new JSONObject(full.read("disks")).getJSONObject("volume").getLong("availableBytes") == 0);
        check(sample.cpu == 0);
        Sample monitor = new Sample();
        snap = new JSONObject(monitor.read("monitor"));
        check(snap.length() == 4 && snap.getLong("processCpuMillis") == 0);
        check(snap.getJSONObject("info").length() == 3 && !snap.getJSONObject("info").has("androidVersion"));
        check(snap.getJSONObject("info").getLong("availableMemoryBytes") == 1L << 30);
        check(snap.getJSONObject("volume").getLong("availableBytes") == 18L << 30);
        check(monitor.ram == 1 && monitor.disk == 1 && monitor.cpu == 1 && monitor.info == 0);
        check(new JSONObject(monitor.read("monitor")).getLong("processCpuMillis") == 250);
        monitor.fail = true;
        snap = new JSONObject(monitor.read("monitor"));
        check(!snap.toString().contains("private") && snap.isNull("processCpuMillis"));
        check(snap.getJSONObject("info").isNull("availableMemoryBytes") && snap.getJSONObject("volume").isNull("availableBytes"));
        monitor.fail = false;
        monitor.invalid = true;
        check(new JSONObject(monitor.read("monitor")).isNull("processCpuMillis"));
    }

    public static void main(String[] args) throws Exception {
        Intent open = Documents.open(true);
        check(Intent.ACTION_OPEN_DOCUMENT.equals(open.getAction()));
        check(open.hasCategory(Intent.CATEGORY_OPENABLE));
        check(open.getBooleanExtra(Intent.EXTRA_LOCAL_ONLY, false));
        check(open.getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, false));
        check(!Documents.open(false).getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, true));
        check(open.getFlags() == Intent.FLAG_GRANT_READ_URI_PERMISSION);
        check(open.getData() == null && "*/*".equals(open.getType()));
        Intent create = Documents.create("处理 结果.pdf", "application/pdf");
        check(Intent.ACTION_CREATE_DOCUMENT.equals(create.getAction()));
        check(create.hasCategory(Intent.CATEGORY_OPENABLE));
        check(create.getBooleanExtra(Intent.EXTRA_LOCAL_ONLY, false));
        check(create.getFlags() == Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        check(create.getData() == null && "application/pdf".equals(create.getType()));
        check("处理 结果.pdf".equals(create.getStringExtra(Intent.EXTRA_TITLE)));

        Uri a = Uri.parse("content://local.documents/document/中文%20文件.pdf");
        Uri b = Uri.parse("content://local.documents/document/第二份.pdf");
        check(Documents.selected(null, PACKAGE, true) == null);
        check(Documents.selected(new Intent(), PACKAGE, false) == null);
        check(!Documents.allowed(Uri.parse("file:///sample.txt"), PACKAGE));
        check(!Documents.allowed(Uri.parse("content://app.superslime.toolbox/item"), PACKAGE));
        check(!Documents.allowed(Uri.parse("https://cdn.jsdelivr.net/npm/example"), PACKAGE));
        check("中文 文件.pdf".equals(Documents.selected(new Intent().setData(a), PACKAGE, false)[0].getLastPathSegment()));
        ClipData clip = ClipData.newRawUri("a", a);
        clip.addItem(new ClipData.Item(b));
        Intent result = new Intent().setData(a);
        result.setClipData(clip);
        Uri[] selected = Documents.selected(result, PACKAGE, true);
        check(selected.length == 2 && selected[0].equals(a) && selected[1].equals(b));
        try {
            Documents.selected(result, PACKAGE, false);
            throw new AssertionError("single mode accepted two files");
        } catch (IllegalArgumentException expected) { count++; }
        for (int i = 2; i <= BridgePolicy.MAX_FILES; i++) clip.addItem(new ClipData.Item(a));
        try {
            Documents.selected(result, PACKAGE, true);
            throw new AssertionError("too many files accepted");
        } catch (IllegalArgumentException expected) { count++; }

        check(Documents.plainClip(null) == null);
        check(Documents.plainClip(ClipData.newRawUri("URI", a)) == null);
        String contents = "中文 文本 😀\n引号 ' \" 和反斜杠 \\ \u2028\u2029";
        check(contents.equals(Documents.plainClip(ClipData.newPlainText("sample", contents))));
        try {
            Documents.plainClip(ClipData.newPlainText("sample", new String(new char[BridgePolicy.MAX_TEXT + 1])));
            throw new AssertionError("oversized clipboard text accepted");
        } catch (IllegalArgumentException expected) { count++; }
        WebResourceResponse denied = WebResponses.denied();
        check(denied.getStatusCode() == 403 && denied.getData().read() == -1);
        Set<String> exposed = new HashSet<>();
        for (Method method : MainActivity.Bridge.class.getDeclaredMethods()) {
            if (method.isAnnotationPresent(JavascriptInterface.class)) {
                check(exposed.add(method.getName()));
                check(java.lang.reflect.Modifier.isPublic(method.getModifiers()));
            }
        }
        check(exposed.size() == 13 && exposed.contains("saveBase64") && exposed.contains("requestPaste") && exposed.contains("copyText"));
        check(exposed.contains("requestDoi") && exposed.contains("cancelDoi"));
        check(MainActivity.Bridge.class.getMethod("requestDoi", String.class, String.class).getReturnType() == boolean.class);
        check(MainActivity.Bridge.class.getMethod("cancelDoi", String.class).getReturnType() == boolean.class);
        check(exposed.contains("resolveShare"));
        check(MainActivity.Bridge.class.getMethod("resolveShare", String.class, boolean.class).getReturnType() == boolean.class);
        check(exposed.contains("startFolderScan") && exposed.contains("cancelFolderScan"));
        check(MainActivity.Bridge.class.getMethod("startFolderScan", String.class, double.class, double.class).getReturnType() == boolean.class);
        check(MainActivity.Bridge.class.getMethod("cancelFolderScan", String.class).getReturnType() == boolean.class);
        check(Intent.ACTION_OPEN_DOCUMENT_TREE.equals(Documents.tree().getAction()));
        check(Documents.tree().getFlags() == Intent.FLAG_GRANT_READ_URI_PERMISSION);
        check(exposed.contains("beginSave") && exposed.contains("appendSave")
                && exposed.contains("finishSave") && exposed.contains("abortSave"));
        check(exposed.contains("systemSnapshot"));
        check(MainActivity.Bridge.class.getMethod("systemSnapshot", String.class).getReturnType() == String.class);
        systemChecks();
        JSONObject events = new JSONObject();
        events.put("text", contents);
        events.put("save", PageMessages.save(true, "保存 副本.pdf", ""));
        events.put("cancel", PageMessages.save(false, "取消.pdf", "已取消"));
        events.put("paste", PageMessages.paste(true, contents, ""));
        events.put("back", PageMessages.BACK);
        events.put("ready", PageMessages.READY);
        try (FileOutputStream out = new FileOutputStream(new File(args[0]))) {
            out.write(events.toString().getBytes(StandardCharsets.UTF_8));
        }
        System.out.println("AOSP Intents, URI, clipboard and bridge " + count + " checks passed");
    }
}
