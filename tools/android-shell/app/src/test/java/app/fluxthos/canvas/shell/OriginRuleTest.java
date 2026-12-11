package app.fluxthos.canvas.shell;

import static org.junit.Assert.assertEquals;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** AC13: the bridge answers only the top frame of https://fluxthos.github.io. Vectors: the contract file. */
public class OriginRuleTest {
    @Test
    public void everyContractVectorIsAllowedOrDenied() throws Exception {
        JSONObject policy = ContractFile.load().getJSONObject("policy");
        OriginRule rule = new OriginRule(policy.getString("allowedOrigin"));
        JSONArray vectors = policy.getJSONArray("originVectors");
        for (int i = 0; i < vectors.length(); i++) {
            JSONObject v = vectors.getJSONObject(i);
            assertEquals(v.toString(), v.getBoolean("allowed"), rule.allows(v.getString("origin"), v.getBoolean("isMainFrame")));
        }
    }

    @Test
    public void nullOriginIsDenied() {
        assertEquals(false, new OriginRule("https://fluxthos.github.io").allows(null, true));
    }
}
