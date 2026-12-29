package app.superslime.toolbox;

import org.json.JSONObject;

import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/** Consent state machine. No Activity or socket is required. */
public final class DoiTaskTest {
    static final String ID = "52d49fdb-8e42-4ac0-b25d-a1bd90865410";
    static final String DOI = "10.1038/nphys1170";
    private static int count;
    static void check(boolean ok) {
        if (!ok) throw new AssertionError("DOI task " + (count + 1));
        count++;
    }

    static final class Owner implements DoiTask.Listener {
        DoiTask.Result received;
        @Override public void doiComplete(DoiTask task, DoiTask.Result result) { received = task.finish(result); }
    }

    static void posted(LinkedBlockingQueue<Runnable> queue) throws Exception {
        Runnable action = queue.poll(3, TimeUnit.SECONDS);
        if (action == null) throw new AssertionError("no DOI delivery");
        action.run();
    }

    public static void main(String[] args) throws Exception {
        check(DoiTask.create(null, DOI) == null && DoiTask.create(ID + "/", DOI) == null);
        check(DoiTask.valid(DOI) && DoiTask.valid("10.123456789/abc(1):X/Y_-;."));
        char[] fill = new char[247];
        Arrays.fill(fill, 'A');
        check(DoiTask.valid("10.1038/" + new String(fill)));
        check(!DoiTask.valid("10.1038/x" + new String(fill)));
        for (String bad : new String[]{null, "", "10.123/x", "10.1234567890/x", "10.1038/", "10.1038/..",
                "10.1038//x", "10.1038/x/.", "10.1038/x/../y", "10.1038/(:;)", "10.1038/x/", "10.1038/x\\y",
                "10.1038/%2f", "10.1038/数据", "10.1038/ä", "10.1038/x?token=1", "10.1038/x#hash",
                "10.1038/nphys1170\n", "10.1038/a 10.1234/b", "10.1038/abc\r\nCookie:whatever",
                "file:///private.txt", "https://doi.org/10.1038/nphys1170", "mailto:a@b.com", " 10.1038/a",
                "10.1038/../other", "10.1038/123\"", "10.1038/'", "10.1038/x\u0000y"}) {
            DoiTask task = DoiTask.create(ID, bad);
            check(task != null && task.doi == null && !task.ask(true));
        }
        check(!BridgePolicy.allowedRequest(BuildProfile.ORIGINS, "https://api.crossref.org/works/" + DOI, "GET", false));
        DoiTask ignored = DoiTask.create(ID, DOI);
        String prompt = DoiSource.prompt(DOI);
        check(prompt.contains("https://api.crossref.org/works/") && prompt.contains(DOI) && prompt.contains("IP"));
        check(!ignored.ask(false) && !ignored.claim());
        check(ignored.ask(true) && !ignored.ask(true));
        AtomicInteger calls = new AtomicInteger();
        Owner owner = new Owner();
        LinkedBlockingQueue<Runnable> queue = new LinkedBlockingQueue<>();
        DoiTask.Query lookup = task -> {
            calls.incrementAndGet();
            if (!task.claim() || task.claim()) throw new AssertionError("consent reuse");
            return new DoiTask.Result("ok", "{}");
        };
        check(!ignored.approve(false, lookup, queue::add, owner));
        check(!ignored.cancel("other") && ignored.cancel(ID) && !ignored.cancel(ID));
        check(!ignored.approve(true, lookup, queue::add, owner));
        check("cancelled".equals(ignored.finish(new DoiTask.Result("ok")).state));
        check(ignored.finish(new DoiTask.Result("ok")) == null && calls.get() == 0);

        AtomicLong clock = new AtomicLong();
        DoiTask stale = DoiTask.create(ID, DOI, clock::get);
        check(stale.ask(true));
        clock.addAndGet(DoiTask.ASK_MS * 1_000_000L);
        check(stale.expired() && !stale.approve(true, lookup, queue::add, owner));
        check("timeout".equals(stale.finish(new DoiTask.Result("unavailable")).state));
        check(calls.get() == 0);
        DoiTask slow = DoiTask.create(ID, DOI, clock::get);
        check(slow.ask(true) && slow.approve(true, lookup, queue::add, owner));
        check(!slow.approve(true, lookup, queue::add, owner));
        Runnable delivered = queue.poll(3, TimeUnit.SECONDS);
        check(delivered != null && calls.get() == 1);
        clock.addAndGet(DoiTask.GET_MS * 1_000_000L);
        delivered.run();
        check("timeout".equals(owner.received.state) && owner.received.json.isEmpty());
        owner.received = null;

        DoiTask running = DoiTask.create(ID, DOI);
        CountDownLatch began = new CountDownLatch(1), disconnected = new CountDownLatch(1);
        check(running.ask(true) && running.approve(true, task -> {
            if (!task.claim() || !task.track(disconnected::countDown)) throw new AssertionError();
            began.countDown();
            try { disconnected.await(3, TimeUnit.SECONDS); }
            catch (InterruptedException expected) { /* Still wait for the late delivery. */ }
            return new DoiTask.Result("ok", "unreachable");
        }, queue::add, owner));
        check(began.await(3, TimeUnit.SECONDS));
        check(running.cancel(ID) && "cancelled".equals(running.finish(new DoiTask.Result("error")).state));
        check(disconnected.await(3, TimeUnit.SECONDS));
        posted(queue);
        check(owner.received == null);
        DoiTask retry = DoiTask.create(ID, DOI);
        check(retry.ask(true) && retry.approve(true, lookup, queue::add, owner));
        posted(queue);
        check("ok".equals(owner.received.state) && calls.get() == 2);

        String value = "'\"</script>\n\u2028\u2029\\注释😀";
        String json = new JSONObject().put("title", value).toString();
        String script = new DoiTask.Result("ok", json).event(ID);
        check(!script.contains("</script>") && !script.contains("\u2028") && !script.contains("\u2029"));
        String prefix = "window.dispatchEvent(new CustomEvent('super-slime-doi',{detail:";
        check(script.startsWith(prefix) && script.endsWith("}));"));
        JSONObject detail = new JSONObject(script.substring(prefix.length(), script.length() - 4));
        check(ID.equals(detail.getString("id")) && "ok".equals(detail.getString("state")));
        check(value.equals(new JSONObject(detail.getString("json")).getString("title")));
        check(new DoiTask.Result("invalid", "sensitive").json.isEmpty());
        System.out.println("DOI consent, events and lifecycle " + count + " checks passed");
    }
}
