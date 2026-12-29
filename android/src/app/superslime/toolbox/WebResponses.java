package app.superslime.toolbox;

import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.util.Collections;

final class WebResponses {
    private WebResponses() {}
    static WebResourceResponse denied() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked",
                Collections.singletonMap("Cache-Control", "no-store"), new ByteArrayInputStream(new byte[0]));
    }
}
