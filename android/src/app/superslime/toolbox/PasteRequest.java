package app.superslime.toolbox;

import android.content.ClipData;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

/** One native foreground confirmation. No clipboard content is retained here. */
final class PasteRequest {
    // Shorter than the page's five-minute limit. Elapsed realtime also counts
    // time in deep sleep, unlike a delayed Handler callback.
    static final long MAX_MS = 120_000;
    static final String EXPIRED = "粘贴确认已过期，请重试";
    static final String CANCELLED = "已取消";
    static final class Ticket {
        private final long expires;
        private boolean shown;
        private Ticket(long expires) { this.expires = expires; }
    }

    private final AtomicBoolean busy;
    private final LongSupplier clock;
    private Ticket current;

    PasteRequest(AtomicBoolean busy, LongSupplier clock) {
        this.busy = busy;
        this.clock = clock;
    }

    synchronized Ticket begin(BooleanSupplier foreground) {
        if (current != null || !foreground.getAsBoolean() || !busy.compareAndSet(false, true)) return null;
        current = new Ticket(clock.getAsLong() + MAX_MS);
        return current;
    }

    synchronized Ticket current() { return current; }

    synchronized long remaining(Ticket ticket) {
        if (ticket == null || current != ticket) return 0;
        return Math.max(0L, ticket.expires - clock.getAsLong());
    }

    synchronized boolean show(Ticket ticket, boolean foreground) {
        if (!foreground || remaining(ticket) == 0 || ticket.shown) return false;
        ticket.shown = true;
        return true;
    }

    // Returns null for stale callbacks. They must never unlock a newer file,
    // directory or clipboard operation, even if the old dialog dismisses late.
    synchronized String finish(Ticket ticket, boolean consent, String error,
                               BooleanSupplier foreground, Supplier<ClipData> clipboard) {
        if (ticket == null || current != ticket) return null;
        current = null;
        try {
            if (clock.getAsLong() >= ticket.expires) return failure(EXPIRED);
            if (!consent || !ticket.shown) return failure(error);
            if (!foreground.getAsBoolean()) return failure(CANCELLED);
            ClipData clip = clipboard.get();
            String text = Documents.plainClip(clip);
            if (!foreground.getAsBoolean()) return failure(CANCELLED);
            if (clock.getAsLong() >= ticket.expires) return failure(EXPIRED);
            if (text == null) return failure("剪贴板中没有可粘贴的文字");
            return PageMessages.paste(true, text, "");
        } catch (IllegalArgumentException tooLong) {
            return failure("剪贴板文字超过 131072 个字符");
        } catch (RuntimeException denied) {
            return failure("系统未允许读取剪贴板");
        } finally {
            busy.set(false);
        }
    }

    private static String failure(String error) {
        return PageMessages.paste(false, "", error == null || error.isEmpty() ? CANCELLED : error);
    }
}
