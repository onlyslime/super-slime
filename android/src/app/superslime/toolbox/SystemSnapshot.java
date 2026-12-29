package app.superslime.toolbox;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Build;
import android.os.StatFs;

import org.json.JSONException;
import org.json.JSONObject;

/** One foreground read. No device identifiers, running processes, file listing or storage requests. */
class SystemSnapshot {
    private static final long MAX_SAFE_INTEGER = 9007199254740991L;
    private final Context context;

    SystemSnapshot(Context context) { this.context = context; }

    static final class Volume {
        final long total, free, available;
        Volume(long total, long free, long available) {
            this.total = total;
            this.free = free;
            this.available = available;
        }
    }

    String release() { return Build.VERSION.RELEASE; }
    int apiLevel() { return Build.VERSION.SDK_INT; }
    ActivityManager.MemoryInfo memory() {
        ActivityManager service = context.getSystemService(ActivityManager.class);
        if (service == null) return null;
        ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
        service.getMemoryInfo(info);
        return info;
    }
    Volume volume() {
        // Only the app's own data volume. Neither the path nor its contents cross the bridge.
        StatFs stats = new StatFs(context.getDataDir().getAbsolutePath());
        return new Volume(stats.getTotalBytes(), stats.getFreeBytes(), stats.getAvailableBytes());
    }

    private static boolean validSize(long value) { return value > 0 && value <= MAX_SAFE_INTEGER; }

    long processCpuMillis() { return android.os.Process.getElapsedCpuTime(); }

    private JSONObject info(boolean monitor) throws JSONException {
        JSONObject result = new JSONObject();
        if (!monitor) {
            String version = release();
            int api = apiLevel();
            int processors = Runtime.getRuntime().availableProcessors();
            boolean valid = version != null && version.length() <= 32 && version.matches("[A-Za-z0-9][A-Za-z0-9._ -]*");
            result.put("androidVersion", valid ? version : JSONObject.NULL);
            result.put("apiLevel", api > 0 ? api : JSONObject.NULL);
            result.put("logicalProcessors", processors > 0 ? processors : JSONObject.NULL);
        }
        ActivityManager.MemoryInfo m;
        try { m = memory(); }
        catch (RuntimeException unavailable) { m = null; }
        boolean total = m != null && validSize(m.totalMem);
        boolean available = total && m.availMem >= 0 && m.availMem <= m.totalMem;
        result.put("totalMemoryBytes", total ? m.totalMem : JSONObject.NULL);
        result.put("availableMemoryBytes", available ? m.availMem : JSONObject.NULL);
        result.put("lowMemory", available ? m.lowMemory : JSONObject.NULL);
        return result;
    }

    private JSONObject storage() throws JSONException {
        JSONObject result = new JSONObject();
        Volume v;
        try { v = volume(); }
        catch (RuntimeException unavailable) { v = null; }
        boolean valid = v != null && validSize(v.total) && v.free <= v.total && v.available >= 0 && v.available <= v.free;
        result.put("totalBytes", valid ? v.total : JSONObject.NULL);
        result.put("freeBytes", valid ? v.free : JSONObject.NULL);
        result.put("availableBytes", valid ? v.available : JSONObject.NULL);
        return result;
    }

    final String read(String scope) {
        boolean monitor = "monitor".equals(scope);
        boolean all = monitor || "both".equals(scope);
        boolean system = all || "info".equals(scope);
        boolean disk = all || "disks".equals(scope);
        if (!system && !disk) return "";
        try {
            JSONObject result = new JSONObject().put("version", 1);
            if (system) result.put("info", info(monitor));
            if (disk) result.put("volume", storage());
            if (monitor) {
                // Cumulative CPU for this host process only. No system-wide
                // counters, PID, uptime or separate WebView renderer process.
                long cpu;
                try { cpu = processCpuMillis(); }
                catch (RuntimeException unavailable) { cpu = -1; }
                result.put("processCpuMillis", cpu >= 0 && cpu <= MAX_SAFE_INTEGER ? cpu : JSONObject.NULL);
            }
            return result.toString();
        } catch (JSONException | RuntimeException unavailable) {
            return "";
        }
    }
}
