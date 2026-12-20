package cn.wyl.ops;

import com.jcraft.jsch.ChannelExec;
import com.jcraft.jsch.ChannelSftp;
import com.jcraft.jsch.ChannelShell;
import com.jcraft.jsch.JSch;
import com.jcraft.jsch.JSchChangedHostKeyException;
import com.jcraft.jsch.JSchUnknownHostKeyException;
import com.jcraft.jsch.Session;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;

import static java.nio.charset.StandardCharsets.UTF_8;

final class SshSession implements TerminalSession {
    private static final int MAX_JUMP_HOPS = 8;
    private final int connectTimeoutMs;
    private final Session ssh;
    private final List<Session> jumpSessions = new ArrayList<>();
    private final Map<String, AutoCloseable> tunnels = new HashMap<>();
    private ChannelShell shell;
    private OutputStream stdin;

    private static final class Hop {
        final String user;
        final String host;
        final int port;
        Hop(String user, String host, int port) {
            this.user = user;
            this.host = host;
            this.port = port;
        }
    }

    private static int clampInt(int val, int min, int max) {
        return Math.max(min, Math.min(max, val));
    }

    private static void validateEndpoint(String host, int port, String user) throws IOException {
        if (host.isEmpty() || host.length() > 253 || !host.matches("[A-Za-z0-9_.:-]+")) {
            throw new IOException("请输入主机名或 IP 地址");
        }
        if (port < 1 || port > 65535) throw new IOException("无效的端口");
        if (user.isEmpty() || user.length() > 128 || user.indexOf(0) >= 0) {
            throw new IOException("请输入有效的用户名");
        }
    }

    private static String canonicalHostAddress(String host, int port) {
        return port == 22 ? host : "[" + host + "]:" + port;
    }

    static List<Hop> parseJumpChain(String rawJump, String defaultUser) throws IOException {
        List<Hop> hops = new ArrayList<>();
        if (rawJump == null || rawJump.trim().isEmpty()) return hops;
        String[] parts = rawJump.split(",");
        if (parts.length > MAX_JUMP_HOPS) {
            throw new IOException("跳板机级数过多（最多支持 " + MAX_JUMP_HOPS + " 跳）");
        }
        for (String rawPart : parts) {
            String spec = rawPart.trim();
            if (spec.isEmpty()) continue;
            String hopUser = defaultUser;
            String hostPort = spec;
            int atIdx = spec.lastIndexOf('@');
            if (atIdx >= 0) {
                hopUser = spec.substring(0, atIdx).trim();
                hostPort = spec.substring(atIdx + 1).trim();
            }
            String hopHost;
            int hopPort = 22;
            if (hostPort.startsWith("[")) {
                int closeBracket = hostPort.indexOf(']');
                if (closeBracket < 0) throw new IOException("无效的跳板机地址格式：" + spec);
                hopHost = hostPort.substring(1, closeBracket);
                String rest = hostPort.substring(closeBracket + 1);
                if (rest.startsWith(":")) {
                    try {
                        hopPort = Integer.parseInt(rest.substring(1));
                    } catch (NumberFormatException e) {
                        throw new IOException("无效的跳板机端口：" + spec);
                    }
                } else if (!rest.isEmpty()) {
                    throw new IOException("无效的跳板机地址格式：" + spec);
                }
            } else {
                int colon = hostPort.lastIndexOf(':');
                if (colon > 0 && hostPort.indexOf(':') == colon) {
                    hopHost = hostPort.substring(0, colon);
                    try {
                        hopPort = Integer.parseInt(hostPort.substring(colon + 1));
                    } catch (NumberFormatException e) {
                        throw new IOException("无效的跳板机端口：" + spec);
                    }
                } else {
                    hopHost = hostPort;
                }
            }
            validateEndpoint(hopHost, hopPort, hopUser);
            hops.add(new Hop(hopUser, hopHost, hopPort));
        }
        return hops;
    }

    private static void configureAuth(Session session, String auth, String secret) throws IOException {
        switch (auth) {
            case "password":
                if (secret.isEmpty()) throw new IOException("请输入密码");
                session.setConfig("PreferredAuthentications", "password");
                session.setPassword(secret);
                break;
            case "key":
                session.setConfig("PreferredAuthentications", "publickey");
                break;
            default:
                throw new IOException("无效的认证方式");
        }
    }

    SshSession(JSONObject profile, String secret, HostKeys knownHosts, Client.Files files) throws Exception {
        String host = profile.getString("host");
        String user = profile.getString("username");
        int port = profile.getInt("port");
        validateEndpoint(host, port, user);

        int timeoutSec = clampInt(profile.optInt("connectTimeoutSec", 15), 5, 120);
        int heartbeatIntervalSec = clampInt(profile.optInt("heartbeatIntervalSec", 30), 10, 300);
        int heartbeatMaxMisses = clampInt(profile.optInt("heartbeatMaxMisses", 3), 1, 10);
        this.connectTimeoutMs = timeoutSec * 1000;

        String auth = profile.getString("auth");
        String jumpRaw = profile.optString("jump", "").trim();
        List<Hop> chain = parseJumpChain(jumpRaw, user);
        chain.add(new Hop(user, host, port));

        JSch jsch = new JSch();
        Session targetSession = null;
        try {
            if ("key".equals(auth)) {
                byte[] key = files.key(profile.getString("keyPath"));
                byte[] pass = secret.getBytes(UTF_8);
                try {
                    jsch.addIdentity("wyl-ops", key, null, pass.length == 0 ? null : pass);
                } finally {
                    Arrays.fill(key, (byte) 0);
                    Arrays.fill(pass, (byte) 0);
                }
            } else if (!"password".equals(auth)) {
                throw new IOException("无效的认证方式");
            }

            Session prevSession = null;
            int forwardedLocalPort = -1;
            for (int i = 0; i < chain.size(); i++) {
                Hop cur = chain.get(i);
                boolean isFinal = (i == chain.size() - 1);
                String connectHost = prevSession == null ? cur.host : "127.0.0.1";
                int connectPort = prevSession == null ? cur.port : forwardedLocalPort;

                Session s = jsch.getSession(cur.user, connectHost, connectPort);
                if (prevSession != null) {
                    // Verify and pin the REAL hop/target host key, never 127.0.0.1:<ephemeralPort>
                    s.setHostKeyAlias(canonicalHostAddress(cur.host, cur.port));
                }
                s.setHostKeyRepository(knownHosts);
                s.setConfig("StrictHostKeyChecking", "yes");
                s.setServerAliveInterval(heartbeatIntervalSec * 1000);
                s.setServerAliveCountMax(heartbeatMaxMisses);
                configureAuth(s, auth, secret);

                try {
                    s.connect(this.connectTimeoutMs);
                } catch (JSchUnknownHostKeyException | JSchChangedHostKeyException hostKeyFailure) {
                    s.disconnect();
                    throw hostKeyFailure;
                } catch (Exception hopFailure) {
                    s.disconnect();
                    if (!isFinal) {
                        throw new IOException("跳板机第 " + (i + 1) + " 跳 (" + cur.host + ":" + cur.port + ") 连接失败：" + hopFailure.getMessage(), hopFailure);
                    }
                    throw hopFailure;
                }

                if (!isFinal) {
                    jumpSessions.add(s);
                    Hop next = chain.get(i + 1);
                    forwardedLocalPort = s.setPortForwardingL("127.0.0.1", 0, next.host, next.port);
                    prevSession = s;
                } else {
                    targetSession = s;
                }
            }
            this.ssh = targetSession;
        } catch (Exception failure) {
            if (targetSession != null) targetSession.disconnect();
            for (int i = jumpSessions.size() - 1; i >= 0; i--) {
                jumpSessions.get(i).disconnect();
            }
            jumpSessions.clear();
            throw failure;
        } finally {
            jsch.removeAllIdentity();
        }
    }

    JSONObject exec(String command, int timeoutMs) throws Exception {
        if (command.trim().isEmpty() || command.indexOf(0) >= 0) throw new IOException("请输入有效的命令");
        ChannelExec channel = (ChannelExec) ssh.openChannel("exec");
        try {
            Capture out = new Capture(4 * 1024 * 1024);
            Capture err = new Capture(65536);
            channel.setCommand(command);
            channel.setOutputStream(out);
            channel.setErrStream(err);
            channel.setInputStream(new ByteArrayInputStream(new byte[0]));
            channel.connect(this.connectTimeoutMs);
            long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
            while (!channel.isClosed() && !out.full && !err.full) {
                if (System.nanoTime() > deadline) throw new IOException("远程命令执行超时");
                Thread.sleep(30);
            }
            if (out.full || err.full) throw new IOException("命令输出过大，请缩小查询范围或使用终端");
            if (channel.getExitStatus() < 0) throw new IOException("SSH 命令通道已断开");
            return new JSONObject().put("stdout", out.toString("UTF-8"))
                    .put("stderr", err.toString("UTF-8")).put("code", channel.getExitStatus());
        } finally {
            channel.disconnect();
        }
    }

    private static final class Capture extends ByteArrayOutputStream {
        private final int limit;
        volatile boolean full;
        Capture(int limit) { this.limit = limit; }
        @Override public synchronized void write(byte[] buf, int off, int len) {
            if (len > limit - size()) full = true;
            else super.write(buf, off, len);
        }
    }

    @Override public synchronized void start(int cols, int rows, BiConsumer<String, String> event) throws Exception {
        stop();
        ChannelShell channel = (ChannelShell) ssh.openChannel("shell");
        try {
            channel.setPtyType("xterm-256color", cols, rows, 0, 0);
            InputStreamReader reader = new InputStreamReader(channel.getInputStream(), UTF_8);
            stdin = channel.getOutputStream();
            channel.connect(this.connectTimeoutMs);
            shell = channel;
            new Thread(() -> read(channel, reader, event), "terminal-output").start();
        } catch (Exception failure) {
            channel.disconnect();
            throw failure;
        }
    }

    private void read(ChannelShell channel, InputStreamReader reader, BiConsumer<String, String> event) {
        String detail = "";
        try (InputStreamReader source = reader) {
            char[] buf = new char[8192];
            for (int count; (count = source.read(buf)) != -1;) {
                synchronized (this) {
                    if (channel != shell) return;
                    event.accept("data", new String(buf, 0, count));
                }
            }
        } catch (IOException e) {
            detail = "终端连接已断开";
        } finally {
            synchronized (this) {
                if (shell == channel) {
                    stop();
                    event.accept("exit", detail);
                }
            }
        }
    }

    @Override public synchronized void write(String data) throws IOException {
        if (stdin == null) throw new IOException("请先打开终端");
        stdin.write(data.getBytes(UTF_8));
        stdin.flush();
    }

    @Override public synchronized void resize(int cols, int rows) {
        if (shell != null) shell.setPtySize(cols, rows, 0, 0);
    }

    @Override public synchronized void stop() {
        if (shell != null) shell.disconnect();
        shell = null;
        stdin = null;
    }

    interface Operation<T> { T run(ChannelSftp sftp) throws Exception; }

    <T> T sftp(Operation<T> operation) throws Exception {
        ChannelSftp channel = (ChannelSftp) ssh.openChannel("sftp");
        try {
            channel.connect(this.connectTimeoutMs);
            return operation.run(channel);
        } finally {
            channel.disconnect();
        }
    }

    private static int port(JSONObject params, String key) throws Exception {
        int value = params.getInt(key);
        if (value < 1 || value > 65535) throw new IOException("无效的端口");
        return value;
    }

    synchronized void tunnel(JSONObject params) throws Exception {
        String id = params.getString("id");
        int port = port(params, "port");
        if (tunnels.containsKey(id)) throw new IOException("隧道已存在");
        if (!ssh.isConnected()) throw new IOException("SSH 连接已断开");
        String kind = params.getString("kind");
        if ("dynamic".equals(kind)) {
            tunnels.put(id, new DynamicForward(ssh, port));
            return;
        }
        String host = params.getString("host");
        if (host.length() > 253 || !host.matches("[a-zA-Z0-9_.:-]+")) throw new IOException("无效的目标地址");
        int target = port(params, "targetPort");
        if ("local".equals(kind)) {
            ssh.setPortForwardingL("127.0.0.1", port, host, target, null, this.connectTimeoutMs);
            tunnels.put(id, () -> ssh.delPortForwardingL("127.0.0.1", port));
        } else if ("remote".equals(kind)) {
            ssh.setPortForwardingR("127.0.0.1", port, host, target);
            tunnels.put(id, () -> ssh.delPortForwardingR("127.0.0.1", port));
        } else {
            throw new IOException("不支持的转发类型");
        }
    }

    synchronized int openEphemeralLocalForward(String id, String host, int targetPort) throws Exception {
        if (!ssh.isConnected()) throw new IOException("所选 SSH 网关会话已断开，请重新连接");
        if (host == null || host.length() > 253 || !host.matches("[a-zA-Z0-9_.:-]+")) throw new IOException("无效的 RDP 目标地址");
        if (targetPort < 1 || targetPort > 65535) throw new IOException("无效的 RDP 端口");
        int boundPort = ssh.setPortForwardingL("127.0.0.1", 0, host, targetPort, null, this.connectTimeoutMs);
        tunnels.put(id, () -> {
            try { ssh.delPortForwardingL("127.0.0.1", boundPort); } catch (Exception ignored) {}
        });
        return boundPort;
    }

    synchronized void stopTunnel(String id) throws Exception {
        AutoCloseable tunnel = tunnels.get(id);
        if (tunnel != null) tunnel.close();
        tunnels.remove(id);
    }

    @Override public synchronized void close() {
        stop();
        // JSch tears down all of its own forwardings on disconnect.
        for (AutoCloseable tunnel : tunnels.values()) {
            if (tunnel instanceof DynamicForward) ((DynamicForward) tunnel).close();
        }
        tunnels.clear();
        ssh.disconnect();
        for (int i = jumpSessions.size() - 1; i >= 0; i--) {
            jumpSessions.get(i).disconnect();
        }
        jumpSessions.clear();
    }
}
