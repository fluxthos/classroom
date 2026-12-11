package app.fluxthos.canvas.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;

import java.util.Arrays;
import java.util.Collections;
import org.junit.Test;

/** AC14 / OQ2: only a com.smarttech.* activity that names annotation is launched; otherwise the caller falls back to Android Settings. */
public class AnnotationIntentChooserTest {
    private static AnnotationIntentChooser.Candidate c(String pkg, String cls) { return new AnnotationIntentChooser.Candidate(pkg, cls); }

    @Test
    public void picksTheSmartAnnotationActivity() {
        AnnotationIntentChooser.Candidate want = c("com.smarttech.settings", "com.smarttech.settings.AnnotationSettingsActivity");
        assertSame(want, AnnotationIntentChooser.choose(Arrays.asList(
            c("com.smarttech.settings", "com.smarttech.settings.TouchActivity"), want, c("com.android.settings", "Settings$AnnotationActivity"))));
    }

    @Test
    public void ignoresAnnotationActivitiesOfOtherPackages() {
        assertNull(AnnotationIntentChooser.choose(Arrays.asList(c("com.evil.app", "com.evil.app.AnnotationActivity"), c("com.smarttechnology.x", "AnnotationActivity"))));
    }

    @Test
    public void noCandidatesMeansNoChoice() {
        assertNull(AnnotationIntentChooser.choose(Collections.<AnnotationIntentChooser.Candidate>emptyList()));
        assertNull(AnnotationIntentChooser.choose(Arrays.asList(c("com.smarttech.settings", "com.smarttech.settings.TouchActivity"))));
    }

    @Test
    public void matchIsCaseInsensitive() {
        AnnotationIntentChooser.Candidate want = c("com.smarttech.ink", "com.smarttech.ink.ANNOTATION");
        assertEquals(want, AnnotationIntentChooser.choose(Arrays.asList(want)));
    }
}
