package cn.wyl.ops;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.webkit.MimeTypeMap;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Android Storage Access Framework adapter. Only traverse IDs returned under this tree. */
final class DocumentTree extends TransferDirectory {
    private static final String[] COLUMNS = {
            Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE,
            Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED, Document.COLUMN_FLAGS,
    };
    private final ContentResolver resolver;
    private final Uri tree;

    DocumentTree(ContentResolver resolver, Uri tree, boolean write) throws IOException {
        super(describe(resolver, DocumentsContract.buildDocumentUriUsingTree(tree,
                DocumentsContract.getTreeDocumentId(tree))), write);
        this.resolver = resolver;
        this.tree = tree;
    }

    private Uri uri(Entry item) {
        return DocumentsContract.buildDocumentUriUsingTree(tree, item.id);
    }

    private static Entry entry(Cursor cursor) throws IOException {
        String id = cursor.getString(0);
        if (id == null || id.isEmpty()) throw new IOException("无效的文档标识");
        String mime = cursor.getString(2);
        int flags = cursor.getInt(5);
        boolean special = mime == null || mime.isEmpty() || mime.equals("application/x-symlink")
                || mime.startsWith("inode/") || (flags & (Document.FLAG_VIRTUAL_DOCUMENT | Document.FLAG_PARTIAL)) != 0;
        String type = special ? "link" : Document.MIME_TYPE_DIR.equals(mime) ? "dir" : "file";
        return new Entry(id, cursor.getString(1), type, Math.max(0, cursor.getLong(3)),
                Math.max(0, cursor.getLong(4)) / 1000);
    }

    private static Entry describe(ContentResolver resolver, Uri uri) throws IOException {
        if (uri == null) throw new IOException("文件管理器无法完成操作");
        try (Cursor cursor = resolver.query(uri, COLUMNS, null, null, null)) {
            if (cursor == null || !cursor.moveToFirst()) throw new IOException("无法读取文档信息");
            return entry(cursor);
        }
    }

    @Override List<Entry> children(Entry parent) throws IOException {
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent.id);
        try (Cursor cursor = resolver.query(children, COLUMNS, null, null, null)) {
            if (cursor == null || cursor.getExtras().getBoolean(DocumentsContract.EXTRA_LOADING)
                    || cursor.getExtras().containsKey(DocumentsContract.EXTRA_ERROR)) {
                throw new IOException("文件夹内容未能完整加载，请稍后重试");
            }
            List<Entry> result = new ArrayList<>();
            while (cursor.moveToNext()) {
                if (result.size() >= 10000) throw new IOException("目录条目过多，请选择子目录");
                Entry child = entry(cursor);
                if (child.id.equals(parent.id)) throw new IOException("无效的子文档");
                result.add(child);
            }
            return result;
        }
    }

    @Override Entry create(Entry parent, String name, boolean directory) throws IOException {
        String mime = Document.MIME_TYPE_DIR;
        if (!directory) {
            int dot = name.lastIndexOf('.');
            String ext = dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
            mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
            if (mime == null) mime = "application/octet-stream";
        }
        return describe(resolver, DocumentsContract.createDocument(resolver, uri(parent), mime, name));
    }

    @Override Entry rename(Entry item, String name) throws IOException {
        return describe(resolver, DocumentsContract.renameDocument(resolver, uri(item), name));
    }

    @Override void delete(Entry item) throws IOException {
        if (!DocumentsContract.deleteDocument(resolver, uri(item))) throw new IOException("无法清理临时文件");
    }

    @Override InputStream openRead(Entry item) throws IOException {
        Entry current = describe(resolver, uri(item));
        if (!"file".equals(current.type) || !item.name.equals(current.name) || current.size != item.size
                || current.mtime != item.mtime) throw new IOException("本机文件已变化，请重新扫描");
        InputStream stream = resolver.openInputStream(uri(item));
        if (stream == null) throw new IOException("无法读取文件");
        return stream;
    }

    @Override OutputStream openWrite(Entry item) throws IOException {
        OutputStream stream = resolver.openOutputStream(uri(item), "wt");
        if (stream == null) throw new IOException("无法写入文件");
        return stream;
    }
}
