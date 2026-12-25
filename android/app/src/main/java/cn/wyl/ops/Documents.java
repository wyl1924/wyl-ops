package cn.wyl.ops;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;

import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/** Files are selected via SAF. No unrestricted storage permission or private key copy. */
final class Documents implements Client.Files {
    private static final int DOCUMENT = 71;
    private final Activity activity;
    private final ContentResolver resolver;
    private CompletableFuture<Uri> pending;
    private final Set<Uri> selected = ConcurrentHashMap.newKeySet();

    Documents(Activity activity) {
        this.activity = activity;
        resolver = activity.getContentResolver();
    }

    private Uri pick(String filename) throws Exception {
        Intent intent = new Intent(filename == null
                ? Intent.ACTION_OPEN_DOCUMENT : Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        if (filename != null) intent.putExtra(Intent.EXTRA_TITLE, filename);
        return choose(intent);
    }

    @Override public TransferDirectory pickTransferDirectory(boolean write) throws Exception {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (write) intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        Uri tree = choose(intent);
        return tree == null ? null : new DocumentTree(resolver, tree, write);
    }

    @Override public File cacheDir() { return activity.getCacheDir(); }

    private Uri choose(Intent intent) throws Exception {
        CompletableFuture<Uri> request = new CompletableFuture<>();
        activity.runOnUiThread(() -> {
            if (pending != null || activity.isDestroyed()) {
                request.completeExceptionally(new IOException("请先完成上一次文件选择"));
                return;
            }
            pending = request;
            try {
                activity.startActivityForResult(intent, DOCUMENT);
            } catch (Exception failure) {
                pending = null;
                request.completeExceptionally(failure);
            }
        });
        return request.get(5, TimeUnit.MINUTES);
    }

    void onResult(int request, int result, Intent data) {
        if (request != DOCUMENT || pending == null) return;
        Uri uri = result == Activity.RESULT_OK && data != null ? data.getData() : null;
        if (uri != null && !"content".equals(uri.getScheme())) {
            pending.completeExceptionally(new IOException("不支持的文件来源"));
        } else {
            pending.complete(uri);
        }
        pending = null;
    }

    void close() {
        if (pending != null) pending.cancel(true);
    }

    @Override public JSONObject pickFile(boolean inspect) throws Exception {
        Uri uri = pick(null);
        if (uri == null) return null;
        String name;
        String column = OpenableColumns.DISPLAY_NAME;
        try (Cursor cursor = resolver.query(uri, new String[]{column}, null, null, null)) {
            if (cursor == null || !cursor.moveToFirst()) throw new IOException("无法读取文件名");
            name = RemoteFiles.filename(cursor.getString(cursor.getColumnIndexOrThrow(column)));
        }
        selected.add(uri);
        JSONObject result = new JSONObject().put("name", name).put("path", uri.toString());
        if (inspect) {
            java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-256");
            long size = 0;
            byte[] buf = new byte[32768];
            try (InputStream stream = resolver.openInputStream(uri)) {
                if (stream == null) throw new IOException("无法读取所选文件");
                for (int n; (n = stream.read(buf)) >= 0;) {
                    digest.update(buf, 0, n);
                    size += n;
                }
            }
            StringBuilder hex = new StringBuilder(64);
            for (byte b : digest.digest()) hex.append(String.format("%02x", b));
            result.put("size", size).put("sha256", hex.toString());
        }
        return result;
    }

    @Override public byte[] key(String uri) throws Exception {
        Uri key = Uri.parse(uri);
        if (selected.contains(key)) {
            resolver.takePersistableUriPermission(key, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        }
        if (!"content".equals(key.getScheme()) || resolver.getPersistedUriPermissions().stream()
                .noneMatch(p -> p.isReadPermission() && key.equals(p.getUri()))) {
            throw new IOException("请重新选择私钥文件");
        }
        byte[] bytes = new byte[256 * 1024 + 1];
        try (InputStream stream = resolver.openInputStream(key)) {
            if (stream == null) throw new IOException("私钥文件不可读");
            int offset = 0;
            while (offset < bytes.length) {
                int count = stream.read(bytes, offset, bytes.length - offset);
                if (count < 0) return Arrays.copyOf(bytes, offset);
                offset += count;
            }
            throw new IOException("私钥文件过大");
        } finally {
            Arrays.fill(bytes, (byte) 0);
        }
    }

    @Override public InputStream upload(String path) throws Exception {
        Uri uri = Uri.parse(path);
        if (!selected.contains(uri)) throw new IOException("请重新选择上传文件");
        InputStream stream = resolver.openInputStream(uri);
        if (stream == null) throw new IOException("无法打开所选文件");
        return stream;
    }

    @Override public boolean download(String name, Client.Download action) throws Exception {
        Uri uri = pick(name);
        if (uri == null) return false;
        try (OutputStream stream = resolver.openOutputStream(uri, "wt")) {
            if (stream == null) throw new IOException("无法写入所选文件");
            action.transfer(stream);
        }
        return true;
    }
}
