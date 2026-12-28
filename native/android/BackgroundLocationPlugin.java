package com.couplechannel.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Capacitor plugin bridging the JS auto-location switch to the native
 * foreground location service on Android.
 */
@CapacitorPlugin(name = "BackgroundLocation")
public class BackgroundLocationPlugin extends Plugin {
    private static final int REQ_LOCATION = 9021;
    public static BackgroundLocationPlugin instance;
    private PluginCall pendingCall;

    @Override
    public void load() {
        super.load();
        instance = this;
    }

    private static String[] neededPermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return new String[]{
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION,
                Manifest.permission.POST_NOTIFICATIONS
            };
        }
        return new String[]{
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION
        };
    }

    private boolean hasPermissions(Context ctx) {
        for (String p : neededPermissions()) {
            if (ContextCompat.checkSelfPermission(ctx, p) != PackageManager.PERMISSION_GRANTED) return false;
        }
        return true;
    }

    @PluginMethod
    public void start(PluginCall call) {
        String code = call.getString("code", "");
        String token = call.getString("token", "");
        String serverUrl = call.getString("serverUrl", "");
        int intervalSec = call.getInt("intervalSec", 60);
        LocationForegroundService.saveConfig(getContext(), code, token, serverUrl, intervalSec);

        if (hasPermissions(getContext())) {
            launchService(call);
        } else {
            pendingCall = call;
            call.setKeepAlive(true);
            ActivityCompat.requestPermissions(bridge.getActivity(), neededPermissions(), REQ_LOCATION);
        }
    }

    private void launchService(PluginCall call) {
        Intent i = new Intent(getContext(), LocationForegroundService.class);
        ContextCompat.startForegroundService(getContext(), i);
        if (call != null) call.resolve(new JSObject().put("started", true));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        LocationForegroundService.clearConfig(getContext());
        getContext().stopService(new Intent(getContext(), LocationForegroundService.class));
        call.resolve(new JSObject().put("started", false));
    }

    /** Forwarded from MainActivity.onRequestPermissionsResult */
    public void handlePermissionResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode != REQ_LOCATION || pendingCall == null) return;
        PluginCall call = pendingCall;
        pendingCall = null;
        boolean ok = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (ok) {
            launchService(call);
        } else {
            call.reject("需要定位权限才能自动共享位置");
        }
    }
}
