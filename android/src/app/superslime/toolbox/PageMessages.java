package app.superslime.toolbox;

import org.json.JSONObject;

final class PageMessages {
    static final String BACK = "(function(){try{return typeof window.superSlimeBack==='function'&&window.superSlimeBack()===true}catch(e){return false}})()";
    static final String READY = "(function(){try{return !!(window.isSecureContext&&window.crypto&&crypto.subtle"
            + "&&typeof crypto.randomUUID==='function'&&typeof window.superSlimeBack==='function')}"
            + "catch(e){return false}})()";
    private PageMessages() {}

    static String folder(String id, String state, String data) {
        String js = "window.dispatchEvent(new CustomEvent('super-slime-folder',{detail:{id:"
                + JSONObject.quote(id) + ",state:" + JSONObject.quote(state)
                + ",data:" + JSONObject.quote(data) + "}}));";
        return js.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
    }

    static String paste(boolean ok, String text, String error) {
        return event("super-slime-paste", ok, "text", text, error);
    }

    static String save(boolean ok, String name, String error) {
        return event("super-slime-save", ok, "name", name, error);
    }

    private static String event(String event, boolean ok, String key, String value, String error) {
        String js = "window.dispatchEvent(new CustomEvent(" + JSONObject.quote(event)
                + ",{detail:{ok:" + ok + "," + key + ":" + JSONObject.quote(value)
                + ",error:" + JSONObject.quote(error) + "}}));";
        return js.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
    }
}
