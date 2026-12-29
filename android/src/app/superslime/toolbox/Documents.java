package app.superslime.toolbox;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;

import java.util.LinkedHashSet;

/** All document references come from the current Android picker result. */
final class Documents {
    private Documents() {}

    static Intent open(boolean multiple) {
        return new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
                .putExtra(Intent.EXTRA_LOCAL_ONLY, true).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    static Intent tree() {
        return new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                .putExtra(Intent.EXTRA_LOCAL_ONLY, true).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    // Reject remote and unknown providers rather than relying only on the picker
    // hint. Never put a returned URI on the JS bridge or persist its grant.
    static Uri selectedTree(Intent result) {
        if (result == null || (result.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION) == 0) return null;
        Uri uri = result.getData();
        if (uri == null || !"content".equals(uri.getScheme())
                || !"com.android.externalstorage.documents".equals(uri.getEncodedAuthority())
                || uri.getQuery() != null || uri.getFragment() != null
                || !DocumentsContract.isTreeUri(uri) || uri.getPathSegments().size() != 2) return null;
        ClipData clip = result.getClipData();
        if (clip != null && (clip.getItemCount() != 1 || !uri.equals(clip.getItemAt(0).getUri()))) return null;
        String id = DocumentsContract.getTreeDocumentId(uri);
        int colon = id.indexOf(':');
        if (colon < 1 || id.length() > 1024 || id.indexOf('\0') >= 0) return null;
        // Even legacy pickers must present a subdirectory, never a volume root.
        for (String part : id.substring(colon + 1).split("/", -1)) {
            if (part.isEmpty() || ".".equals(part) || "..".equals(part)) return null;
        }
        return uri;
    }

    static Intent create(String name, String mime) {
        return new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mime).putExtra(Intent.EXTRA_TITLE, name).putExtra(Intent.EXTRA_LOCAL_ONLY, true)
                .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
    }

    static boolean allowed(Uri uri, String app) {
        return uri != null && "content".equals(uri.getScheme()) && uri.getAuthority() != null
                && !uri.getAuthority().isEmpty() && !app.equals(uri.getAuthority());
    }

    static Uri[] selected(Intent result, String app, boolean multiple) {
        if (result == null) return null;
        LinkedHashSet<Uri> files = new LinkedHashSet<>();
        ClipData clip = result.getClipData();
        int limit = multiple ? BridgePolicy.MAX_FILES : 1;
        if (clip != null && clip.getItemCount() > limit) throw new IllegalArgumentException();
        if (allowed(result.getData(), app)) files.add(result.getData());
        if (clip != null) for (int i = 0; i < clip.getItemCount(); i++) {
            Uri uri = clip.getItemAt(i).getUri();
            if (allowed(uri, app)) files.add(uri);
        }
        if (files.size() > limit) throw new IllegalArgumentException();
        return files.isEmpty() ? null : files.toArray(new Uri[0]);
    }

    static String plainClip(ClipData clip) {
        if (clip == null || clip.getItemCount() == 0) return null;
        // Never dereference content URIs or convert arbitrary clipboard data.
        CharSequence content = clip.getItemAt(0).getText();
        if (content == null) return null;
        if (content.length() > BridgePolicy.MAX_TEXT) throw new IllegalArgumentException();
        return content.toString();
    }
}
