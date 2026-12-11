package app.fluxthos.canvas.shell;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** AC19 / UX §6: only a failed main-frame load shows the native offline screen; web card iframes keep their own error state. */
public class LoadFailurePolicyTest {
    @Test
    public void subframeFailuresNeverTriggerTheScreen() {
        assertEquals(LoadFailurePolicy.Failure.NONE, LoadFailurePolicy.classify(false, 0, false, true));
        assertEquals(LoadFailurePolicy.Failure.NONE, LoadFailurePolicy.classify(false, 500, true, false));
    }

    @Test
    public void mainFrameNetworkErrorIsOffline() {
        assertEquals(LoadFailurePolicy.Failure.OFFLINE, LoadFailurePolicy.classify(true, 0, false, true));
    }

    @Test
    public void mainFrameHttpErrorsAndSslAreServerFailures() {
        assertEquals(LoadFailurePolicy.Failure.SERVER, LoadFailurePolicy.classify(true, 400, false, false));
        assertEquals(LoadFailurePolicy.Failure.SERVER, LoadFailurePolicy.classify(true, 404, false, false));
        assertEquals(LoadFailurePolicy.Failure.SERVER, LoadFailurePolicy.classify(true, 503, false, false));
        assertEquals(LoadFailurePolicy.Failure.SERVER, LoadFailurePolicy.classify(true, 0, true, false));
    }

    @Test
    public void successfulAndRedirectStatusesAreNotFailures() {
        for (int status : new int[] {0, 200, 204, 301, 304, 399}) {
            assertEquals(String.valueOf(status), LoadFailurePolicy.Failure.NONE, LoadFailurePolicy.classify(true, status, false, false));
        }
    }
}
