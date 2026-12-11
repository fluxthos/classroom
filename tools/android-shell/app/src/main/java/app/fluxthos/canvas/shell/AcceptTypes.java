package app.fluxthos.canvas.shell;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * The page's file inputs say what they accept the way HTML does (".json", "application/pdf", "image/*"). The Android document
 * picker wants MIME types. Unknown extensions add nothing; when nothing concrete is left the picker is not filtered (AC8, AC10).
 */
public final class AcceptTypes {
    public static final String ANY = "*/*";

    private AcceptTypes() {}

    private static String forExtension(String ext) {
        switch (ext) {
            case ".json": return "application/json";
            case ".pdf": return "application/pdf";
            case ".png": return "image/png";
            case ".jpg":
            case ".jpeg": return "image/jpeg";
            case ".gif": return "image/gif";
            case ".webp": return "image/webp";
            default: return null;
        }
    }

    public static List<String> toMimeTypes(List<String> accept) {
        List<String> out = new ArrayList<>();
        if (accept != null) {
            for (String raw : accept) {
                if (raw == null) continue;
                String token = raw.trim().toLowerCase(Locale.ROOT);
                if (token.isEmpty()) continue;
                String mime = token.startsWith(".") ? forExtension(token) : (token.indexOf('/') > 0 ? token : null);
                if (mime == null) continue;
                if (mime.equals(ANY)) { out.clear(); break; }
                if (!out.contains(mime)) out.add(mime);
            }
        }
        if (out.isEmpty()) out.add(ANY);
        return out;
    }
}
