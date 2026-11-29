package io.github.davidcowburn111.roamlog;

import android.content.pm.PackageInfo;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Tells the web app which Android build it runs in, so live updates only apply to a compatible app. */
@CapacitorPlugin(name = "RoamlogApp")
public class AppInfoPlugin extends Plugin {
    @PluginMethod
    public void info(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            PackageInfo p = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            ret.put("versionName", p.versionName);
            ret.put("versionCode", Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode);
        } catch (Exception e) {
            ret.put("versionName", "");
            ret.put("versionCode", 0);
        }
        int id = getContext().getResources().getIdentifier("roamlog_native_hash", "string", getContext().getPackageName());
        ret.put("nativeHash", id != 0 ? getContext().getString(id) : "dev");
        call.resolve(ret);
    }
}
