package com.sparchitect.app;

import android.content.pm.ActivityInfo;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(Mk2UsbPlugin.class);
        registerPlugin(SpaFilesPlugin.class);
        registerPlugin(SpaMidiPlugin.class);
        registerPlugin(SpaPowerPlugin.class);
        super.onCreate(savedInstanceState);
        // Phones stay in portrait: the compact header and pad grid are designed
        // for it. Tablets (smallest width >= 600 dp) keep free rotation.
        if (getResources().getConfiguration().smallestScreenWidthDp < 600) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        }
    }
}
