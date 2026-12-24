package com.sparchitect.app;

import android.app.Activity;
import android.content.Context;
import android.os.PowerManager;
import android.view.WindowManager;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Keeps the screen (and CPU) awake during long card/SP-555 exports.
 *
 * The exporter is a WebView worker. Without FLAG_KEEP_SCREEN_ON Android turns
 * the screen off after the usual timeout, throttles the WebView and a 12 min
 * RDAC conversion can take 20+ min. A partial wake lock is kept as a fallback
 * if the user locks the screen manually.
 */
@CapacitorPlugin(name = "SpaPower")
public class SpaPowerPlugin extends Plugin {
    private PowerManager.WakeLock wakeLock;

    private void apply(boolean on) {
        Activity activity = getActivity();
        if (activity == null) return;
        activity.runOnUiThread(() -> {
            try {
                if (on) {
                    activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    if (wakeLock == null) {
                        PowerManager pm =
                                (PowerManager) activity.getSystemService(Context.POWER_SERVICE);
                        wakeLock = pm.newWakeLock(
                                PowerManager.PARTIAL_WAKE_LOCK,
                                "SPArchitect:export"
                        );
                        wakeLock.setReferenceCounted(false);
                    }
                    if (!wakeLock.isHeld()) {
                        // Long exports can exceed an hour; the flag itself never expires.
                        wakeLock.acquire(2 * 60 * 60 * 1000L);
                    }
                } else {
                    activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
                }
            } catch (Exception ignored) {
                // Power management is best effort: never fail an export for it.
            }
        });
    }

    @PluginMethod
    public void block(PluginCall call) {
        apply(true);
        call.resolve();
    }

    @PluginMethod
    public void unblock(PluginCall call) {
        apply(false);
        call.resolve();
    }
}
