package cn.wyl.ops;

import com.jcraft.jsch.ChannelSftp;
import com.jcraft.jsch.SftpATTRS;
import com.jcraft.jsch.SftpException;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

final class RemoteFiles {
    // JSch normally interprets path arguments as globs, even for rm(). mkdir() is literal.
    static String quote(String path) {
        return path.replace("\\", "\\\\").replace("*", "\\*").replace("?", "\\?");
    }

    static String valid(String path) throws IOException {
        if (path.isEmpty() || path.indexOf(0) >= 0 || path.length() > 16384) {
            throw new IOException("无效的远程路径");
        }
        return path;
    }

    static String filename(String name) throws IOException {
        if (name == null || name.equals(".") || name.equals("..") || name.contains("/")) {
            throw new IOException("无效的文件名");
        }
        return valid(name);
    }

    static JSONObject list(ChannelSftp sftp, String path) throws Exception {
        sftp.cd(quote(valid(path)));
        String resolved = valid(sftp.pwd());
        List<ChannelSftp.LsEntry> items = new ArrayList<>();
        sftp.ls(quote(resolved), entry -> {
            items.add(entry);
            return items.size() <= 10000 ? ChannelSftp.LsEntrySelector.CONTINUE
                    : ChannelSftp.LsEntrySelector.BREAK;
        });
        if (items.size() > 10000) throw new IOException("目录条目过多，请输入子目录路径");
        JSONArray entries = new JSONArray();
        for (ChannelSftp.LsEntry item : items) {
            String name = item.getFilename();
            if (name.equals(".") || name.equals("..")) continue;
            SftpATTRS attrs = item.getAttrs();
            entries.put(new JSONObject().put("name", filename(name))
                    .put("size", attrs.getSize()).put("mode", Integer.toOctalString(attrs.getPermissions() & 07777))
                    .put("mtime", Integer.toUnsignedLong(attrs.getMTime()))
                    .put("type", attrs.isDir() ? "dir" : attrs.isLink() ? "link" : "file"));
        }
        return new JSONObject().put("path", resolved).put("entries", entries);
    }

    static void rename(ChannelSftp sftp, String path, String to) throws Exception {
        try {
            sftp.lstat(quote(valid(to)));
            throw new IOException("目标已存在，请改用其他文件名");
        } catch (SftpException failure) {
            if (failure.id != ChannelSftp.SSH_FX_NO_SUCH_FILE) throw failure;
        }
        sftp.rename(quote(valid(path)), quote(to));
    }

    static void upload(ChannelSftp sftp, String target, InputStream source, String conflict)
            throws Exception {
        String prefix = valid(target).substring(0, target.lastIndexOf('/') + 1);
        filename(target.substring(prefix.length()));
        boolean exists = false;
        try {
            sftp.lstat(quote(target));
            exists = true;
        } catch (SftpException failure) {
            if (failure.id != ChannelSftp.SSH_FX_NO_SUCH_FILE) throw failure;
        }
        String destination = target;
        if (exists) {
            if ("overwrite".equals(conflict)) {
                // Allowed explicitly after user conflict choice
            } else if ("rename".equals(conflict)) {
                String base = target.substring(prefix.length());
                int dot = base.lastIndexOf('.');
                String stem = dot > 0 ? base.substring(0, dot) : base;
                String ext = dot > 0 ? base.substring(dot) : "";
                destination = null;
                for (int i = 1; i <= 1000; i++) {
                    String cand = prefix + stem + " (" + i + ")" + ext;
                    try {
                        sftp.lstat(quote(cand));
                    } catch (SftpException nf) {
                        if (nf.id == ChannelSftp.SSH_FX_NO_SUCH_FILE) {
                            destination = cand;
                            break;
                        }
                        throw nf;
                    }
                }
                if (destination == null) throw new IOException("无法生成唯一文件名");
            } else {
                throw new IOException("目标文件已存在，请选择覆盖或另存为");
            }
        }
        String temp = prefix + ".wyl-" + UUID.randomUUID() + ".part";
        try {
            sftp.put(source, quote(temp));
            sftp.chmod(0600, quote(temp));
            if (exists && "overwrite".equals(conflict)) {
                try {
                    sftp.rename(quote(temp), quote(destination));
                } catch (SftpException renameErr) {
                    String backup = prefix + ".wyl-bak-" + UUID.randomUUID();
                    sftp.rename(quote(destination), quote(backup));
                    try {
                        sftp.rename(quote(temp), quote(destination));
                        try { sftp.rm(quote(backup)); } catch (SftpException ignored) {}
                    } catch (Exception restoreNeeded) {
                        try { sftp.rename(quote(backup), quote(destination)); } catch (SftpException ignored) {}
                        throw restoreNeeded;
                    }
                }
            } else {
                rename(sftp, temp, destination);
            }
        } catch (Exception failure) {
            try { sftp.rm(quote(temp)); } catch (SftpException ignored) {}
            throw failure;
        }
    }
}
