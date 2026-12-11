package app.fluxthos.canvas.shell;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import org.json.JSONObject;

/**
 * Loads canvas/shell-bridge.contract.json, the same file the Node adapter tests read (AC5).
 * Path: system property "pizarra.contract" (set by app/build.gradle: unitTests / test { systemProperty ... }),
 * default is relative to the app module directory.
 */
final class ContractFile {
    private static JSONObject cached;

    private ContractFile() {}

    static synchronized JSONObject load() throws Exception {
        if (cached == null) {
            Path p = Paths.get(System.getProperty("pizarra.contract", "../../../canvas/shell-bridge.contract.json"));
            cached = new JSONObject(new String(Files.readAllBytes(p), StandardCharsets.UTF_8));
        }
        return cached;
    }
}
