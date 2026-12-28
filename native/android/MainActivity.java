package com.couplechannel.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        registerPlugin(BackgroundLocationPlugin.class);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (BackgroundLocationPlugin.instance != null) {
            BackgroundLocationPlugin.instance.handlePermissionResult(requestCode, permissions, grantResults);
        }
    }
}
