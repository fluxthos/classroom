package app.fluxthos.canvas.shell;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Log;
import androidx.webkit.WebViewCompat;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * The Android side of the bridge: the only place that touches MediaStore, intents and the package manager. Called on the UI thread
 * by the message listener. No rule lives here (those are in the pure classes, which the JVM tests cover); it is verified on a device.
 */
final class AndroidPlatform implements Platform {
    static final String TAG = "PizarraShell";
    static final int REQUEST_LEGACY_STORAGE = 2;
    private static final int MAX_REPORTED_ACTIVITIES = 100;

    private final Activity activity;

    AndroidPlatform(Activity activity) {
        this.activity = activity;
    }

    // ---- saveFile ---------------------------------------------------------------------------------------------------------

    @Override
    public SaveResult saveFile(String name, String mime, String text) {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        try {
            return Build.VERSION.SDK_INT >= 29 ? saveWithMediaStore(name, mime, bytes) : saveToPublicDownloads(name, bytes);
        } catch (IOException | RuntimeException e) {
            Log.w(TAG, "saveFile failed", e);
            return new SaveResult(false, null, null);
        }
    }

    /** Android 10+: a pending row in Downloads, filled, then published. MediaStore renames a clash ("name (1).json"); that name is returned. */
    private SaveResult saveWithMediaStore(String name, String mime, byte[] bytes) throws IOException {
        ContentResolver resolver = activity.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IOException("MediaStore refused the file");
        try {
            try (OutputStream out = resolver.openOutputStream(uri)) {
                if (out == null) throw new IOException("no output stream for " + uri);
                out.write(bytes);
            }
            ContentValues published = new ContentValues();
            published.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, published, null, null);
        } catch (IOException | RuntimeException e) {
            resolver.delete(uri, null, null);
            throw e;
        }
        return new SaveResult(true, Environment.DIRECTORY_DOWNLOADS, displayName(resolver, uri, name));
    }

    private static String displayName(ContentResolver resolver, Uri uri, String fallback) {
        try (Cursor c = resolver.query(uri, new String[] {MediaStore.MediaColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String shown = c.getString(0);
                if (shown != null && !shown.isEmpty()) return shown;
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "could not read back the file name", e);
        }
        return fallback;
    }

    /** Android 7–9: the public Downloads folder, which needs the storage permission. Without it the permission is asked for and this save
     *  reports failure; the teacher saves again once it is granted. */
    private SaveResult saveToPublicDownloads(String name, byte[] bytes) throws IOException {
        if (activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            activity.requestPermissions(new String[] {Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQUEST_LEGACY_STORAGE);
            return new SaveResult(false, null, null);
        }
        File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("cannot create " + dir);
        File file = freeName(dir, name);
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        }
        return new SaveResult(true, Environment.DIRECTORY_DOWNLOADS, file.getName());
    }

    private static File freeName(File dir, String name) {
        File file = new File(dir, name);
        if (!file.exists()) return file;
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int n = 1; n < 1000; n++) {
            file = new File(dir, stem + " (" + n + ")" + ext);
            if (!file.exists()) return file;
        }
        return file;
    }

    // ---- openExternal -----------------------------------------------------------------------------------------------------

    @Override
    public boolean openExternal(String url) {
        return start(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE));
    }

    private boolean start(Intent intent) {
        try {
            activity.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return true;
        } catch (RuntimeException e) { // no activity to handle it, or one that may not be started from here
            Log.w(TAG, "cannot start " + intent, e);
            return false;
        }
    }

    // ---- openAnnotationSettings (OQ2) -------------------------------------------------------------------------------------

    @Override
    public Opened openAnnotationSettings() {
        List<AnnotationIntentChooser.Candidate> all = new ArrayList<>();
        List<AnnotationIntentChooser.Candidate> launchable = new ArrayList<>();
        smartActivities(all, launchable);
        List<String> names = new ArrayList<>();
        for (AnnotationIntentChooser.Candidate c : all) {
            if (names.size() < MAX_REPORTED_ACTIVITIES) names.add(c.pkg + "/" + c.cls);
        }
        Log.i(TAG, "SMART activities found: " + names); // adb logcat -s PizarraShell

        AnnotationIntentChooser.Candidate pick = AnnotationIntentChooser.choose(launchable);
        if (pick != null && start(new Intent().setClassName(pick.pkg, pick.cls))) return new Opened(Opened.Kind.ANNOTATION, names);
        if (start(new Intent(Settings.ACTION_SETTINGS))) return new Opened(Opened.Kind.SETTINGS, names);
        return new Opened(Opened.Kind.NONE, names);
    }

    /** Every activity of every installed com.smarttech.* package; `launchable` only those that may be started from another app. */
    private void smartActivities(List<AnnotationIntentChooser.Candidate> all, List<AnnotationIntentChooser.Candidate> launchable) {
        PackageManager pm = activity.getPackageManager();
        try {
            for (ApplicationInfo app : installedApplications(pm)) {
                if (!AnnotationIntentChooser.isSmart(new AnnotationIntentChooser.Candidate(app.packageName, ""))) continue;
                PackageInfo info = packageWithActivities(pm, app.packageName);
                if (info == null || info.activities == null) continue;
                for (ActivityInfo a : info.activities) {
                    AnnotationIntentChooser.Candidate c = new AnnotationIntentChooser.Candidate(a.packageName, a.name);
                    all.add(c);
                    if (a.exported && a.enabled) launchable.add(c);
                }
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "package scan failed", e);
        }
    }

    @SuppressWarnings("deprecation")
    private static List<ApplicationInfo> installedApplications(PackageManager pm) {
        return Build.VERSION.SDK_INT >= 33 ? pm.getInstalledApplications(PackageManager.ApplicationInfoFlags.of(0)) : pm.getInstalledApplications(0);
    }

    @SuppressWarnings("deprecation")
    private static PackageInfo packageWithActivities(PackageManager pm, String pkg) {
        try {
            return Build.VERSION.SDK_INT >= 33
                ? pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(PackageManager.GET_ACTIVITIES))
                : pm.getPackageInfo(pkg, PackageManager.GET_ACTIVITIES);
        } catch (PackageManager.NameNotFoundException | RuntimeException e) {
            return null;
        }
    }

    // ---- info -------------------------------------------------------------------------------------------------------------

    @Override
    public String webViewVersion() {
        try {
            PackageInfo info = WebViewCompat.getCurrentWebViewPackage(activity);
            return info == null ? null : info.versionName;
        } catch (RuntimeException e) {
            return null;
        }
    }
}
