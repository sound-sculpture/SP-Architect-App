package com.sparchitect.app;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.util.Base64;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayDeque;
import java.util.HashMap;

/**
 * Native CDC-ACM transport for the SP-404 MK2 on Android.
 *
 * WebUSB cannot claim the control interface while Android's CDC driver owns
 * it, and SET_LINE_CODING only works on that interface. UsbManager can detach
 * the kernel driver (claimInterface(..., true)), set 921600 8N1 and DTR/RTS,
 * then expose the raw bulk bytes to the web layer.
 */
@CapacitorPlugin(name = "Mk2Usb")
public class Mk2UsbPlugin extends Plugin {
    private static final int VENDOR_ID = 0x0582;
    private static final int PRODUCT_ID = 0x02E7;
    private static final String ACTION_USB_PERMISSION =
            "com.sparchitect.app.USB_PERMISSION";

    private UsbManager usbManager;
    private UsbDeviceConnection connection;
    private UsbInterface controlInterface;
    private UsbInterface dataInterface;
    private UsbEndpoint endpointIn;
    private UsbEndpoint endpointOut;
    private Thread readThread;
    private volatile boolean running;
    private PluginCall pendingPermissionCall;
    private UsbDevice pendingDevice;
    private boolean receiverRegistered;
    private volatile long rxBytes;
    private volatile long rawReads;
    private volatile long readEvents;
    private volatile long readTimeouts;
    private volatile long readErrors;
    private volatile String lastReadError = "";
    private volatile long openedAt;
    private volatile long openGeneration = 0;
    private final ArrayDeque<String> nativeLog = new ArrayDeque<>();
    private final ArrayDeque<String> readLog = new ArrayDeque<>();

    private void noteRead(long seq, int requested, int returned, int timeoutMs, long elapsedMs, long rxTotal, boolean active) {
        String line = "seq=" + seq + " requested=" + requested + " returned=" + returned
                + " timeoutMs=" + timeoutMs + " elapsedMs=" + elapsedMs
                + " rx=" + rxTotal + (active ? " active=1" : " active=0");
        synchronized (readLog) {
            readLog.addLast(line);
            while (readLog.size() > 96) readLog.removeFirst();
        }
    }

    private void logEvent(String line) {
        String entry = System.currentTimeMillis() + " " + line;
        synchronized (nativeLog) {
            nativeLog.addLast(entry);
            while (nativeLog.size() > 200) nativeLog.removeFirst();
        }
        Log.i("SPAMk2", line);
    }

    private final BroadcastReceiver usbReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            if (ACTION_USB_PERMISSION.equals(action)) {
                UsbDevice device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
                boolean granted = intent.getBooleanExtra(
                        UsbManager.EXTRA_PERMISSION_GRANTED, false);
                PluginCall call = pendingPermissionCall;
                pendingPermissionCall = null;
                pendingDevice = null;
                if (call == null) return;
                if (!granted || device == null) {
                    logEvent("permission denied");
                    call.reject("USB permission denied");
                    return;
                }
                openNow(device, call, openGeneration);
            } else if (UsbManager.ACTION_USB_DEVICE_DETACHED.equals(action)) {
                closeConnection();
                JSObject event = new JSObject();
                notifyListeners("disconnected", event);
            }
        }
    };

    @Override
    public void load() {
        usbManager = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        IntentFilter filter = new IntentFilter(ACTION_USB_PERMISSION);
        filter.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getContext().registerReceiver(usbReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            getContext().registerReceiver(usbReceiver, filter);
        }
        receiverRegistered = true;
    }

    @Override
    protected void handleOnDestroy() {
        closeConnection();
        if (receiverRegistered) {
            try {
                getContext().unregisterReceiver(usbReceiver);
            } catch (Exception ignored) {
            }
            receiverRegistered = false;
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void list(PluginCall call) {
        JSArray devices = new JSArray();
        if (usbManager != null) {
            for (UsbDevice device : usbManager.getDeviceList().values()) {
                if (device.getVendorId() != VENDOR_ID
                        || device.getProductId() != PRODUCT_ID) continue;
                JSObject item = new JSObject();
                item.put("path", device.getDeviceName());
                String label = device.getProductName();
                if (label == null || label.isEmpty()) {
                    label = String.format("SP-404 MK2 (%04x:%04x)",
                            device.getVendorId(), device.getProductId());
                }
                item.put("label", label);
                item.put("vendorId", device.getVendorId());
                item.put("productId", device.getProductId());
                devices.put(item);
            }
        }
        JSObject result = new JSObject();
        result.put("devices", devices);
        call.resolve(result);
    }

    @PluginMethod
    public void open(PluginCall call) {
        String id = call.getString("deviceId");
        if (usbManager == null) {
            call.reject("USB manager unavailable");
            return;
        }
        UsbDevice device = findDevice(id);
        if (device == null) {
            logEvent("open failed: SP-404 MK2 not found");
            call.reject("SP-404 MK2 not found");
            return;
        }
        if (connection != null) {
            closeConnection();
        }
        final long generation = ++openGeneration;
        if (!usbManager.hasPermission(device)) {
            if (pendingPermissionCall != null) {
                try { pendingPermissionCall.reject("USB open superseded"); } catch (Exception ignored) {}
            }
            pendingPermissionCall = call;
            pendingDevice = device;
            logEvent("requesting USB permission");
            int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    ? PendingIntent.FLAG_MUTABLE : 0;
            PendingIntent permissionIntent = PendingIntent.getBroadcast(
                    getContext(), 0,
                    new Intent(ACTION_USB_PERMISSION).setPackage(getContext().getPackageName()),
                    flags);
            usbManager.requestPermission(device, permissionIntent);
            return;
        }
        openNow(device, call, generation);
    }

    private UsbDevice findDevice(String id) {
        HashMap<String, UsbDevice> list = usbManager.getDeviceList();
        if (id != null) {
            UsbDevice direct = list.get(id);
            if (direct != null) return direct;
            for (UsbDevice device : list.values()) {
                if (id.equals(device.getDeviceName())) return device;
            }
        }
        for (UsbDevice device : list.values()) {
            if (device.getVendorId() == VENDOR_ID
                    && device.getProductId() == PRODUCT_ID) return device;
        }
        return null;
    }

    private void openNow(UsbDevice device, PluginCall call, long generation) {
        if (generation != openGeneration) {
            call.reject("USB open cancelled");
            return;
        }
        UsbDeviceConnection conn = usbManager.openDevice(device);
        if (conn == null) {
            logEvent("open failed: could not open USB device");
            call.reject("Could not open the USB device");
            return;
        }

        controlInterface = null;
        dataInterface = null;
        for (int i = 0; i < device.getInterfaceCount(); i++) {
            UsbInterface iface = device.getInterface(i);
            if (iface.getInterfaceClass() == UsbConstants.USB_CLASS_COMM) {
                controlInterface = iface;
            } else if (iface.getInterfaceClass() == UsbConstants.USB_CLASS_CDC_DATA) {
                dataInterface = iface;
            }
        }
        if (dataInterface == null) {
            // Some revisions expose the CDC data interface without the class
            // marker; fall back to interface 1.
            dataInterface = device.getInterfaceCount() > 1 ? device.getInterface(1) : null;
        }
        if (dataInterface == null) {
            conn.close();
            call.reject("CDC data interface not found");
            return;
        }

        try {
            if (controlInterface != null) {
                conn.claimInterface(controlInterface, true);
            }
            if (!conn.claimInterface(dataInterface, true)) {
                if (controlInterface != null) {
                    try { conn.releaseInterface(controlInterface); } catch (Exception ignored) {}
                }
                conn.close();
                call.reject("Could not claim the CDC data interface");
                return;
            }
        } catch (Exception err) {
            conn.close();
            call.reject("Could not claim USB interfaces: " + err.getMessage());
            return;
        }

        endpointIn = null;
        endpointOut = null;
        for (int i = 0; i < dataInterface.getEndpointCount(); i++) {
            UsbEndpoint ep = dataInterface.getEndpoint(i);
            if (ep.getType() != UsbConstants.USB_ENDPOINT_XFER_BULK) continue;
            if (ep.getDirection() == UsbConstants.USB_DIR_IN) endpointIn = ep;
            else endpointOut = ep;
        }
        if (endpointIn == null || endpointOut == null) {
            if (controlInterface != null) {
                try { conn.releaseInterface(controlInterface); } catch (Exception ignored) {}
            }
            try { conn.releaseInterface(dataInterface); } catch (Exception ignored) {}
            conn.close();
            call.reject("CDC bulk endpoints not found");
            return;
        }

        // 921600 8N1. SET_LINE_CODING is only accepted on the control
        // interface, which is why the native claim is required.
        int controlIndex = controlInterface != null ? controlInterface.getId() : 0;
        byte[] lineCoding = new byte[] {
                0x00, 0x10, 0x0e, 0x00, // 921600 little-endian
                0x00,                   // 1 stop bit
                0x00,                   // no parity
                0x08                    // 8 data bits
        };
        try {
            conn.controlTransfer(0x21, 0x20, 0, controlIndex, lineCoding,
                    lineCoding.length, 300);
            conn.controlTransfer(0x21, 0x22, 0x0003, controlIndex, null, 0, 300);
        } catch (Exception ignored) {
            // Some firmware revisions ignore line coding; the bulk channel may
            // still work once DTR/RTS are asserted.
        }

        connection = conn;
        running = true;
        rxBytes = 0; rawReads = 0; readEvents = 0; readTimeouts = 0; readErrors = 0;
        lastReadError = ""; openedAt = System.currentTimeMillis();
        logEvent("open " + device.getDeviceName()
                + " in=" + endpointIn.getAddress() + "/" + endpointIn.getMaxPacketSize()
                + " out=" + endpointOut.getAddress() + "/" + endpointOut.getMaxPacketSize()
                + " control=" + (controlInterface != null ? controlInterface.getId() : -1));
        final UsbDeviceConnection readConn = conn;
        final UsbEndpoint in = endpointIn;
        synchronized (readLog) { readLog.clear(); }
        readThread = new Thread(() -> {
            final int BUFFER_SIZE = 16384;
            final int READ_TIMEOUT_MS = 100; // stable timeout, never shortened mid-stream
            byte[] buffer = new byte[BUFFER_SIZE];
            long seq = 0;
            long lastTimeoutLog = 0;
            long lastDataAt = 0;
            while (running && connection == readConn) {
                long t0 = System.nanoTime();
                int count;
                try {
                    count = readConn.bulkTransfer(in, buffer, buffer.length, READ_TIMEOUT_MS);
                } catch (Exception err) {
                    readErrors += 1;
                    lastReadError = String.valueOf(err.getMessage());
                    try { synchronized (nativeLog) { nativeLog.addLast(System.currentTimeMillis() + " read failed: " + lastReadError); while (nativeLog.size() > 200) nativeLog.removeFirst(); } } catch (Exception ignored) {}
                    Log.e("SPAMk2", "read failed: " + lastReadError, err);
                    JSObject event = new JSObject();
                    event.put("message", lastReadError);
                    notifyListeners("error", event);
                    break;
                }
                long elapsedMs = (System.nanoTime() - t0) / 1_000_000L;
                long now = System.currentTimeMillis();
                if (count > 0) {
                    rxBytes += count;
                    rawReads += 1;
                    lastDataAt = now;
                    // Emit every positive bulk read immediately: no aggregation
                    // and no short 4 ms follow-up timeout that can consume part
                    // of a frame and lose bytes on timeout (v10 hypothesis).
                    noteRead(seq, buffer.length, count, READ_TIMEOUT_MS, elapsedMs, rxBytes, true);
                    emitData(buffer, count, seq++);
                } else {
                    readTimeouts += 1;
                    // Log timeouts that happen right after data (could indicate
                    // a partial transfer consumed by a timeout), not idle polls.
                    boolean active = lastDataAt > 0 && (now - lastDataAt) < 1000;
                    if (active) noteRead(seq, buffer.length, count, READ_TIMEOUT_MS, elapsedMs, rxBytes, true);
                    if (now - lastTimeoutLog > 5000) {
                        lastTimeoutLog = now;
                        logEvent("read idle (total=" + readTimeouts + ", rx=" + rxBytes + ")");
                    }
                    try { Thread.sleep(2); } catch (InterruptedException ignored) {}
                }
            }
            logEvent("read thread exit running=" + running
                    + " rx=" + rxBytes + " events=" + readEvents
                    + " timeouts=" + readTimeouts + " errors=" + readErrors);
        }, "spa-mk2-usb-read");
        readThread.start();

        try { Thread.sleep(400); } catch (InterruptedException ignored) {}
        JSObject result = new JSObject();
        result.put("ok", true);
        result.put("device", device.getDeviceName());
        result.put("label", device.getProductName());
        call.resolve(result);
    }

    @PluginMethod
    public void write(PluginCall call) {
        if (connection == null || endpointOut == null) {
            call.reject("USB link is not open");
            return;
        }
        String base64 = call.getString("base64", "");
        byte[] bytes;
        try {
            bytes = Base64.decode(base64, Base64.DEFAULT);
        } catch (Exception err) {
            call.reject("Invalid base64 payload");
            return;
        }
        int offset = 0;
        while (offset < bytes.length) {
            int chunk = Math.min(4096, bytes.length - offset);
            byte[] part = new byte[chunk];
            System.arraycopy(bytes, offset, part, 0, chunk);
            int sent = connection.bulkTransfer(endpointOut, part, chunk, 1000);
            if (sent < 0) {
                logEvent("write failed at offset " + offset + "/" + bytes.length);
                call.reject("USB write failed");
                return;
            }
            offset += sent;
        }
        JSObject result = new JSObject();
        result.put("ok", true);
        result.put("bytes", bytes.length);
        call.resolve(result);
    }

    @PluginMethod
    public void close(PluginCall call) {
        closeConnection();
        JSObject result = new JSObject();
        result.put("ok", true);
        call.resolve(result);
    }

    private void emitData(byte[] buf, int len, long seq) {
        readEvents += 1;
        JSObject event = new JSObject();
        event.put("base64", Base64.encodeToString(buf, 0, len, Base64.NO_WRAP));
        event.put("seq", seq);
        event.put("bytes", len);
        try {
            notifyListeners("data", event);
        } catch (Exception err) {
            Log.e("SPAMk2", "notify data failed: " + err.getMessage(), err);
        }
    }

    @PluginMethod
    public void diagnostics(PluginCall call) {
        JSObject result = new JSObject();
        result.put("connected", connection != null);
        result.put("running", running);
        result.put("device", connection != null ? connection.getSerial() : null);
        result.put("endpointIn", endpointIn != null ? endpointIn.getAddress() : null);
        result.put("endpointOut", endpointOut != null ? endpointOut.getAddress() : null);
        result.put("maxPacketIn", endpointIn != null ? endpointIn.getMaxPacketSize() : null);
        result.put("controlInterface", controlInterface != null ? controlInterface.getId() : null);
        result.put("dataInterface", dataInterface != null ? dataInterface.getId() : null);
        result.put("readThreadAlive", readThread != null && readThread.isAlive());
        result.put("rxBytes", rxBytes);
        result.put("rawReads", rawReads);
        result.put("readEvents", readEvents);
        result.put("readTimeouts", readTimeouts);
        result.put("readErrors", readErrors);
        result.put("lastReadError", lastReadError);
        result.put("uptimeMs", openedAt > 0 ? System.currentTimeMillis() - openedAt : 0);
        JSArray logs = new JSArray();
        synchronized (nativeLog) {
            for (String line : nativeLog) logs.put(line);
        }
        result.put("log", logs);
        JSArray reads = new JSArray();
        synchronized (readLog) {
            for (String line : readLog) reads.put(line);
        }
        result.put("readLog", reads);
        result.put("readBufferBytes", 16384);
        result.put("readTimeoutMs", 100);
        result.put("coalescing", false);
        result.put("openGeneration", openGeneration);
        call.resolve(result);
    }

    private void closeConnection() {
        openGeneration += 1;
        PluginCall pending = pendingPermissionCall;
        pendingPermissionCall = null;
        pendingDevice = null;
        if (pending != null) {
            try { pending.reject("USB open cancelled"); } catch (Exception ignored) {}
        }
        logEvent("close link (rx=" + rxBytes + ", timeouts=" + readTimeouts
                + ", errors=" + readErrors + ")");
        running = false;
        Thread thread = readThread;
        readThread = null;
        if (thread != null) {
            try { thread.join(800); } catch (InterruptedException ignored) {}
        }
        UsbDeviceConnection conn = connection;
        connection = null;
        if (conn != null) {
            if (dataInterface != null) {
                try { conn.releaseInterface(dataInterface); } catch (Exception ignored) {}
            }
            if (controlInterface != null) {
                try { conn.releaseInterface(controlInterface); } catch (Exception ignored) {}
            }
            try { conn.close(); } catch (Exception ignored) {}
        }
        endpointIn = null;
        endpointOut = null;
        controlInterface = null;
        dataInterface = null;
    }
}
