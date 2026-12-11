package app.fluxthos.canvas.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** AC8/AC10: the page's accept filters become Android MIME types for the file picker. Vectors: the contract file. */
public class AcceptTypesTest {
    private static List<String> list(JSONArray a) throws Exception {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < a.length(); i++) out.add(a.getString(i));
        return out;
    }

    @Test
    public void everyContractVectorMapsToItsMimeTypes() throws Exception {
        JSONArray vectors = ContractFile.load().getJSONObject("fileChooser").getJSONArray("mimeVectors");
        for (int i = 0; i < vectors.length(); i++) {
            JSONObject v = vectors.getJSONObject(i);
            assertEquals(v.toString(), list(v.getJSONArray("mime")), AcceptTypes.toMimeTypes(list(v.getJSONArray("accept"))));
        }
    }

    @Test
    public void everyAcceptStringOfThePageYieldsAConcreteFilter() throws Exception {
        JSONArray accepts = ContractFile.load().getJSONObject("fileChooser").getJSONArray("accepts");
        for (int i = 0; i < accepts.length(); i++) {
            List<String> mime = AcceptTypes.toMimeTypes(Arrays.asList(accepts.getString(i).split(",")));
            assertFalse(accepts.getString(i), mime.isEmpty());
            assertFalse(accepts.getString(i) + " must not fall back to */*", mime.contains("*/*"));
        }
    }
}
