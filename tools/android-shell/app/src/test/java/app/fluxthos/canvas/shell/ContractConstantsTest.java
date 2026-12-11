package app.fluxthos.canvas.shell;

import static org.junit.Assert.assertEquals;

import org.json.JSONObject;
import org.junit.Test;

/** AC5: the few values the shell hard-codes (the contract file is not packaged into the APK) are the ones the contract file states. */
public class ContractConstantsTest {
    @Test
    public void bridgeObjectNameAndVersionMatchTheContract() throws Exception {
        JSONObject contract = ContractFile.load();
        assertEquals(contract.getString("bridgeObject"), BridgeDispatcher.OBJECT_NAME);
        assertEquals(contract.getInt("contractVersion"), BridgeDispatcher.CONTRACT_VERSION);
    }

    @Test
    public void theBridgeIsScopedToTheOriginOfTheStartUrl() throws Exception {
        JSONObject policy = ContractFile.load().getJSONObject("policy");
        assertEquals(policy.getString("allowedOrigin"), UrlPolicy.originOf(policy.getString("startUrl")));
    }

    @Test
    public void everyErrorTheDispatcherSendsIsInTheContract() throws Exception {
        String errors = ContractFile.load().getJSONArray("errors").toString();
        for (String code : new String[] {"unknown-capability", "bad-args", "failed"}) {
            assertEquals(code, true, errors.contains("\"" + code + "\""));
        }
    }
}
