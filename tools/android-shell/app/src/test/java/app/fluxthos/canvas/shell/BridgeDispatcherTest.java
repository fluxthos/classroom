package app.fluxthos.canvas.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;

/**
 * AC5 (dispatch follows the contract file) and AC13 (origin rule at the dispatcher). The dispatcher is pure Java:
 * Android side effects sit behind Platform, which these tests fake.
 */
public class BridgeDispatcherTest {
    private static final String ORIGIN = "https://fluxthos.github.io";

    /** Records every call; answers from the contract example under test. */
    static final class FakePlatform implements Platform {
        final List<String> calls = new ArrayList<>();
        SaveResult save = new SaveResult(false, null, null);
        boolean external = false;
        Opened opened = new Opened(Opened.Kind.NONE, null);
        String webView = null;
        RuntimeException boom = null;

        @Override public SaveResult saveFile(String name, String mime, String text) { calls.add("saveFile:" + name); maybeThrow(); return save; }
        @Override public boolean openExternal(String url) { calls.add("openExternal:" + url); maybeThrow(); return external; }
        @Override public Opened openAnnotationSettings() { calls.add("openAnnotationSettings"); maybeThrow(); return opened; }
        @Override public String webViewVersion() { calls.add("webViewVersion"); maybeThrow(); return webView; }
        private void maybeThrow() { if (boom != null) throw boom; }
    }

    private JSONObject contract;
    private FakePlatform platform;
    private BridgeDispatcher dispatcher;

    @Before
    public void setUp() throws Exception {
        contract = ContractFile.load();
        platform = new FakePlatform();
        dispatcher = new BridgeDispatcher(platform, new OriginRule(ORIGIN), "1.0.0", 2, contract.getInt("contractVersion"));
    }

    private String request(String id, String cap, JSONObject args) throws Exception {
        return new JSONObject().put("v", contract.getInt("contractVersion")).put("id", id).put("cap", cap).put("args", args).toString();
    }

    private JSONObject ask(String cap, JSONObject args) throws Exception {
        String reply = dispatcher.handle(ORIGIN, true, request("r1", cap, args));
        assertNotNull("no reply for " + cap, reply);
        return new JSONObject(reply);
    }

    /** Prepare the fake so that the contract example's result is the natural answer. */
    private void arm(String cap, JSONObject result) throws Exception {
        switch (cap) {
            case "info": platform.webView = result.has("webViewVersion") ? result.getString("webViewVersion") : null; break;
            case "saveFile":
                platform.save = result.getBoolean("ok") ? new Platform.SaveResult(true, result.getString("folder"), result.getString("name")) : new Platform.SaveResult(false, null, null);
                break;
            case "openExternal": platform.external = result.getBoolean("ok"); break;
            case "openAnnotationSettings": {
                List<String> cands = null;
                if (result.has("candidates")) { cands = new ArrayList<>(); JSONArray a = result.getJSONArray("candidates"); for (int i = 0; i < a.length(); i++) cands.add(a.getString(i)); }
                platform.opened = new Platform.Opened(Platform.Opened.Kind.valueOf(result.getString("opened").toUpperCase()), cands);
                break;
            }
            default: throw new AssertionError(cap);
        }
    }

    @Test
    public void everyContractExampleGetsItsResultAndEchoesVersionAndId() throws Exception {
        JSONObject caps = contract.getJSONObject("capabilities");
        for (java.util.Iterator<String> it = caps.keys(); it.hasNext(); ) {
            String cap = it.next();
            JSONArray examples = caps.getJSONObject(cap).getJSONArray("examples");
            for (int i = 0; i < examples.length(); i++) {
                JSONObject ex = examples.getJSONObject(i);
                platform.calls.clear();
                arm(cap, ex.getJSONObject("result"));
                JSONObject reply = ask(cap, ex.getJSONObject("args"));
                assertTrue(cap + "#" + i, reply.getBoolean("ok"));
                assertEquals("r1", reply.getString("id"));
                assertEquals(contract.getInt("contractVersion"), reply.getInt("v"));
                assertEquals(cap + "#" + i, ex.getJSONObject("result").toString(), new JSONObject(reply.getJSONObject("result").toString()).toString());
            }
        }
    }

    @Test
    public void everyInvalidArgsEntryIsRejectedAsBadArgsWithoutTouchingThePlatform() throws Exception {
        JSONObject caps = contract.getJSONObject("capabilities");
        for (java.util.Iterator<String> it = caps.keys(); it.hasNext(); ) {
            String cap = it.next();
            JSONArray bad = caps.getJSONObject(cap).getJSONArray("invalidArgs");
            for (int i = 0; i < bad.length(); i++) {
                platform.calls.clear();
                JSONObject reply = ask(cap, bad.getJSONObject(i));
                assertEquals(cap + " " + bad.getJSONObject(i), false, reply.getBoolean("ok"));
                assertEquals("bad-args", reply.getString("error"));
                assertTrue(cap + " " + bad.getJSONObject(i) + " reached the platform: " + platform.calls, platform.calls.isEmpty());
            }
        }
    }

    @Test
    public void infoUsesTheConstructorVersionsNotThePage() throws Exception {
        JSONObject r = ask("info", new JSONObject()).getJSONObject("result");
        assertEquals("1.0.0", r.getString("shellVersionName"));
        assertEquals(2, r.getInt("shellVersionCode"));
        assertEquals(contract.getInt("contractVersion"), r.getInt("contractVersion"));
    }

    @Test
    public void unknownCapabilityIsRefused() throws Exception {
        JSONObject reply = ask("rm-rf", new JSONObject());
        assertEquals(false, reply.getBoolean("ok"));
        assertEquals("unknown-capability", reply.getString("error"));
        assertTrue(platform.calls.isEmpty());
    }

    @Test
    public void aThrowingPlatformBecomesAFailedReplyNeverAnException() throws Exception {
        platform.boom = new IllegalStateException("no activity");
        JSONObject reply = ask("openExternal", new JSONObject().put("url", "https://example.com/"));
        assertEquals(false, reply.getBoolean("ok"));
        assertEquals("failed", reply.getString("error"));
    }

    @Test
    public void wrongContractVersionIsBadArgs() throws Exception {
        String msg = new JSONObject().put("v", 999).put("id", "r9").put("cap", "info").put("args", new JSONObject()).toString();
        JSONObject reply = new JSONObject(dispatcher.handle(ORIGIN, true, msg));
        assertEquals(false, reply.getBoolean("ok"));
        assertEquals("bad-args", reply.getString("error"));
        assertEquals("r9", reply.getString("id"));
    }

    @Test
    public void garbageGetsNoReply() throws Exception {
        for (String junk : new String[] {"", "not json", "[]", "{\"v\":1}", "{\"v\":1,\"cap\":\"info\"}"}) {
            assertNull(junk, dispatcher.handle(ORIGIN, true, junk));
        }
        assertNull(dispatcher.handle(ORIGIN, true, null));
        assertTrue(platform.calls.isEmpty());
    }

    @Test
    public void originRuleGuardsEveryCapability() throws Exception {
        JSONArray vectors = contract.getJSONObject("policy").getJSONArray("originVectors");
        for (int i = 0; i < vectors.length(); i++) {
            JSONObject v = vectors.getJSONObject(i);
            platform.calls.clear();
            platform.external = true;
            String reply = dispatcher.handle(v.getString("origin"), v.getBoolean("isMainFrame"), request("o" + i, "openExternal", new JSONObject().put("url", "https://example.com/")));
            if (v.getBoolean("allowed")) {
                assertNotNull(v.toString(), reply);
                assertEquals(1, platform.calls.size());
            } else {
                assertNull(v.toString(), reply);
                assertTrue("denied origin reached the platform: " + v, platform.calls.isEmpty());
            }
        }
    }
}
