package app.fluxthos.canvas.shell;

import java.util.List;
import java.util.Locale;

/**
 * Picks the activity that opens the board's Annotation settings (AC14, OQ2). Only a com.smarttech.* package whose activity class
 * names "annotation" is ever launched: a lookalike package or a foreign AnnotationActivity is ignored. null means "none found",
 * and the caller falls back to Android Settings.
 */
public final class AnnotationIntentChooser {
    private static final String SMART_PREFIX = "com.smarttech.";

    private AnnotationIntentChooser() {}

    public static final class Candidate {
        public final String pkg;
        public final String cls;

        public Candidate(String pkg, String cls) {
            this.pkg = pkg;
            this.cls = cls;
        }
    }

    /** True for an activity of a SMART package; these are the candidates worth reporting for OQ2 whatever their name. */
    public static boolean isSmart(Candidate c) {
        return c != null && c.pkg != null && c.pkg.startsWith(SMART_PREFIX);
    }

    public static Candidate choose(List<Candidate> candidates) {
        if (candidates == null) return null;
        for (Candidate c : candidates) {
            if (isSmart(c) && c.cls != null && c.cls.toLowerCase(Locale.ROOT).contains("annotation")) return c;
        }
        return null;
    }
}
