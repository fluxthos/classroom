package app.fluxthos.canvas.shell;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** AC11: the ways a URL can say one thing and mean another. The contract vectors cover the plain cases; these are the disguises. */
public class UrlPolicyEdgeTest {
    private static final String START = "https://fluxthos.github.io/classroom/canvas/";
    private final UrlPolicy policy = new UrlPolicy(START);

    private void assertDecision(UrlPolicy.Decision want, String url) {
        assertEquals(url, want, policy.decide(url));
    }

    @Test
    public void credentialsInTheUrlNeverStay() {
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://x@fluxthos.github.io/classroom/canvas/");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://user:pw@fluxthos.github.io/classroom/canvas/");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://fluxthos.github.io@evil.example/classroom/canvas/");
    }

    @Test
    public void schemeAndHostAreCaseInsensitive() {
        assertDecision(UrlPolicy.Decision.STAY, "HTTPS://FLUXTHOS.GITHUB.IO/classroom/canvas/");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "HTTP://FLUXTHOS.GITHUB.IO/classroom/canvas/");
        assertDecision(UrlPolicy.Decision.BLOCK, "JAVASCRIPT:alert(1)");
    }

    @Test
    public void dotSegmentsAreResolvedAlsoWhenPercentEncoded() {
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://fluxthos.github.io/classroom/canvas/%2e%2e/probe/");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://fluxthos.github.io/classroom/canvas/.%2E/probe/");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://fluxthos.github.io/classroom/canvas/%2E./probe/");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://fluxthos.github.io/classroom/canvas/..");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://fluxthos.github.io/classroom/canvas/a/../../probe/");
        assertDecision(UrlPolicy.Decision.STAY, "https://fluxthos.github.io/classroom/canvas/./index.html");
        assertDecision(UrlPolicy.Decision.STAY, "https://fluxthos.github.io/classroom/canvas/vendor/../index.html");
        assertDecision(UrlPolicy.Decision.STAY, "https://fluxthos.github.io/classroom/../classroom/canvas/");
    }

    @Test
    public void backslashesAreSlashesAsInTheBrowser() {
        assertDecision(UrlPolicy.Decision.STAY, "https://fluxthos.github.io\\classroom\\canvas\\");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://fluxthos.github.io\\@evil.example/");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://evil.example\\@fluxthos.github.io/classroom/canvas/");
    }

    @Test
    public void controlCharactersCannotHideAScheme() {
        assertDecision(UrlPolicy.Decision.BLOCK, "java\nscript:alert(1)");
        assertDecision(UrlPolicy.Decision.BLOCK, " \tjavascript:alert(1)");
        assertDecision(UrlPolicy.Decision.STAY, "ht\ntps://fluxthos.github.io/classroom/canvas/");
    }

    @Test
    public void explicitDefaultPortIsNoPortAnyOtherPortIsAnotherSite() {
        assertDecision(UrlPolicy.Decision.STAY, "https://fluxthos.github.io:443/classroom/canvas/");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://fluxthos.github.io:80/classroom/canvas/");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://fluxthos.github.io:8443/classroom/canvas/");
        assertDecision(UrlPolicy.Decision.BLOCK, "https://fluxthos.github.io:abc/classroom/canvas/");
        assertDecision(UrlPolicy.Decision.BLOCK, "https://fluxthos.github.io:99999/classroom/canvas/");
    }

    @Test
    public void lookalikesOfTheHostOrThePathLeaveTheApp() {
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://fluxthos.github.io./classroom/canvas/");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://fluxthos-github.io/classroom/canvas/");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://fluxthos.github.io/Classroom/Canvas/");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://fluxthos.github.io/classroom/canvas");
        assertDecision(UrlPolicy.Decision.EXTERNAL, "https://fluxthos.github.io?next=/classroom/canvas/");
    }

    @Test
    public void malformedHttpUrlsAreDroppedNotLaunched() {
        assertDecision(UrlPolicy.Decision.BLOCK, "https://");
        assertDecision(UrlPolicy.Decision.BLOCK, "https:///");
        assertDecision(UrlPolicy.Decision.BLOCK, "https://@/x");
        assertDecision(UrlPolicy.Decision.BLOCK, "//fluxthos.github.io/classroom/canvas/");
        assertDecision(UrlPolicy.Decision.BLOCK, "/classroom/canvas/");
        assertDecision(UrlPolicy.Decision.BLOCK, "1http://example.com/");
    }

    @Test(expected = IllegalArgumentException.class)
    public void startUrlMustBeHttps() {
        new UrlPolicy("http://fluxthos.github.io/classroom/canvas/");
    }

    @Test(expected = IllegalArgumentException.class)
    public void startUrlMustBeADirectory() {
        new UrlPolicy("https://fluxthos.github.io/classroom/canvas");
    }
}
