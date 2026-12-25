package cn.wyl.ops;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** One picker grant. Provider IDs are opaque and never accepted from the WebView. */
abstract class TransferDirectory {
    static final class Entry {
        final String id, name, type;
        final long size, mtime;

        Entry(String id, String name, String type, long size, long mtime) {
            this.id = id;
            this.name = name;
            this.type = type;
            this.size = size;
            this.mtime = mtime;
        }
    }

    private final Entry root;
    private final boolean writable;
    // The upload scan already resolves all source IDs. Avoid enumerating every
    // sibling again for each file. Always re-read destinations before mutating.
    private final Map<String, Map<String, Entry>> sourceListings = new HashMap<>();

    TransferDirectory(Entry root, boolean writable) throws IOException {
        if (!root.type.equals("dir")) throw new IOException("请选择文件夹");
        component(root.name);
        this.root = root;
        this.writable = writable;
    }

    final String name() { return root.name; }

    abstract List<Entry> children(Entry parent) throws Exception;
    abstract Entry create(Entry parent, String name, boolean directory) throws Exception;
    abstract Entry rename(Entry item, String name) throws Exception;
    abstract void delete(Entry item) throws Exception;
    abstract InputStream openRead(Entry item) throws Exception;
    abstract OutputStream openWrite(Entry item) throws Exception;

    static String component(String name) throws IOException {
        if (RemoteFiles.filename(name).contains("\\")) throw new IOException("文件名不能包含路径分隔符");
        return name;
    }

    static String[] relative(String path) throws IOException {
        if (path == null || path.isEmpty() || path.length() > 16384 || path.matches("^[A-Za-z]:.*")) {
            throw new IOException("无效的相对路径");
        }
        String[] parts = path.split("/", -1);
        for (String part : parts) component(part);
        return parts;
    }

    private Entry find(Entry parent, String name) throws Exception {
        Map<String, Entry> listing = sourceListings.get(parent.id);
        if (listing != null) return listing.get(name);
        Entry result = null;
        for (Entry item : children(parent)) {
            if (!name.equals(item.name)) continue;
            if (result != null) throw new IOException("文件夹中存在多个同名项目");
            result = item;
        }
        return result;
    }

    private Entry resolve(String[] parts, int length) throws Exception {
        Entry parent = root;
        HashSet<String> visited = new HashSet<>();
        visited.add(root.id);
        for (int i = 0; i < length; i++) {
            parent = find(parent, parts[i]);
            if (parent == null || !"dir".equals(parent.type)) throw new IOException("本机目录不存在或类型不符");
            if (!visited.add(parent.id)) throw new IOException("文件夹中存在循环引用");
        }
        return parent;
    }

    final synchronized JSONObject list(String path) throws Exception {
        String[] parts = path.isEmpty() ? new String[0] : relative(path);
        if (parts.length == 0) sourceListings.clear();
        Entry folder = resolve(parts, parts.length);
        JSONArray entries = new JSONArray();
        Map<String, Entry> listing = new HashMap<>();
        for (Entry item : children(folder)) {
            if (listing.put(component(item.name), item) != null) throw new IOException("文件夹中存在多个同名项目");
            entries.put(new JSONObject().put("name", item.name).put("type", item.type)
                    .put("size", item.size).put("mtime", item.mtime));
        }
        if (!writable) sourceListings.put(folder.id, listing);
        return new JSONObject().put("entries", entries);
    }

    private void requireWrite() throws IOException {
        if (!writable) throw new IOException("请重新选择可写入的目标文件夹");
    }

    final synchronized void mkdir(String path) throws Exception {
        requireWrite();
        String[] parts = relative(path);
        Entry parent = resolve(parts, parts.length - 1);
        String name = parts[parts.length - 1];
        if (find(parent, name) != null) throw new IOException("目标已存在");
        Entry created = create(parent, name, true);
        if (!name.equals(created.name) || !"dir".equals(created.type)) {
            delete(created);
            throw new IOException("系统无法按原名称创建文件夹");
        }
    }

    final synchronized InputStream read(String path) throws Exception {
        String[] parts = relative(path);
        Entry item = find(resolve(parts, parts.length - 1), parts[parts.length - 1]);
        if (item == null || !"file".equals(item.type)) throw new IOException("请选择普通文件");
        return openRead(item);
    }

    final synchronized void write(String path, boolean overwrite, Client.Download action) throws Exception {
        requireWrite();
        String[] parts = relative(path);
        Entry parent = resolve(parts, parts.length - 1);
        String name = parts[parts.length - 1];
        Entry original = find(parent, name);
        if (original != null) {
            if (!"file".equals(original.type)) throw new IOException("不能覆盖目录或特殊文件");
            if (!overwrite) throw new IOException("目标文件已存在");
        }

        // Keep the original intact during transfer. Some providers silently suffix
        // duplicate names, so also verify the name returned by create/rename.
        String temp = "wyl-" + UUID.randomUUID() + ".part";
        Entry staged = create(parent, original == null ? name : temp, false);
        try {
            if (!"file".equals(staged.type) || (original == null && !name.equals(staged.name))) {
                throw new IOException("系统无法按原名称创建文件");
            }
            try (OutputStream out = openWrite(staged)) { action.transfer(out); }
            Entry backup = null;
            if (original != null) {
                Entry current = find(parent, name);
                if (current == null || !"file".equals(current.type) || !current.id.equals(original.id)
                        || current.size != original.size || current.mtime != original.mtime) {
                    throw new IOException("目标文件已更改，未覆盖原文件");
                }
                backup = rename(original, "wyl-" + UUID.randomUUID() + ".bak");
                try {
                    staged = rename(staged, name);
                    if (!name.equals(staged.name)) throw new IOException("系统无法按原名称保存文件");
                } catch (Exception error) {
                    try { rename(backup, name); } catch (Exception rollback) { error.addSuppressed(rollback); }
                    throw error;
                }
            }
            staged = null;
            if (backup != null) delete(backup);
        } finally {
            if (staged != null) delete(staged);
        }
    }
}
