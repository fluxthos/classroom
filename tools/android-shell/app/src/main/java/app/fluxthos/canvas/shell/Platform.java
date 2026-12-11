package app.fluxthos.canvas.shell;

import java.util.List;

/**
 * What the bridge needs from Android. The dispatcher is plain Java and talks only to this interface, so every rule
 * (origin, validation, reply shape) runs in JVM tests; AndroidPlatform is the thin edge that does the real work.
 * Implementations may throw: the dispatcher turns that into a "failed" reply.
 */
public interface Platform {
    /** Writes `text` as a file the teacher can find, under the display name `name`. */
    SaveResult saveFile(String name, String mime, String text);

    /** Hands an http(s) URL to the default browser. False when nothing could open it. */
    boolean openExternal(String url);

    /** Opens the board's Annotation settings if it can find them, else Android Settings, else nothing. */
    Opened openAnnotationSettings();

    /** Version of the WebView in use, or null when it cannot be read. */
    String webViewVersion();

    /** `folder` and `name` are what was really written: Android may rename on a clash, and the folder is the visible one. */
    final class SaveResult {
        public final boolean ok;
        public final String folder;
        public final String name;

        public SaveResult(boolean ok, String folder, String name) {
            this.ok = ok;
            this.folder = folder;
            this.name = name;
        }
    }

    /** `candidates` ("package/class") are the SMART activities found, for the field report; null when not enumerated. */
    final class Opened {
        public enum Kind { ANNOTATION, SETTINGS, NONE }

        public final Kind kind;
        public final List<String> candidates;

        public Opened(Kind kind, List<String> candidates) {
            this.kind = kind;
            this.candidates = candidates;
        }
    }
}
