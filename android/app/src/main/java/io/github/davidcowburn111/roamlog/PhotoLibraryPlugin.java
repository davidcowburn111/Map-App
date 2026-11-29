package io.github.davidcowburn111.roamlog;

import android.Manifest;
import android.content.ContentUris;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Size;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Finds photos and videos in the phone's gallery taken between two times, so the app can suggest
 * the ones from when you were at a camp spot or place. Files stay in the gallery; the app only reads them.
 */
@CapacitorPlugin(
    name = "PhotoLibrary",
    permissions = {
        @Permission(alias = "media", strings = { Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO }),
        @Permission(alias = "storage", strings = { Manifest.permission.READ_EXTERNAL_STORAGE })
    }
)
public class PhotoLibraryPlugin extends Plugin {

    private static final String SELECTED = "android.permission.READ_MEDIA_VISUAL_USER_SELECTED";

    private String alias() {
        return Build.VERSION.SDK_INT >= 33 ? "media" : "storage";
    }

    /** Android 14+: the person chose "Select photos" instead of allowing all. */
    private boolean partialAccess() {
        return Build.VERSION.SDK_INT >= 34 && getContext().checkSelfPermission(SELECTED) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void query(PluginCall call) {
        if (getPermissionState(alias()) != PermissionState.GRANTED && !partialAccess()) {
            requestPermissionForAlias(alias(), call, "afterPermission");
            return;
        }
        runQuery(call);
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        if (getPermissionState(alias()) != PermissionState.GRANTED && !partialAccess()) {
            call.reject("Photo access was not allowed.", "DENIED");
            return;
        }
        runQuery(call);
    }

    /** Ids look like "i123" (photo) or "v456" (video). */
    private Uri uriFor(String id) {
        boolean video = id.startsWith("v");
        long n = Long.parseLong(id.substring(1));
        return ContentUris.withAppendedId(video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI, n);
    }

    private void collect(Uri coll, String prefix, long from, long to, java.util.List<JSObject> out) {
        String[] projection = {
            MediaStore.MediaColumns._ID,
            MediaStore.MediaColumns.DATE_TAKEN,
            MediaStore.MediaColumns.DATE_ADDED,
            MediaStore.MediaColumns.WIDTH,
            MediaStore.MediaColumns.HEIGHT,
            MediaStore.MediaColumns.DISPLAY_NAME,
            MediaStore.MediaColumns.MIME_TYPE,
            MediaStore.MediaColumns.SIZE
        };
        // DATE_TAKEN is in milliseconds; some files only have DATE_ADDED (seconds).
        String selection = "(" + MediaStore.MediaColumns.DATE_TAKEN + " BETWEEN ? AND ?) OR (" +
            MediaStore.MediaColumns.DATE_TAKEN + " IS NULL AND " + MediaStore.MediaColumns.DATE_ADDED + " BETWEEN ? AND ?)";
        String[] args = { String.valueOf(from), String.valueOf(to), String.valueOf(from / 1000), String.valueOf(to / 1000) };
        try (Cursor c = getContext().getContentResolver().query(coll, projection, selection, args, MediaStore.MediaColumns.DATE_TAKEN + " ASC")) {
            while (c != null && c.moveToNext()) {
                JSObject o = new JSObject();
                o.put("id", prefix + c.getLong(0));
                o.put("takenAt", c.isNull(1) ? c.getLong(2) * 1000L : c.getLong(1));
                o.put("width", c.getInt(3));
                o.put("height", c.getInt(4));
                o.put("name", c.getString(5));
                o.put("mime", c.getString(6));
                o.put("size", c.getLong(7));
                out.add(o);
            }
        }
    }

    private void runQuery(PluginCall call) {
        long from = call.getLong("from", 0L);
        long to = call.getLong("to", Long.MAX_VALUE);
        int limit = call.getInt("limit", 300);
        java.util.List<JSObject> all = new java.util.ArrayList<>();
        try {
            collect(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "i", from, to, all);
            if (call.getBoolean("videos", true)) collect(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, "v", from, to, all);
        } catch (Exception e) {
            call.reject("Could not read your photos: " + e.getMessage());
            return;
        }
        all.sort((a, b) -> Long.compare(a.optLong("takenAt"), b.optLong("takenAt")));
        JSArray photos = new JSArray();
        for (JSObject o : all) {
            if (photos.length() >= limit) break;
            photos.put(o);
        }
        JSObject ret = new JSObject();
        ret.put("photos", photos);
        ret.put("partial", partialAccess() && getPermissionState(alias()) != PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void thumbnail(PluginCall call) {
        String id = call.getString("id");
        int size = call.getInt("size", 256);
        if (id == null) {
            call.reject("Missing id");
            return;
        }
        try {
            Uri uri = uriFor(id);
            long pid = Long.parseLong(id.substring(1));
            Bitmap bmp;
            if (Build.VERSION.SDK_INT >= 29) {
                bmp = getContext().getContentResolver().loadThumbnail(uri, new Size(size, size), null);
            } else if (id.startsWith("v")) {
                bmp = MediaStore.Video.Thumbnails.getThumbnail(getContext().getContentResolver(), pid, MediaStore.Video.Thumbnails.MINI_KIND, null);
            } else {
                bmp = MediaStore.Images.Thumbnails.getThumbnail(getContext().getContentResolver(), pid, MediaStore.Images.Thumbnails.MINI_KIND, null);
            }
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 80, bos);
            JSObject ret = new JSObject();
            ret.put("data", "data:image/jpeg;base64," + Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not load the thumbnail: " + e.getMessage());
        }
    }

    /** Copies the original photo file into the app's cache so the web layer can read it untouched. */
    @PluginMethod
    public void read(PluginCall call) {
        String id = call.getString("id");
        if (id == null) {
            call.reject("Missing id");
            return;
        }
        try {
            Uri uri = uriFor(id);
            String mime = getContext().getContentResolver().getType(uri);
            String ext = mime == null ? ".jpg"
                : mime.startsWith("video/") ? (mime.contains("quicktime") ? ".mov" : mime.contains("webm") ? ".webm" : ".mp4")
                : mime.contains("png") ? ".png" : mime.contains("webp") ? ".webp" : mime.contains("heic") ? ".heic" : ".jpg";
            File dir = new File(getContext().getCacheDir(), "picked");
            if (!dir.exists() && !dir.mkdirs()) throw new Exception("cannot create cache folder");
            File out = new File(dir, "photo-" + id + ext);
            try (InputStream in = getContext().getContentResolver().openInputStream(uri); OutputStream os = new FileOutputStream(out)) {
                if (in == null) throw new Exception("photo not found");
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
            }
            JSObject ret = new JSObject();
            ret.put("path", out.getAbsolutePath());
            ret.put("mime", mime != null ? mime : "image/jpeg");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read the photo: " + e.getMessage());
        }
    }

    /** Deletes copies made by read(). */
    @PluginMethod
    public void clear(PluginCall call) {
        File dir = new File(getContext().getCacheDir(), "picked");
        File[] files = dir.listFiles();
        if (files != null) for (File f : files) //noinspection ResultOfMethodCallIgnored
            f.delete();
        call.resolve();
    }
}
