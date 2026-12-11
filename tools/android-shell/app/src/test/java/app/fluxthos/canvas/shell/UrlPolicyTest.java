package app.fluxthos.canvas.shell;

import static org.junit.Assert.assertEquals;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** AC11: URLs under the start URL stay, other http(s) go to the browser, other schemes are dropped. Vectors: the contract file. */
public class UrlPolicyTest {
    @Test
    public void everyContractVectorGetsItsDecision() throws Exception {
        JSONObject policy = ContractFile.load().getJSONObject("policy");
        UrlPolicy p = new UrlPolicy(policy.getString("startUrl"));
        JSONArray vectors = policy.getJSONArray("navigationVectors");
        for (int i = 0; i < vectors.length(); i++) {
            JSONObject v = vectors.getJSONObject(i);
            UrlPolicy.Decision want = UrlPolicy.Decision.valueOf(v.getString("decision").toUpperCase());
            assertEquals(v.getString("url"), want, p.decide(v.getString("url")));
        }
    }

    @Test
    public void nullIsBlocked() throws Exception {
        assertEquals(UrlPolicy.Decision.BLOCK, new UrlPolicy(ContractFile.load().getJSONObject("policy").getString("startUrl")).decide(null));
    }
}
