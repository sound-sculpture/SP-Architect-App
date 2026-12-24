package com.sparchitect.app;

import android.content.Context;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiInputPort;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.HashMap;
import java.util.Map;

/**
 * Android USB MIDI bridge, exposed to the web app as a small Web MIDI
 * implementation. The SP-555 (and any class-compliant MIDI device) appears as
 * input/output ports; the app's existing midiEngine can then send notes and
 * receive pad hits without a desktop-only helper.
 */
@CapacitorPlugin(name = "SpaMidi")
public class SpaMidiPlugin extends Plugin {
    private static final String TAG = "SPAMidi";
    private MidiManager midiManager;
    private final Map<String, MidiDevice> devices = new HashMap<>();
    private final Map<String, MidiInputPort> outputs = new HashMap<>();
    private final Map<String, MidiOutputPort> inputs = new HashMap<>();

    @Override
    public void load() {
        midiManager = (MidiManager) getContext().getSystemService(Context.MIDI_SERVICE);
    }

    @Override
    protected void handleOnDestroy() {
        closeAll();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void list(PluginCall call) {
        JSArray ports = new JSArray();
        if (midiManager != null) {
            MidiDeviceInfo[] infos = midiManager.getDevices();
            Log.i(TAG, "list: MidiManager devices=" + infos.length);
            for (MidiDeviceInfo info : infos) {
                String name = deviceName(info);
                int id = info.getId();
                Log.i(TAG, "list: MIDI id=" + id + " name=" + name
                        + " manufacturer=" + manufacturer(info)
                        + " inputs=" + info.getInputPortCount()
                        + " outputs=" + info.getOutputPortCount());
                for (int i = 0; i < info.getOutputPortCount(); i++) {
                    JSObject port = new JSObject();
                    port.put("id", "d" + id + ":o" + i + ":input");
                    port.put("name", name + (info.getOutputPortCount() > 1 ? " #" + (i + 1) : ""));
                    port.put("manufacturer", manufacturer(info));
                    port.put("direction", "input");
                    port.put("deviceId", id);
                    ports.put(port);
                }
                for (int i = 0; i < info.getInputPortCount(); i++) {
                    JSObject port = new JSObject();
                    port.put("id", "d" + id + ":i" + i + ":output");
                    port.put("name", name + (info.getInputPortCount() > 1 ? " #" + (i + 1) : ""));
                    port.put("manufacturer", manufacturer(info));
                    port.put("direction", "output");
                    port.put("deviceId", id);
                    ports.put(port);
                }
            }
        }
        try {
            UsbManager usb = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
            if (usb != null) {
                Log.i(TAG, "list: USB devices=" + usb.getDeviceList().size());
                for (UsbDevice device : usb.getDeviceList().values()) {
                    Log.i(TAG, "list: USB " + device.getDeviceName()
                            + " vid=0x" + Integer.toHexString(device.getVendorId())
                            + " pid=0x" + Integer.toHexString(device.getProductId())
                            + " manufacturer=" + device.getManufacturerName()
                            + " product=" + device.getProductName()
                            + " interfaces=" + device.getInterfaceCount());
                }
            }
        } catch (Exception err) {
            Log.e(TAG, "list: USB enumeration failed", err);
        }
        JSObject result = new JSObject();
        result.put("ports", ports);
        call.resolve(result);
    }

    @PluginMethod
    public void open(PluginCall call) {
        String portId = call.getString("portId");
        if (portId == null || midiManager == null) {
            call.reject("MIDI is unavailable");
            return;
        }
        String[] parts = portId.split(":");
        if (parts.length != 3 || !parts[0].startsWith("d")) {
            call.reject("Invalid MIDI port");
            return;
        }
        int deviceId;
        int portIndex;
        try {
            deviceId = Integer.parseInt(parts[0].substring(1));
            portIndex = Integer.parseInt(parts[1].substring(1));
        } catch (Exception err) {
            call.reject("Invalid MIDI port");
            return;
        }
        String direction = parts[2];
        MidiDeviceInfo target = null;
        for (MidiDeviceInfo info : midiManager.getDevices()) {
            if (info.getId() == deviceId) { target = info; break; }
        }
        if (target == null) {
            call.reject("MIDI device disconnected");
            return;
        }
        final MidiDeviceInfo info = target;
        midiManager.openDevice(info, device -> {
            if (device == null) {
                call.reject("Could not open MIDI device");
                return;
            }
            try {
                devices.put(portId, device);
                if ("input".equals(direction)) {
                    MidiOutputPort input = device.openOutputPort(portIndex);
                    if (input == null) {
                        call.reject("Could not open MIDI input");
                        return;
                    }
                    inputs.put(portId, input);
                    input.connect(new MidiReceiver() {
                        @Override
                        public void onSend(byte[] data, int offset, int count, long timestamp) {
                            JSObject event = new JSObject();
                            event.put("portId", portId);
                            event.put("data", Base64.encodeToString(data, offset, count, Base64.NO_WRAP));
                            if (getActivity() != null) {
                                getActivity().runOnUiThread(() -> notifyListeners("midi", event));
                            }
                        }
                    });
                } else {
                    MidiInputPort output = device.openInputPort(portIndex);
                    if (output == null) {
                        call.reject("Could not open MIDI output");
                        return;
                    }
                    outputs.put(portId, output);
                }
                JSObject result = new JSObject();
                result.put("ok", true);
                result.put("portId", portId);
                call.resolve(result);
            } catch (Exception err) {
                call.reject("MIDI open failed: " + err.getMessage());
            }
        }, new Handler(Looper.getMainLooper()));
    }

    @PluginMethod
    public void send(PluginCall call) {
        String portId = call.getString("portId");
        String base64 = call.getString("data", "");
        MidiInputPort output = outputs.get(portId);
        if (output == null) {
            call.reject("MIDI output is not open");
            return;
        }
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            output.send(bytes, 0, bytes.length);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception err) {
            call.reject("MIDI send failed: " + err.getMessage());
        }
    }

    @PluginMethod
    public void close(PluginCall call) {
        String portId = call.getString("portId");
        if (portId != null) closePort(portId);
        call.resolve(new JSObject().put("ok", true));
    }

    private void closePort(String portId) {
        MidiOutputPort input = inputs.remove(portId);
        if (input != null) {
            try { input.close(); } catch (Exception ignored) {}
        }
        MidiInputPort output = outputs.remove(portId);
        if (output != null) {
            try { output.close(); } catch (Exception ignored) {}
        }
        MidiDevice device = devices.remove(portId);
        if (device != null) {
            try { device.close(); } catch (Exception ignored) {}
        }
    }

    private void closeAll() {
        for (String id : new java.util.ArrayList<>(inputs.keySet())) closePort(id);
        for (String id : new java.util.ArrayList<>(outputs.keySet())) closePort(id);
        for (String id : new java.util.ArrayList<>(devices.keySet())) closePort(id);
    }

    private String deviceName(MidiDeviceInfo info) {
        Bundle props = info.getProperties();
        String name = props.getString(MidiDeviceInfo.PROPERTY_NAME);
        if (name == null || name.isEmpty()) name = props.getString(MidiDeviceInfo.PROPERTY_MANUFACTURER);
        if (name == null || name.isEmpty()) name = "MIDI " + info.getId();
        return name;
    }

    private String manufacturer(MidiDeviceInfo info) {
        String value = info.getProperties().getString(MidiDeviceInfo.PROPERTY_MANUFACTURER);
        return value != null ? value : "";
    }
}
