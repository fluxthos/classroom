package app.fluxthos.canvas.shell;

/**
 * Who may talk to the bridge: the top frame of exactly one origin. androidx.webkit injects the bridge object into every frame of
 * the allowed origin, so the listener checks again here: a frame of the right origin that is not the top frame, an origin that only
 * looks similar (other scheme, port or suffix) and an opaque origin are all refused (AC13).
 */
public final class OriginRule {
    private final String allowedOrigin;

    public OriginRule(String allowedOrigin) {
        if (allowedOrigin == null || allowedOrigin.isEmpty()) throw new IllegalArgumentException("allowed origin required");
        this.allowedOrigin = allowedOrigin;
    }

    /** `sourceOrigin` is the serialized origin of the sender, e.g. "https://fluxthos.github.io" (no trailing slash). Exact match. */
    public boolean allows(String sourceOrigin, boolean isMainFrame) {
        return isMainFrame && allowedOrigin.equals(sourceOrigin);
    }
}
