package io.github.davidcowburn111.roamlog;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PhotoLibraryPlugin.class);
        registerPlugin(AppInfoPlugin.class);
        super.onCreate(savedInstanceState);
    }

    /** roamlog://… links (e.g. coming back after connecting cloud storage) are passed to the web app. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        Uri data = intent == null ? null : intent.getData();
        if (data == null || !"roamlog".equals(data.getScheme()) || getBridge() == null) return;
        getBridge().triggerWindowJSEvent("roamlogLink", "{\"url\":" + JSONObject.quote(data.toString()) + "}");
    }
}
