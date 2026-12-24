package com.sparchitect.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.util.Log;

import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Android counterpart of the iOS SpaFiles plugin: SAF folder/file pickers,
 * streamed writes (large .spa / ZIP), and cache exports for share/save.
 *
 * The web layer uses pickFolder + writeToFolder for the folder-first flow, so
 * a multi-gigabyte .spa never has to fit in a base64 string.
 */
@CapacitorPlugin(name = "SpaFiles")
public class SpaFilesPlugin extends Plugin {
    private static final String TAG = "SPAExport";
    private final Map<String, Uri> folders = new HashMap<>();
    private String pendingCacheFile;

    private File exportRoot() {
        File root = new File(getContext().getCacheDir(), "spa-card");
        if (!root.exists()) root.mkdirs();
        return root;
    }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Log.i(TAG, "pickFolder: opening SAF tree picker");
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "folderPicked");
    }

    @ActivityCallback
    private void folderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            Log.i(TAG, "folderPicked: cancelled");
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        Uri uri = result.getData().getData();
        if (uri == null) {
            Log.i(TAG, "folderPicked: null uri");
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        try {
            getContext().getContentResolver().takePersistableUriPermission(
                    uri, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (Exception ignored) {
        }
        String id = UUID.randomUUID().toString();
        folders.put(id, uri);
        DocumentFile tree = DocumentFile.fromTreeUri(getContext(), uri);
        Log.i(TAG, "folderPicked: id=" + id + " uri=" + uri + " name=" + (tree != null ? tree.getName() : "?"));
        JSObject out = new JSObject();
        out.put("id", id);
        out.put("name", tree != null ? tree.getName() : "folder");
        call.resolve(out);
    }

    @PluginMethod
    public void writeToFolder(PluginCall call) {
        String id = call.getString("id");
        String path = call.getString("path", "");
        String base64 = call.getString("base64", "");
        boolean append = Boolean.TRUE.equals(call.getBoolean("append", false));
        Uri treeUri = folders.get(id);
        if (treeUri == null) {
            call.reject("pickFolder must be called first");
            return;
        }
        long started = System.currentTimeMillis();
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            Log.i(TAG, "writeToFolder: id=" + id + " path=" + path + " append=" + append
                    + " bytes=" + bytes.length + " tree=" + treeUri);
            DocumentFile tree = DocumentFile.fromTreeUri(getContext(), treeUri);
            if (tree == null) {
                call.reject("Folder is no longer available");
                return;
            }
            String[] parts = path.split("/");
            DocumentFile dir = tree;
            for (int i = 0; i < parts.length - 1; i++) {
                if (parts[i].isEmpty()) continue;
                DocumentFile next = dir.findFile(parts[i]);
                if (next == null || !next.isDirectory()) {
                    next = dir.createDirectory(parts[i]);
                }
                if (next == null) {
                    call.reject("Could not create folder: " + parts[i]);
                    return;
                }
                dir = next;
            }
            String name = parts[parts.length - 1];
            DocumentFile file = dir.findFile(name);
            if (file == null) {
                file = dir.createFile("application/octet-stream", name);
            }
            if (file == null) {
                call.reject("Could not create file: " + name);
                return;
            }
            OutputStream out = getContext().getContentResolver().openOutputStream(
                    file.getUri(), append ? "wa" : "w");
            if (out == null) {
                call.reject("Could not open destination file");
                return;
            }
            out.write(bytes);
            out.close();
            Log.i(TAG, "writeToFolder: done path=" + path + " bytes=" + bytes.length
                    + " ms=" + (System.currentTimeMillis() - started));
            call.resolve(new JSObject().put("bytes", bytes.length));
        } catch (Exception err) {
            Log.e(TAG, "writeToFolder failed path=" + path + " append=" + append
                    + " ms=" + (System.currentTimeMillis() - started), err);
            call.reject("writeToFolder: " + err.getMessage());
        }
    }

    @PluginMethod
    public void endFolder(PluginCall call) {
        String id = call.getString("id");
        Log.i(TAG, "endFolder: id=" + id);
        if (id != null) folders.remove(id);
        call.resolve(new JSObject().put("ok", true));
    }


    @PluginMethod
    public void readFile(PluginCall call) {
        String id = call.getString("id");
        String path = call.getString("path", "");
        Uri treeUri = folders.get(id);
        if (treeUri == null) {
            call.reject("pickFolder must be called first");
            return;
        }
        try {
            DocumentFile tree = DocumentFile.fromTreeUri(getContext(), treeUri);
            DocumentFile file = tree;
            for (String part : path.split("/")) {
                if (part.isEmpty()) continue;
                file = file != null ? file.findFile(part) : null;
            }
            if (file == null || !file.isFile()) {
                call.reject("File not found: " + path);
                return;
            }
            InputStream in = getContext().getContentResolver().openInputStream(file.getUri());
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[262144];
            int read;
            while (in != null && (read = in.read(buffer)) > 0) out.write(buffer, 0, read);
            if (in != null) in.close();
            byte[] bytes = out.toByteArray();
            JSObject result = new JSObject();
            result.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
            result.put("bytes", bytes.length);
            call.resolve(result);
        } catch (Exception err) {
            call.reject("readFile: " + err.getMessage());
        }
    }

    @PluginMethod
    public void listFolder(PluginCall call) {
        String id = call.getString("id");
        String path = call.getString("path", "");
        Uri treeUri = folders.get(id);
        if (treeUri == null) {
            call.reject("pickFolder must be called first");
            return;
        }
        try {
            DocumentFile tree = DocumentFile.fromTreeUri(getContext(), treeUri);
            DocumentFile start = tree;
            for (String part : path.split("/")) {
                if (part.isEmpty()) continue;
                start = start != null ? start.findFile(part) : null;
            }
            if (start == null) {
                call.resolve(new JSObject().put("files", new com.getcapacitor.JSArray()));
                return;
            }
            com.getcapacitor.JSArray files = new com.getcapacitor.JSArray();
            collectFiles(start, "", files);
            call.resolve(new JSObject().put("files", files));
        } catch (Exception err) {
            call.reject("listFolder: " + err.getMessage());
        }
    }

    private void collectFiles(DocumentFile dir, String prefix, com.getcapacitor.JSArray out) {
        for (DocumentFile child : dir.listFiles()) {
            String rel = prefix.isEmpty() ? child.getName() : prefix + "/" + child.getName();
            if (child.isDirectory()) {
                collectFiles(child, rel, out);
            } else if (child.isFile()) {
                JSObject entry = new JSObject();
                entry.put("path", rel);
                entry.put("name", child.getName());
                entry.put("size", child.length());
                out.put(entry);
            }
        }
    }

    @PluginMethod
    public void beginExport(PluginCall call) {
        String name = call.getString("name");
        if (name == null || name.isEmpty()) {
            call.reject("beginExport: name is required");
            return;
        }
        File root = new File(exportRoot(), name);
        if (root.exists()) deleteTree(root);
        root.mkdirs();
        Log.i(TAG, "beginExport: name=" + name + " root=" + root.getAbsolutePath());
        call.resolve(new JSObject().put("name", name));
    }

    @PluginMethod
    public void writeFile(PluginCall call) {
        String name = call.getString("name");
        String path = call.getString("path", "");
        String base64 = call.getString("base64", "");
        boolean append = Boolean.TRUE.equals(call.getBoolean("append", false));
        if (name == null || name.isEmpty() || path.isEmpty()) {
            call.reject("writeFile: name and path are required");
            return;
        }
        try {
            File root = new File(exportRoot(), name);
            File target = new File(root, path);
            File parent = target.getParentFile();
            if (parent != null) parent.mkdirs();
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            long started = System.currentTimeMillis();
            Log.i(TAG, "writeFile: name=" + name + " path=" + path + " append=" + append
                    + " bytes=" + bytes.length);
            try (FileOutputStream out = new FileOutputStream(target, append)) {
                out.write(bytes);
            }
            Log.i(TAG, "writeFile: done path=" + path + " bytes=" + bytes.length
                    + " ms=" + (System.currentTimeMillis() - started));
            call.resolve(new JSObject().put("bytes", bytes.length));
        } catch (Exception err) {
            Log.e(TAG, "writeFile failed path=" + path + " append=" + append, err);
            call.reject("writeFile: " + err.getMessage());
        }
    }

    @PluginMethod
    public void presentFile(PluginCall call) {
        String name = call.getString("name");
        String file = call.getString("file");
        if (name == null || file == null) {
            call.reject("presentFile: name and file are required");
            return;
        }
        File target = new File(new File(exportRoot(), name), file);
        if (!target.exists()) {
            Log.e(TAG, "presentFile: missing file=" + target.getAbsolutePath());
            call.reject("presentFile: missing file");
            return;
        }
        pendingCacheFile = target.getAbsolutePath();
        Log.i(TAG, "presentFile: file=" + pendingCacheFile + " size=" + target.length());
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/octet-stream");
        intent.putExtra(Intent.EXTRA_TITLE, file);
        startActivityForResult(call, intent, "filePicked");
    }

    @ActivityCallback
    private void filePicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.resolve(new JSObject().put("ok", false).put("cancelled", true));
            return;
        }
        Uri uri = result.getData().getData();
        if (uri == null || pendingCacheFile == null) {
            call.resolve(new JSObject().put("ok", false).put("cancelled", true));
            return;
        }
        try {
            long started = System.currentTimeMillis();
            long copied = 0;
            InputStream in = new java.io.FileInputStream(pendingCacheFile);
            OutputStream out = getContext().getContentResolver().openOutputStream(uri, "w");
            Log.i(TAG, "filePicked: copying to uri=" + uri + " from=" + pendingCacheFile);
            byte[] buffer = new byte[262144];
            int read;
            while ((read = in.read(buffer)) > 0) {
                out.write(buffer, 0, read);
                copied += read;
            }
            in.close();
            out.close();
            Log.i(TAG, "filePicked: done bytes=" + copied
                    + " ms=" + (System.currentTimeMillis() - started));
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception err) {
            Log.e(TAG, "filePicked failed uri=" + uri + " from=" + pendingCacheFile, err);
            call.reject("presentFile: " + err.getMessage());
        } finally {
            pendingCacheFile = null;
        }
    }

    @PluginMethod
    public void exportFolder(PluginCall call) {
        call.reject("exportFolder is not supported on Android; use presentFile or pickFolder");
    }

    @PluginMethod
    public void presentExport(PluginCall call) {
        call.reject("presentExport is not supported on Android; use presentFile");
    }

    @PluginMethod
    public void clear(PluginCall call) {
        deleteTree(exportRoot());
        call.resolve();
    }

    private void deleteTree(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) for (File child : children) deleteTree(child);
        }
        file.delete();
    }
}
