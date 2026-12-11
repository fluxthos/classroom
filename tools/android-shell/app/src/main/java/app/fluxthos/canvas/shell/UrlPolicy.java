package app.fluxthos.canvas.shell;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * The one navigation rule of the shell (AC11): an https URL on the start URL's host, default port, no credentials, under the start
 * URL's path stays in the app; any other http(s) URL goes to the default browser; every other scheme (intent:, file:, javascript:,
 * data:, content:, about:) is dropped, so nothing is launched.
 *
 * The URL is read the way Chromium reads it, because that is what decides where a load really goes: tabs and newlines vanish,
 * backslashes are slashes, scheme and host are case-insensitive, an explicit default port is no port, and dot segments (also
 * percent-encoded) are resolved before the path is compared. java.net.URI and android.net.Uri do none of that, so a lookalike such as
 * ".../canvas/../probe/" would otherwise count as "under canvas".
 */
public final class UrlPolicy {
    public enum Decision { STAY, EXTERNAL, BLOCK }

    private final String scheme;
    private final String host;
    private final String port;
    private final String path;

    public UrlPolicy(String startUrl) {
        Parsed p = parse(startUrl);
        if (p == null || !p.scheme.equals("https") || !p.path.endsWith("/")) {
            throw new IllegalArgumentException("start URL must be an https directory URL: " + startUrl);
        }
        this.scheme = p.scheme;
        this.host = p.host;
        this.port = p.port;
        this.path = p.path;
    }

    public Decision decide(String url) {
        Parsed p = parse(url);
        if (p == null) return Decision.BLOCK;
        boolean stays = p.scheme.equals(scheme) && !p.hasUserInfo && p.host.equals(host) && p.port.equals(port) && p.path.startsWith(path);
        return stays ? Decision.STAY : Decision.EXTERNAL;
    }

    /** The serialized origin ("https://host", with ":port" when not the default) of an https URL; the bridge is scoped to it. */
    public static String originOf(String url) {
        Parsed p = parse(url);
        if (p == null) throw new IllegalArgumentException("not an http(s) URL: " + url);
        return p.scheme + "://" + p.host + (p.port.isEmpty() ? "" : ":" + p.port);
    }

    private static final class Parsed {
        final String scheme;
        final boolean hasUserInfo;
        final String host;
        final String port; // "" for the scheme's default
        final String path; // dot segments resolved, starts with "/"

        Parsed(String scheme, boolean hasUserInfo, String host, String port, String path) {
            this.scheme = scheme;
            this.hasUserInfo = hasUserInfo;
            this.host = host;
            this.port = port;
            this.path = path;
        }
    }

    /** null for anything that is not a well-formed http(s) URL with a host. */
    private static Parsed parse(String raw) {
        if (raw == null) return null;
        String s = raw.trim(); // String.trim drops everything <= U+0020, as URL parsing does
        s = s.replace("\t", "").replace("\r", "").replace("\n", "");
        int colon = s.indexOf(':');
        if (colon <= 0 || !validScheme(s, colon)) return null;
        String scheme = s.substring(0, colon).toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) return null;

        String rest = s.substring(colon + 1);
        int end = indexOfAny(rest, "?#");
        String hier = (end < 0 ? rest : rest.substring(0, end)).replace('\\', '/');
        int i = 0;
        while (i < hier.length() && hier.charAt(i) == '/') i++; // "https:/host", "https:///host" and "https://host" read the same
        int slash = hier.indexOf('/', i);
        String authority = slash < 0 ? hier.substring(i) : hier.substring(i, slash);
        String rawPath = slash < 0 ? "/" : hier.substring(slash);

        int at = authority.lastIndexOf('@');
        boolean hasUserInfo = at >= 0;
        String hostPort = authority.substring(at + 1);
        String host = hostPort;
        String port = "";
        int portColon = hostPort.startsWith("[") ? hostPort.indexOf("]:") + 1 : hostPort.lastIndexOf(':');
        if (portColon > 0) {
            host = hostPort.substring(0, portColon);
            port = hostPort.substring(portColon + 1);
        }
        if (host.isEmpty()) return null;
        port = normalisePort(scheme, port);
        if (port == null) return null;
        return new Parsed(scheme, hasUserInfo, host.toLowerCase(Locale.ROOT), port, resolveDotSegments(rawPath));
    }

    private static boolean validScheme(String s, int colon) {
        if (!isAlpha(s.charAt(0))) return false;
        for (int i = 1; i < colon; i++) {
            char c = s.charAt(i);
            if (!(isAlpha(c) || (c >= '0' && c <= '9') || c == '+' || c == '-' || c == '.')) return false;
        }
        return true;
    }

    private static boolean isAlpha(char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
    }

    private static int indexOfAny(String s, String chars) {
        for (int i = 0; i < s.length(); i++) if (chars.indexOf(s.charAt(i)) >= 0) return i;
        return -1;
    }

    /** "" for an empty or default port, the number as a string otherwise, null when it is not a port. */
    private static String normalisePort(String scheme, String port) {
        if (port.isEmpty()) return "";
        if (port.length() > 5) return null;
        int n = 0;
        for (int i = 0; i < port.length(); i++) {
            char c = port.charAt(i);
            if (c < '0' || c > '9') return null;
            n = n * 10 + (c - '0');
        }
        if (n > 65535) return null;
        return n == (scheme.equals("https") ? 443 : 80) ? "" : String.valueOf(n);
    }

    private static String resolveDotSegments(String path) {
        String[] parts = path.split("/", -1); // path starts with "/", so parts[0] is ""
        List<String> out = new ArrayList<>();
        for (int i = 1; i < parts.length; i++) {
            boolean last = i == parts.length - 1;
            String t = parts[i].toLowerCase(Locale.ROOT).replace("%2e", ".");
            if (t.equals("..")) {
                if (!out.isEmpty()) out.remove(out.size() - 1);
                if (last) out.add("");
            } else if (t.equals(".")) {
                if (last) out.add("");
            } else {
                out.add(parts[i]);
            }
        }
        StringBuilder sb = new StringBuilder();
        for (String seg : out) sb.append('/').append(seg);
        return sb.length() == 0 ? "/" : sb.toString();
    }
}
