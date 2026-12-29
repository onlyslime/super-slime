package app.superslime.toolbox;

import android.content.ClipData;
import android.net.Uri;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

/** Real AOSP ClipData and event serializer. Taps, uptime and foreground are controlled. */
public final class PasteRequestTest {
    private static int checks;
    private static final String DATA = "测试 文件\n第二行 😀\u2028\u2029";
    private static final AtomicLong now = new AtomicLong(10_000L);
    private static final AtomicBoolean foreground = new AtomicBoolean(true);
    private static final AtomicBoolean busy = new AtomicBoolean(false);
    private static final AtomicInteger reads = new AtomicInteger();
    private static final PasteRequest state = new PasteRequest(busy, now::get);
    private static final Supplier<ClipData> forbidden = () -> { throw new AssertionError("clipboard read without consent"); };
    private static final Supplier<ClipData> text = () -> {
        reads.incrementAndGet();
        return ClipData.newPlainText("sample", DATA);
    };

    private static void check(boolean valid) {
        if (!valid) throw new AssertionError("paste case " + (checks + 1));
        checks++;
    }

    private static PasteRequest.Ticket begin() {
        PasteRequest.Ticket ticket = state.begin(foreground::get);
        check(ticket != null && state.current() == ticket && busy.get());
        check(state.show(ticket, true));
        return ticket;
    }

    private static String finish(PasteRequest.Ticket ticket, boolean approved, Supplier<ClipData> clipboard) {
        String result = state.finish(ticket, approved, PasteRequest.CANCELLED, foreground::get, clipboard);
        check(result != null && !busy.get() && state.current() == null);
        check(!state.show(ticket, true) && state.remaining(ticket) == 0);
        return result;
    }

    private static String failure(String reason) { return PageMessages.paste(false, "", reason); }

    public static void main(String[] args) {
        check(PasteRequest.MAX_MS > 0 && PasteRequest.MAX_MS < 300_000L);
        foreground.set(false);
        check(state.begin(foreground::get) == null && !busy.get());
        foreground.set(true);
        // A file-open, save, DOI or directory session owns this same flag.
        busy.set(true);
        check(state.begin(foreground::get) == null);
        check(state.finish(null, false, "", foreground::get, forbidden) == null && busy.get());
        busy.set(false);

        PasteRequest.Ticket delayed = state.begin(foreground::get);
        check(!state.show(delayed, false));
        check(failure(PasteRequest.CANCELLED).equals(finish(delayed, true, forbidden)));
        delayed = state.begin(foreground::get);
        now.addAndGet(PasteRequest.MAX_MS + 1);
        check(!state.show(delayed, true) && state.remaining(delayed) == 0);
        check(failure(PasteRequest.EXPIRED).equals(finish(delayed, true, forbidden)));

        PasteRequest.Ticket first = begin();
        check(!state.show(first, true));
        check(state.begin(foreground::get) == null);
        check(failure(PasteRequest.CANCELLED).equals(finish(first, false, forbidden)));
        busy.set(true);
        check(state.finish(first, true, "", foreground::get, forbidden) == null && busy.get());
        busy.set(false);
        PasteRequest.Ticket next = begin();
        check(first != next);
        // Old onCancel / onDismiss / timeout callbacks cannot consume the new request.
        check(state.finish(first, false, "", foreground::get, forbidden) == null && busy.get());
        check(state.finish(first, true, "", foreground::get, forbidden) == null && state.current() == next);
        now.addAndGet(PasteRequest.MAX_MS - 1);
        check(state.remaining(next) == 1);
        check(PageMessages.paste(true, DATA, "").equals(finish(next, true, text)));
        check(reads.get() == 1 && state.finish(next, true, "", foreground::get, text) == null && reads.get() == 1);

        PasteRequest.Ticket expired = begin();
        now.addAndGet(PasteRequest.MAX_MS);
        check(failure(PasteRequest.EXPIRED).equals(finish(expired, true, forbidden)));
        PasteRequest.Ticket stale = begin();
        now.addAndGet(310_000);
        check(failure(PasteRequest.EXPIRED).equals(finish(stale, true, forbidden)));
        PasteRequest.Ticket paused = begin();
        foreground.set(false);
        check(failure(PasteRequest.CANCELLED).equals(finish(paused, true, forbidden)));
        foreground.set(true);
        PasteRequest.Ticket removed = begin();
        check(failure("无法显示粘贴确认").equals(state.finish(removed, false, "无法显示粘贴确认", foreground::get, forbidden)));
        check(!busy.get());
        check(state.finish(removed, true, "", foreground::get, forbidden) == null);

        check(failure(PasteRequest.CANCELLED).equals(finish(begin(), true, () -> {
            foreground.set(false);
            return text.get();
        })));
        foreground.set(true);
        check(failure(PasteRequest.EXPIRED).equals(finish(begin(), true, () -> {
            now.addAndGet(PasteRequest.MAX_MS);
            return text.get();
        })));
        check(failure("系统未允许读取剪贴板").equals(finish(begin(), true, () -> { throw new SecurityException("private"); })));
        check(failure("剪贴板中没有可粘贴的文字").equals(finish(begin(), true, () -> null)));
        check(failure("剪贴板中没有可粘贴的文字").equals(finish(begin(), true,
                () -> ClipData.newRawUri("URI", Uri.parse("content://private/sample")))));
        check(failure("剪贴板文字超过 131072 个字符").equals(finish(begin(), true,
                () -> ClipData.newPlainText("huge", new String(new char[BridgePolicy.MAX_TEXT + 1])))));
        check(PageMessages.paste(true, DATA, "").equals(finish(begin(), true, text)));
        check(!busy.get() && reads.get() == 4);
        System.out.println("Clipboard consent, expiry, stale callbacks and exclusion " + checks + " checks passed");
    }
}
