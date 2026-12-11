package app.fluxthos.canvas.shell;

/**
 * Which failures of a page load put the native offline screen up (UX §6, AC19). Only the main frame counts: a web card that
 * fails inside its iframe keeps the page's own error state.
 */
public final class LoadFailurePolicy {
    public enum Failure {
        /** Nothing to show. */
        NONE,
        /** No network reached the server: "Pizarra needs the internet the first time". */
        OFFLINE,
        /** The server answered with an error or its certificate was refused: "Pizarra could not open". */
        SERVER
    }

    private LoadFailurePolicy() {}

    public static Failure classify(boolean isMainFrame, int httpStatus, boolean ssl, boolean networkError) {
        if (!isMainFrame) return Failure.NONE;
        if (ssl) return Failure.SERVER;
        if (networkError) return Failure.OFFLINE;
        return httpStatus >= 400 ? Failure.SERVER : Failure.NONE;
    }
}
