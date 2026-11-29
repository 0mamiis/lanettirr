package com.lanettirr.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/**
 * Minimal, locked-down ContentProvider serving ONLY the single verified
 * update APK file from app cache to Android PackageInstaller (read-only).
 */
public final class ApkFileProvider extends ContentProvider {
    public static final String AUTHORITY = "com.lanettirr.app.apkprovider";
    public static final String UPDATE_PATH = "/update.apk";
    public static final String APK_MIME = "application/vnd.android.package-archive";
    public static final String DISPLAY_NAME = "Lanettirr-update.apk";

    public static Uri getUpdateUri() {
        return new Uri.Builder()
            .scheme("content")
            .authority(AUTHORITY)
            .path(UPDATE_PATH)
            .build();
    }

    public static File getUpdateFile(Context ctx) {
        File dir = new File(ctx.getApplicationContext().getCacheDir(), "updates");
        return new File(dir, DISPLAY_NAME);
    }

    private void assertValidUpdateUri(Uri uri) {
        if (uri == null
            || !AUTHORITY.equals(uri.getAuthority())
            || !UPDATE_PATH.equals(uri.getPath())) {
            throw new SecurityException("Unauthorized URI");
        }
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public String getType(Uri uri) {
        assertValidUpdateUri(uri);
        return APK_MIME;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        assertValidUpdateUri(uri);
        if (!"r".equals(mode)) {
            throw new SecurityException("Read-only provider");
        }
        Context ctx = getContext();
        if (ctx == null) throw new FileNotFoundException("No context");
        File f = getUpdateFile(ctx);
        if (!f.isFile() || f.length() <= 0) {
            throw new FileNotFoundException("Update APK not found");
        }
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        assertValidUpdateUri(uri);
        Context ctx = getContext();
        File f = ctx == null ? null : getUpdateFile(ctx);
        long size = (f != null && f.isFile()) ? f.length() : 0L;
        String[] cols = (projection != null && projection.length > 0)
            ? projection
            : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor cursor = new MatrixCursor(cols, 1);
        Object[] row = new Object[cols.length];
        for (int i = 0; i < cols.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = DISPLAY_NAME;
            else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = size;
            else row[i] = null;
        }
        cursor.addRow(row);
        return cursor;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Read-only");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only");
    }
}
