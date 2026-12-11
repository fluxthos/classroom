package app.fluxthos.canvas.shell;

import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Answers the page's requests (canvas/shell-bridge.contract.json; its tests drive every rule below from that file).
 *
 * Request  {"v":1,"id":"...","cap":"...","args":{...}}
 * Reply    {"v":1,"id":"...","ok":true,"result":{...}}  or  {"v":1,"id":"...","ok":false,"error":"unknown-capability|bad-args|denied|failed"}
 *
 * Order of checks: the origin rule first (a denied sender gets silence and the platform is never touched), then the envelope (no id
 * or no cap: silence), the contract version, the capability, the arguments (strictly: unknown or missing fields are refused), and
 * only then the platform. The reply echoes the request's v and id. Versions in `info` come from the constructor, never from the page.
 */
public final class BridgeDispatcher {
    /** The name of the bridge object in the page and the contract version spoken here; canvas/shell-bridge.contract.json holds the same two values (a JVM test compares them). */
    public static final String OBJECT_NAME = "PizarraShell";
    public static final int CONTRACT_VERSION = 1;

    private static final Pattern FILE_NAME = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._ -]{0,100}$");
    private static final String JSON_MIME = "application/json";

    private final Platform platform;
    private final OriginRule originRule;
    private final String versionName;
    private final int versionCode;
    private final int contractVersion;

    public BridgeDispatcher(Platform platform, OriginRule originRule, String versionName, int versionCode, int contractVersion) {
        this.platform = platform;
        this.originRule = originRule;
        this.versionName = versionName;
        this.versionCode = versionCode;
        this.contractVersion = contractVersion;
    }

    /** The reply to send, or null to stay silent. */
    public String handle(String sourceOrigin, boolean isMainFrame, String message) {
        if (!originRule.allows(sourceOrigin, isMainFrame) || message == null) return null;
        JSONObject request;
        try {
            request = new JSONObject(message);
        } catch (JSONException e) {
            return null;
        }
        Object id = request.opt("id");
        Object cap = request.opt("cap");
        if (!(id instanceof String) || ((String) id).isEmpty() || !(cap instanceof String)) return null;

        Object v = request.opt("v");
        int echoedVersion = v instanceof Integer ? (Integer) v : contractVersion;
        if (!(v instanceof Integer) || (Integer) v != contractVersion) return error(echoedVersion, (String) id, "bad-args");

        Object args = request.opt("args");
        try {
            JSONObject result = dispatch((String) cap, args instanceof JSONObject ? (JSONObject) args : null);
            if (result == null) return error(echoedVersion, (String) id, isKnown((String) cap) ? "bad-args" : "unknown-capability");
            return reply(echoedVersion, (String) id, true, "result", result);
        } catch (JSONException e) {
            return error(echoedVersion, (String) id, "failed");
        } catch (RuntimeException e) { // a platform that throws is a failed call, never a crash
            return error(echoedVersion, (String) id, "failed");
        }
    }

    private static boolean isKnown(String cap) {
        return cap.equals("info") || cap.equals("saveFile") || cap.equals("openExternal") || cap.equals("openAnnotationSettings");
    }

    /** The result object, or null for an unknown capability or arguments that break the contract. */
    private JSONObject dispatch(String cap, JSONObject args) throws JSONException {
        if (!isKnown(cap) || args == null) return null;
        switch (cap) {
            case "info": {
                if (args.length() != 0) return null;
                JSONObject result = new JSONObject()
                    .put("shellVersionName", versionName)
                    .put("shellVersionCode", versionCode)
                    .put("contractVersion", contractVersion);
                String webView = platform.webViewVersion();
                if (webView != null) result.put("webViewVersion", webView);
                return result;
            }
            case "saveFile": {
                if (!hasExactly(args, "name", "mime", "text")) return null;
                Object name = args.opt("name");
                Object mime = args.opt("mime");
                Object text = args.opt("text");
                if (!(name instanceof String) || !FILE_NAME.matcher((String) name).matches()) return null;
                if (!JSON_MIME.equals(mime) || !(text instanceof String)) return null;
                Platform.SaveResult saved = platform.saveFile((String) name, JSON_MIME, (String) text);
                JSONObject result = new JSONObject();
                if (saved != null && saved.ok && saved.folder != null && saved.name != null) {
                    return result.put("ok", true).put("folder", saved.folder).put("name", saved.name);
                }
                return result.put("ok", false);
            }
            case "openExternal": {
                if (!hasExactly(args, "url")) return null;
                Object url = args.opt("url");
                if (!(url instanceof String) || !(((String) url).startsWith("https://") || ((String) url).startsWith("http://"))) return null;
                return new JSONObject().put("ok", platform.openExternal((String) url));
            }
            default: { // openAnnotationSettings
                if (args.length() != 0) return null;
                Platform.Opened opened = platform.openAnnotationSettings();
                Platform.Opened.Kind kind = opened == null ? Platform.Opened.Kind.NONE : opened.kind;
                JSONObject result = new JSONObject().put("opened", kind.name().toLowerCase(Locale.ROOT));
                List<String> candidates = opened == null ? null : opened.candidates;
                if (candidates != null) {
                    JSONArray list = new JSONArray();
                    for (String c : candidates) list.put(c);
                    result.put("candidates", list);
                }
                return result;
            }
        }
    }

    private static boolean hasExactly(JSONObject o, String... keys) {
        if (o.length() != keys.length) return false;
        for (String k : keys) if (!o.has(k)) return false;
        return true;
    }

    private static String error(int v, String id, String code) {
        return reply(v, id, false, "error", code);
    }

    private static String reply(int v, String id, boolean ok, String key, Object value) {
        try {
            return new JSONObject().put("v", v).put("id", id).put("ok", ok).put(key, value).toString();
        } catch (JSONException e) {
            return null; // only for non-finite numbers, which this code never puts
        }
    }
}
