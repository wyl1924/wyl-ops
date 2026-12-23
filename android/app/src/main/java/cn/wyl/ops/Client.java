package cn.wyl.ops;

import com.jcraft.jsch.JSchChangedHostKeyException;
import com.jcraft.jsch.JSchUnknownHostKeyException;
import com.jcraft.jsch.SftpException;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;

final class Client implements AutoCloseable {
    interface Devices {
        org.json.JSONArray list(String protocol) throws Exception;
        TerminalSession open(String protocol, String path, int baud) throws Exception;
    }

    interface Files {
        JSONObject pickFile(boolean inspect) throws Exception;
        byte[] key(String path) throws Exception;
        InputStream upload(String path) throws Exception;
        boolean download(String name, Download action) throws Exception;
    }

    interface Download { void transfer(OutputStream stream) throws Exception; }

    private final HostKeys keys;
    private final Files files;
    private final Devices devices;
    private final SecretVault vault;
    private final NetworkDiagnostics diagnostics = new NetworkDiagnostics();
    private final RdpProxyServer rdpProxy = new RdpProxyServer();
    private final Map<String, TerminalSession> sessions = new ConcurrentHashMap<>();
    private boolean closed;

    Client(HostKeys keys, Files files, Devices devices) {
        this(keys, files, devices, new SecretVault(null));
    }

    Client(HostKeys keys, Files files, Devices devices, SecretVault vault) {
        this.devices = devices;
        this.keys = keys;
        this.files = files;
        this.vault = vault;
    }

    static String error(Exception e) {
        if (e instanceof JSchChangedHostKeyException) return "服务器主机密钥已变更，连接已阻止。请向管理员核实。";
        if (e instanceof JSchUnknownHostKeyException) return "未信任该主机，已取消连接";
        if (e instanceof SftpException) {
            switch (((SftpException) e).id) {
                case 2: return "文件或目录不存在";
                case 3: return "权限不足";
            }
        }
        String message = e.getMessage();
        if (message == null || message.isEmpty()) return "请求失败，请检查设备和连接";
        if (message.startsWith("Auth fail")) return "SSH 认证失败，请检查用户名、密码或私钥";
        if (message.contains("invalid privatekey")) return "私钥文件格式错误或口令不正确";
        return message.substring(0, Math.min(512, message.length()));
    }

    static boolean isTerminalInput(String method) {
        return method.equals("write") || method.equals("resize") || method.equals("closeShell");
    }

    private static int dimension(JSONObject params, String key, int fallback) {
        int value = params.optInt(key, fallback);
        return value > 0 && value < 10000 ? value : fallback;
    }

    Object invoke(String method, JSONObject params, Consumer<JSONObject> events) throws Exception {
        if (method.equals("devices")) return devices.list(params.getString("protocol"));
        if (method.equals("pickFile")) return files.pickFile(params.optBoolean("inspect", false));
        if (method.equals("knownHostsList")) return keys.listEntries();
        if (method.equals("knownHostsRemove")) return keys.removeEntry(params.getString("id"));
        if (method.equals("diagTcp")) return diagnostics.tcp(params);
        if (method.equals("diagDns")) return diagnostics.dns(params);
        if (method.equals("diagPing")) return diagnostics.ping(params);
        if (method.equals("diagHttp")) return diagnostics.http(params);
        if (method.equals("diagTls")) return diagnostics.tls(params);
        if (method.equals("diagAbort")) { diagnostics.abort(params.optString("opId", "")); return null; }
        if (method.equals("secretSave")) return vault.save(params.getString("profileId"), params.getString("secret"));
        if (method.equals("secretDelete")) return vault.remove(params.getString("profileId"));
        if (method.equals("secretClearAll")) return vault.clearAll();
        if (method.equals("secretStatus")) return vault.status();
        if (method.equals("rdpProbeCert")) {
            String host = params.getString("host");
            int port = params.optInt("port", 3389);
            int timeoutMs = params.optInt("timeoutMs", 10000);
            String sshSessionId = params.optString("sshSessionId", "");
            if (!sshSessionId.isEmpty()) {
                TerminalSession gw = sessions.get(sshSessionId);
                if (!(gw instanceof SshSession)) throw new IOException("所选 SSH 网关会话未连接");
                SshSession sshGw = (SshSession) gw;
                String tid = "rdp-probe-" + UUID.randomUUID();
                int localPort = sshGw.openEphemeralLocalForward(tid, host, port);
                try {
                    return RdpProxyServer.probeCertificate("127.0.0.1", localPort, timeoutMs)
                            .put("host", host).put("port", port).put("viaSshGateway", true);
                } finally {
                    try { sshGw.stopTunnel(tid); } catch (Exception ignored) {}
                }
            }
            return RdpProxyServer.probeCertificate(host, port, timeoutMs);
        }
        if (method.equals("rdpCreateProxySession")) {
            String host = params.getString("host");
            int port = params.optInt("port", 3389);
            int timeoutMs = params.optInt("timeoutMs", 15000);
            String trustedFp = params.optString("trustedFingerprint", "");
            String resolvedSecret = params.optString("secret", "");
            if (resolvedSecret.isEmpty() && params.optBoolean("useSavedSecret", false)) {
                String stored = vault.get(params.optString("profileId", ""));
                if (stored != null) resolvedSecret = stored;
            }
            String sshSessionId = params.optString("sshSessionId", "");
            String effHost = host;
            int effPort = port;
            Runnable cleanupGw = null;
            if (!sshSessionId.isEmpty()) {
                TerminalSession gw = sessions.get(sshSessionId);
                if (!(gw instanceof SshSession)) throw new IOException("所选 SSH 网关会话未连接");
                SshSession sshGw = (SshSession) gw;
                String tid = "rdp-gw-" + UUID.randomUUID();
                effPort = sshGw.openEphemeralLocalForward(tid, host, port);
                effHost = "127.0.0.1";
                cleanupGw = () -> {
                    try { sshGw.stopTunnel(tid); } catch (Exception ignored) {}
                };
            }
            try {
                boolean allowRsaRetry = Boolean.TRUE.equals(params.opt("allowRsaRetry"));
                return rdpProxy.issueTicket(effHost, effPort, trustedFp, allowRsaRetry, timeoutMs, cleanupGw)
                        .put("resolvedSecret", resolvedSecret)
                        .put("viaSshGateway", !sshSessionId.isEmpty());
            } catch (Exception e) {
                if (cleanupGw != null) cleanupGw.run();
                throw e;
            }
        }
        if (method.equals("rdpCloseProxySession")) {
            rdpProxy.closeSession(params.optString("sessionId", ""));
            return new JSONObject().put("closed", true);
        }
        if (method.equals("saveBinaryFile")) {
            String name = RemoteFiles.filename(params.optString("defaultName", "remote-file.bin"));
            byte[] bytes = java.util.Base64.getDecoder().decode(params.optString("base64", ""));
            boolean saved = files.download(name, out -> out.write(bytes));
            return saved ? new JSONObject().put("path", name).put("size", bytes.length) : null;
        }
        if (method.equals("connect")) {
            String id = UUID.randomUUID().toString();
            String protocol = params.optString("protocol", "ssh");
            TerminalSession session;
            switch (protocol) {
                case "ssh":
                    String resolvedSecret = params.optString("secret", "");
                    if (resolvedSecret.isEmpty() && params.optBoolean("useSavedSecret", false)) {
                        String stored = vault.get(params.optString("profileId", ""));
                        if (stored != null) resolvedSecret = stored;
                    }
                    session = new SshSession(params, resolvedSecret, keys, files);
                    break;
                case "telnet":
                    session = ConsoleSession.telnet(params.getString("host"), params.getInt("port"));
                    break;
                case "serial": case "bluetooth":
                    session = devices.open(protocol, params.getString("host"), params.optInt("baud", 9600));
                    break;
                default: throw new IOException("不支持的连接协议");
            }
            synchronized (this) {
                if (closed) {
                    session.close();
                    throw new IOException("客户端已关闭");
                }
                sessions.put(id, session);
            }
            return new JSONObject().put("session", id);
        }
        String id = params.getString("session");
        TerminalSession session = sessions.get(id);
        if (session == null) throw new IOException("连接已关闭");
        switch (method) {
            case "close":
                sessions.remove(id);
                session.close();
                break;
            case "shell":
                session.start(dimension(params, "cols", 80), dimension(params, "rows", 24),
                        (event, data) -> {
                            try {
                                events.accept(new JSONObject().put("event", event)
                                        .put("session", id).put("data", data));
                            } catch (JSONException impossible) {
                                throw new AssertionError(impossible);
                            }
                        });
                break;
            case "resize":
                session.resize(dimension(params, "cols", 80), dimension(params, "rows", 24));
                break;
            case "write": session.write(params.getString("data")); break;
            case "closeShell": session.stop(); break;
            default:
                if (!(session instanceof SshSession)) throw new IOException("此操作仅适用于 SSH");
                return ssh(method, params, (SshSession) session);
        }
        return null;
    }

    private Object ssh(String method, JSONObject params, SshSession ssh) throws Exception {
        switch (method) {
            case "exec":
                return ssh.exec(params.getString("command"),
                        Math.max(100, Math.min(600000, params.optInt("timeoutMs", 60000))));
            case "tunnel": ssh.tunnel(params); break;
            case "stopTunnel": ssh.stopTunnel(params.getString("id")); break;
            case "upload":
                String conflict = params.optString("conflict", "error");
                try (InputStream source = files.upload(params.getString("localPath"))) {
                    ssh.sftp(channel -> {
                        RemoteFiles.upload(channel, params.getString("remotePath"), source, conflict);
                        return null;
                    });
                }
                break;
            case "download":
                String remote = RemoteFiles.valid(params.getString("remotePath"));
                String name = RemoteFiles.filename(remote.substring(remote.lastIndexOf('/') + 1));
                return files.download(name, destination -> ssh.sftp(channel -> {
                    channel.get(RemoteFiles.quote(remote), destination);
                    return null;
                }));
            case "list": case "mkdir": case "rename": case "remove":
                String path = RemoteFiles.valid(params.getString("path"));
                return ssh.sftp(channel -> {
                    switch (method) {
                        case "list": return RemoteFiles.list(channel, path);
                        case "mkdir": channel.mkdir(path); break;
                        case "rename": RemoteFiles.rename(channel, path, params.getString("to")); break;
                        case "remove":
                            if (params.optBoolean("isDir")) channel.rmdir(RemoteFiles.quote(path));
                            else channel.rm(RemoteFiles.quote(path));
                            break;
                    }
                    return null;
                });
            default: throw new IOException("不支持的操作");
        }
        return null;
    }

    @Override public synchronized void close() {
        closed = true;
        rdpProxy.close();
        for (TerminalSession session : sessions.values()) session.close();
        sessions.clear();
    }
}
