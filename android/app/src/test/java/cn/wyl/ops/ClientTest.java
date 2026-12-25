package cn.wyl.ops;

import com.jcraft.jsch.JSchChangedHostKeyException;
import com.jcraft.jsch.JSchUnknownHostKeyException;

import org.apache.sshd.common.config.keys.writer.openssh.OpenSSHKeyEncryptionContext;
import org.apache.sshd.common.config.keys.writer.openssh.OpenSSHKeyPairResourceWriter;
import org.apache.sshd.common.file.virtualfs.VirtualFileSystemFactory;
import org.apache.sshd.common.keyprovider.KeyPairProvider;
import org.apache.sshd.server.SshServer;
import org.apache.sshd.server.command.AbstractCommandSupport;
import org.apache.sshd.server.forward.AcceptAllForwardingFilter;
import org.apache.sshd.sftp.server.SftpSubsystemFactory;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.Assert.*;

public class ClientTest implements HostKeys.Store, Client.Files {
    @Rule public TemporaryFolder home = new TemporaryFolder();
    @Rule public TemporaryFolder local = new TemporaryFolder();
    private static final String HOST = "127.0.0.1";
    private final String secret = UUID.randomUUID().toString();
    private final SshServer server = SshServer.setUpDefaultServer();
    private final Client client = new Client(new HostKeys(this), this, null);
    private final LinkedBlockingQueue<JSONObject> events = new LinkedBlockingQueue<>();
    private final ByteArrayOutputStream key = new ByteArrayOutputStream();
    private final ByteArrayOutputStream downloaded = new ByteArrayOutputStream();
    private final AtomicInteger authCount = new AtomicInteger();
    private final JSONObject request = new JSONObject();
    private String trusted;
    private boolean approve = true;

    @Before public void start() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(256);
        KeyPair identity = generator.generateKeyPair();
        OpenSSHKeyEncryptionContext encryption = new OpenSSHKeyEncryptionContext();
        encryption.setPassword(secret);
        encryption.setKdfRounds(4);
        encryption.setCipherType("256");
        OpenSSHKeyPairResourceWriter.INSTANCE.writePrivateKey(identity, "test", encryption, key);
        server.setHost(HOST);
        server.setPort(0);
        server.setKeyPairProvider(KeyPairProvider.wrap(generator.generateKeyPair()));
        server.setPasswordAuthenticator((user, password, session) -> {
            authCount.incrementAndGet();
            return secret.equals(password);
        });
        server.setPublickeyAuthenticator((user, pub, session) -> org.apache.sshd.common.config.keys.KeyUtils.compareKeys(identity.getPublic(), pub));
        server.setFileSystemFactory(new VirtualFileSystemFactory(home.getRoot().toPath()));
        server.setSubsystemFactories(List.of(new SftpSubsystemFactory()));
        server.setForwardingFilter(AcceptAllForwardingFilter.INSTANCE);
        server.setCommandFactory((channel, command) -> new Echo(command));
        server.setShellFactory(channel -> new Echo("shell"));
        server.start();
        request.put("host", HOST).put("port", server.getPort()).put("username", "test")
                .put("auth", "password").put("secret", secret);
    }

    @After public void stop() throws Exception {
        client.close();
        server.stop(true);
    }

    @Override public String read(String address) { return trusted; }
    @Override public boolean approve(String address, String fingerprint) {
        if (approve) trusted = fingerprint;
        return approve;
    }
    @Override public byte[] key(String path) { return key.toByteArray(); }
    @Override public JSONObject pickFile(boolean inspect) { throw new AssertionError(); }
    @Override public File cacheDir() { return local.getRoot(); }
    @Override public TransferDirectory pickTransferDirectory(boolean write) throws Exception {
        return new TestDirectory(local.getRoot().toPath(), write);
    }

    private static final class TestDirectory extends TransferDirectory {
        TestDirectory(Path root, boolean writable) throws IOException { super(entry(root), writable); }

        static Entry entry(Path path) throws IOException {
            String type = Files.isSymbolicLink(path) ? "link" : Files.isDirectory(path) ? "dir" : "file";
            return new Entry(path.toString(), path.getFileName().toString(), type, Files.size(path),
                    Files.getLastModifiedTime(path).toMillis() / 1000);
        }

        @Override List<Entry> children(Entry parent) throws Exception {
            List<Entry> result = new ArrayList<>();
            try (var stream = Files.newDirectoryStream(Path.of(parent.id))) {
                for (Path child : stream) result.add(entry(child));
            }
            return result;
        }

        @Override Entry create(Entry parent, String name, boolean directory) throws Exception {
            Path child = Path.of(parent.id, name);
            return entry(directory ? Files.createDirectory(child) : Files.createFile(child));
        }

        @Override Entry rename(Entry item, String name) throws Exception {
            Path before = Path.of(item.id);
            return entry(Files.move(before, before.resolveSibling(name)));
        }

        @Override void delete(Entry item) throws Exception { Files.delete(Path.of(item.id)); }
        @Override InputStream openRead(Entry item) throws Exception { return Files.newInputStream(Path.of(item.id)); }
        @Override OutputStream openWrite(Entry item) throws Exception { return Files.newOutputStream(Path.of(item.id)); }
    }
    @Override public InputStream upload(String path) { return new ByteArrayInputStream("数据".getBytes(UTF_8)); }
    @Override public boolean download(String name, Client.Download action) throws Exception {
        action.transfer(downloaded);
        return true;
    }

    private Object invoke(String method) throws Exception {
        return client.invoke(method, request, events::add);
    }

    private void connect() throws Exception {
        request.put("session", ((JSONObject) invoke("connect")).getString("session"));
    }

    @Test(timeout = 30000) public void trustBeforeAuthenticationAndEncryptedKey() throws Exception {
        approve = false;
        assertThrows(JSchUnknownHostKeyException.class, this::connect);
        assertEquals(0, authCount.get());
        approve = true;
        connect();
        assertTrue(trusted.matches("SHA256:[A-Za-z0-9+/]{43}"));
        assertEquals(1, authCount.get());
        invoke("close");
        request.put("auth", "key").put("keyPath", "test");
        approve = false;
        connect();
        invoke("close");
        // Verify opt-in encrypted vault save + useSavedSecret password login
        client.invoke("secretSave", new JSONObject().put("profileId", "p-saved").put("secret", secret), events::add);
        assertEquals(1, ((JSONObject) client.invoke("secretStatus", new JSONObject(), events::add)).getInt("count"));
        JSONObject savedConn = (JSONObject) client.invoke("connect",
                new JSONObject().put("host", HOST).put("port", server.getPort()).put("username", "test")
                        .put("auth", "password").put("profileId", "p-saved").put("useSavedSecret", true),
                events::add);
        client.invoke("close", new JSONObject().put("session", savedConn.getString("session")), events::add);
        client.invoke("secretDelete", new JSONObject().put("profileId", "p-saved"), events::add);
        assertEquals(0, ((JSONObject) client.invoke("secretStatus", new JSONObject(), events::add)).getInt("count"));
        trusted = "changed";
        approve = true;
        assertThrows(JSchChangedHostKeyException.class, this::connect);
        assertEquals("changed", trusted);
    }

    @Test(timeout = 30000) public void commandShellAndSftp() throws Exception {
        connect();
        request.put("command", "hello");
        JSONObject result = (JSONObject) invoke("exec");
        assertEquals(3, result.getInt("code"));
        assertEquals("hello", result.getString("stdout"));
        invoke("shell");
        request.put("data", "ok");
        invoke("write");
        assertEquals("ok", events.poll(3, TimeUnit.SECONDS).getString("data"));
        assertEquals("exit", events.poll(3, TimeUnit.SECONDS).getString("event"));
        request.put("path", "/files");
        invoke("mkdir");
        request.put("localPath", "sample").put("remotePath", "/files/a*.txt");
        invoke("upload");
        assertThrows(IOException.class, () -> invoke("upload"));
        assertEquals(true, invoke("download"));
        assertEquals("数据", downloaded.toString("UTF-8"));
        request.put("path", "/files/a*.txt").put("to", "/files/b?.txt");
        invoke("rename");
        request.put("remotePath", "/files/b1.txt");
        invoke("upload");
        request.put("path", "/files/b?.txt");
        invoke("remove");
        request.put("path", "/files");
        assertEquals("b1.txt", ((JSONObject) invoke("list")).getJSONArray("entries")
                .getJSONObject(0).getString("name"));
    }

    @Test(timeout = 30000) public void scopedDirectoryAndSftpTransfers() throws Exception {
        connect();
        String root = ((JSONObject) invoke("pickTransferDirectory")).getString("path");
        assertFalse(root.contains("/"));
        request.put("root", root).put("path", "子目录");
        assertThrows(IOException.class, () -> invoke("directoryMkdir"));
        invoke("directoryRelease");
        assertThrows(IOException.class, () -> invoke("directoryList"));
        request.put("write", true);
        root = ((JSONObject) invoke("pickTransferDirectory")).getString("path");
        request.put("root", root).put("path", "子目录");
        invoke("directoryMkdir");
        request.put("path", "");
        JSONObject child = ((JSONObject) invoke("directoryList")).getJSONArray("entries").getJSONObject(0);
        assertEquals("子目录", child.getString("name"));
        assertEquals("dir", child.getString("type"));
        for (String path : List.of(".", "..", "../other", "/a", "a/../b", "a//b", "a/", "a\\b", "a\0b", "C:/a")) {
            request.put("path", path);
            assertThrows(IOException.class, () -> invoke("directoryList"));
        }
        Path localChild = local.getRoot().toPath().resolve("子目录");
        Path data = localChild.resolve("数据.txt");
        Files.write(data, "hello".getBytes(UTF_8));
        home.newFolder("remote");
        request.put("path", "子目录/数据.txt").put("remotePath", "/remote/测试*.txt");
        invoke("directoryUpload");
        assertThrows(IOException.class, () -> invoke("directoryUpload"));
        assertThrows(IOException.class, () -> invoke("directoryDownload"));
        request.put("conflict", "overwrite");
        Files.write(data, "other".getBytes(UTF_8));
        invoke("directoryDownload");
        assertEquals("hello", new String(Files.readAllBytes(data), UTF_8));
        Files.delete(data);
        request.put("conflict", "error");
        invoke("directoryDownload");
        assertEquals("hello", new String(Files.readAllBytes(data), UTF_8));
        request.put("conflict", "overwrite");
        invoke("directoryUpload");
        request.put("path", "子目录");
        assertThrows(IOException.class, () -> invoke("directoryUpload"));
        assertThrows(IOException.class, () -> invoke("directoryDownload"));
        request.put("path", "子目录/数据.txt").put("remotePath", "/remote");
        assertThrows(IOException.class, () -> invoke("directoryUpload"));
        assertThrows(IOException.class, () -> invoke("directoryDownload"));
        assertEquals("hello", new String(Files.readAllBytes(data), UTF_8));
        assertArrayEquals(new String[]{"数据.txt"}, localChild.toFile().list());
        request.put("remotePath", "/remote/../escape");
        assertThrows(IOException.class, () -> invoke("directoryUpload"));
        Files.createSymbolicLink(localChild.resolve("link"), data);
        request.put("path", "子目录/link").put("remotePath", "/remote/link");
        assertThrows(IOException.class, () -> invoke("directoryUpload"));
        assertThrows(IOException.class, () -> invoke("directoryDownload"));
        request.put("sourceSession", request.getString("session"));
        connect();
        request.put("targetSession", request.getString("session")).put("sourcePath", "/remote/测试*.txt")
                .put("targetPath", "/remote/copied.txt").put("conflict", "error");
        invoke("directoryRelay");
        assertEquals("hello", new String(Files.readAllBytes(home.getRoot().toPath().resolve("remote/copied.txt")), UTF_8));
        assertThrows(IOException.class, () -> invoke("directoryRelay"));
        assertArrayEquals(new String[]{"子目录"}, local.getRoot().list());
    }

    @Test public void directoryReadOnlyGrantAndFailedWrites() throws Exception {
        Path input = local.newFile("input").toPath();
        Files.write(input, "original".getBytes(UTF_8));
        TransferDirectory source = pickTransferDirectory(false);
        assertEquals(1, source.list("").getJSONArray("entries").length());
        try (InputStream in = source.read("input")) {
            assertArrayEquals("original".getBytes(UTF_8), in.readAllBytes());
        }
        assertThrows(IOException.class, () -> source.write("input", true, out -> out.write(0)));
        TransferDirectory target = pickTransferDirectory(true);
        for (String name : List.of("input", "new")) {
            assertThrows(IOException.class, () -> target.write(name, true, out -> {
                out.write(0);
                throw new IOException("interrupted");
            }));
        }
        assertArrayEquals("original".getBytes(UTF_8), Files.readAllBytes(input));
        assertArrayEquals(new String[]{"input"}, local.getRoot().list());
    }

    @Test(timeout = 15000) public void telnetNegotiationAndShell() throws Exception {
        try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getByName(HOST))) {
            request.put("protocol", "telnet").put("port", socket.getLocalPort());
            connect();
            try (Socket server = socket.accept()) {
                server.setSoTimeout(3000);
                invoke("shell");
                server.getOutputStream().write(new byte[]{-1, -5, 1}); // WILL ECHO
                assertArrayEquals(new byte[]{-1, -3, 1}, server.getInputStream().readNBytes(3));
                request.put("data", "ok");
                invoke("write");
                assertArrayEquals("ok".getBytes(UTF_8), server.getInputStream().readNBytes(2));
                server.getOutputStream().write(65);
                assertEquals("A", events.poll(3, TimeUnit.SECONDS).getString("data"));
                assertThrows(IOException.class, () -> invoke("exec"));
                invoke("close");
            }
        }
    }

    @Test(timeout = 30000) public void loopbackTunnels() throws Exception {
        connect();
        InetAddress loopback = InetAddress.getByName(HOST);
        for (String kind : List.of("local", "remote", "dynamic")) {
            try (ServerSocket destination = new ServerSocket(0, 1, loopback)) {
                int port;
                try (ServerSocket reservation = new ServerSocket(0, 1, loopback)) {
                    port = reservation.getLocalPort();
                }
                int target = destination.getLocalPort();
                request.put("id", kind).put("kind", kind).put("port", port).put("targetPort", target);
                invoke("tunnel");
                try (Socket socket = new Socket(HOST, port)) {
                    socket.setSoTimeout(5000);
                    if ("dynamic".equals(kind)) {
                        socket.getOutputStream().write(new byte[]{5, 1, 0});
                        assertArrayEquals(new byte[]{5, 0}, socket.getInputStream().readNBytes(2));
                        socket.getOutputStream().write(new byte[]{5, 1, 0, 1, 127, 0, 0, 1,
                                (byte) (target >> 8), (byte) target});
                        assertEquals(0, socket.getInputStream().readNBytes(10)[1]);
                    }
                    destination.setSoTimeout(5000);
                    try (Socket peer = destination.accept()) {
                        peer.setSoTimeout(5000);
                        socket.getOutputStream().write(65);
                        assertEquals(65, peer.getInputStream().read());
                        peer.getOutputStream().write(66);
                        assertEquals(66, socket.getInputStream().read());
                    }
                }
                invoke("stopTunnel");
            }
        }
    }

    @Test(timeout = 15000) public void localDiagnosticsTcpAndDns() throws Exception {
        try (ServerSocket open = new ServerSocket(0, 1, InetAddress.getByName(HOST))) {
            JSONObject okRes = (JSONObject) client.invoke("diagTcp",
                    new JSONObject().put("host", HOST).put("port", open.getLocalPort()).put("timeoutMs", 2000),
                    events::add);
            assertTrue(okRes.getBoolean("ok"));
            assertEquals("connected", okRes.getString("status"));
        }
        int closedPort;
        try (ServerSocket tmp = new ServerSocket(0, 1, InetAddress.getByName(HOST))) {
            closedPort = tmp.getLocalPort();
        }
        JSONObject refRes = (JSONObject) client.invoke("diagTcp",
                new JSONObject().put("host", HOST).put("port", closedPort).put("timeoutMs", 2000),
                events::add);
        assertFalse(refRes.getBoolean("ok"));
        assertEquals("refused", refRes.getString("status"));

        JSONObject dnsRes = (JSONObject) client.invoke("diagDns",
                new JSONObject().put("domain", "localhost").put("recordType", "A"),
                events::add);
        assertEquals("DNS", dnsRes.getString("protocol"));
        assertEquals("resolved", dnsRes.getJSONArray("records").getJSONObject(0).getString("status"));

        try (ServerSocket httpSrv = new ServerSocket(0, 1, InetAddress.getByName(HOST))) {
            Thread responder = new Thread(() -> {
                try (Socket s = httpSrv.accept()) {
                    s.setSoTimeout(2000);
                    s.getInputStream().read(new byte[512]);
                    String resp = "HTTP/1.1 200 OK\r\nContent-Length: 15\r\nConnection: close\r\n\r\n{\"status\":\"UP\"}";
                    s.getOutputStream().write(resp.getBytes(UTF_8));
                    s.getOutputStream().flush();
                } catch (IOException ignored) {
                }
            });
            responder.start();
            JSONObject httpRes = (JSONObject) client.invoke("diagHttp",
                    new JSONObject().put("url", "http://" + HOST + ":" + httpSrv.getLocalPort() + "/health"),
                    events::add);
            responder.join(3000);
            assertEquals(200, httpRes.getInt("statusCode"));
            assertTrue(httpRes.getString("bodySnippet").contains("\"UP\""));
        }
    }

    @Test(timeout = 30000) public void proxyJumpMultiHopWithPerHopHostKeys() throws Exception {
        // Start a second embedded SSH server acting as bastion jump host
        KeyPairGenerator gen = KeyPairGenerator.getInstance("EC");
        gen.initialize(256);
        SshServer bastion = SshServer.setUpDefaultServer();
        bastion.setHost(HOST);
        bastion.setPort(0);
        bastion.setKeyPairProvider(KeyPairProvider.wrap(gen.generateKeyPair()));
        bastion.setPasswordAuthenticator((u, p, s) -> secret.equals(p));
        bastion.setForwardingFilter(AcceptAllForwardingFilter.INSTANCE);
        bastion.start();

        Map<String, String> perHostPins = new HashMap<>();
        Client jumpClient = new Client(new HostKeys(new HostKeys.Store() {
            @Override public String read(String address) { return perHostPins.get(address); }
            @Override public boolean approve(String address, String fingerprint) {
                perHostPins.put(address, fingerprint);
                return true;
            }
        }), this, null);

        try {
            JSONObject jumpReq = new JSONObject()
                    .put("host", HOST)
                    .put("port", server.getPort())
                    .put("username", "test")
                    .put("auth", "password")
                    .put("secret", secret)
                    .put("jump", "test@" + HOST + ":" + bastion.getPort())
                    .put("connectTimeoutSec", 10)
                    .put("heartbeatIntervalSec", 20)
                    .put("heartbeatMaxMisses", 2);
            JSONObject conn = (JSONObject) jumpClient.invoke("connect", jumpReq, events::add);
            String sid = conn.getString("session");

            // Both bastion and target host keys must be independently pinned under their real addresses
            String bastionAddr = "[" + HOST + "]:" + bastion.getPort();
            String targetAddr = "[" + HOST + "]:" + server.getPort();
            assertTrue("bastion key pinned", perHostPins.containsKey(bastionAddr));
            assertTrue("target key pinned", perHostPins.containsKey(targetAddr));
            assertNotEquals("bastion and target have distinct keys", perHostPins.get(bastionAddr), perHostPins.get(targetAddr));

            // Execute command on target through bastion ProxyJump tunnel
            JSONObject execRes = (JSONObject) jumpClient.invoke("exec",
                    new JSONObject().put("session", sid).put("command", "via-bastion"), events::add);
            assertEquals(3, execRes.getInt("code"));
            assertEquals("via-bastion", execRes.getString("stdout"));

            jumpClient.invoke("close", new JSONObject().put("session", sid), events::add);
        } finally {
            jumpClient.close();
            bastion.stop(true);
        }
    }

    @Test(timeout = 20000) public void rdpProxyHandshakeCertPinAndSshGatewayRelay() throws Exception {
        rdpGatewayRelay(false);
    }

    @Test(timeout = 20000) public void rdpServer2019EncryptionOnlyLeaf() throws Exception {
        rdpGatewayRelay(true);
    }

    private void rdpGatewayRelay(boolean encryptionOnly) throws Exception {
        // 1. Generate ephemeral PKCS12 self-signed cert for loopback mock RDP TLS server
        java.io.File tmpDir = java.nio.file.Files.createTempDirectory("wyl-android-rdp-").toFile();
        java.io.File ksFile = new java.io.File(tmpDir, "rdp.p12");
        try {
            Process p = new ProcessBuilder(
                    System.getProperty("java.home") + "/bin/keytool",
                    "-genkeypair", "-alias", "rdp", "-keyalg", "RSA", "-keysize", "2048",
                    "-storetype", "PKCS12", "-keystore", ksFile.getAbsolutePath(),
                    "-storepass", "changeit", "-keypass", "changeit",
                    "-dname", "CN=android-rdp-lab.local", "-validity", "30",
                    "-ext", encryptionOnly ? "KU:critical=keyEncipherment" : "EKU=serverAuth"
            ).redirectErrorStream(true).start();
            assertEquals("keytool exit 0", 0, p.waitFor());

            java.security.KeyStore ks = java.security.KeyStore.getInstance("PKCS12");
            try (java.io.FileInputStream fis = new java.io.FileInputStream(ksFile)) {
                ks.load(fis, "changeit".toCharArray());
            }
            javax.net.ssl.KeyManagerFactory kmf = javax.net.ssl.KeyManagerFactory.getInstance(
                    javax.net.ssl.KeyManagerFactory.getDefaultAlgorithm());
            kmf.init(ks, "changeit".toCharArray());
            javax.net.ssl.SSLContext srvSsl = javax.net.ssl.SSLContext.getInstance("TLS");
            srvSsl.init(kmf.getKeyManagers(), null, null);

            try (ServerSocket mockRdp = new ServerSocket(0, 8, InetAddress.getByName(HOST))) {
                int rdpPort = mockRdp.getLocalPort();
                AtomicInteger attempts = new AtomicInteger();
                AtomicInteger changeProtocolAt = new AtomicInteger(-1);
                AtomicInteger ecdheOnlyAt = new AtomicInteger(-1);
                Thread rdpLoop = new Thread(() -> {
                    while (!mockRdp.isClosed()) {
                        try {
                            Socket raw = mockRdp.accept();
                            int attempt = attempts.incrementAndGet();
                            new Thread(() -> {
                                try {
                                    raw.setSoTimeout(5000);
                                    byte[] req = new byte[19];
                                    int read = 0;
                                    while (read < 19) {
                                        int n = raw.getInputStream().read(req, read, 19 - read);
                                        if (n < 0) return;
                                        read += n;
                                    }
                                    // X.224 CC selecting PROTOCOL_HYBRID (0x02)
                                    byte[] cc = new byte[]{
                                            0x03, 0x00, 0x00, 0x13,
                                            0x0e, (byte) 0xd0, 0x00, 0x00, 0x12, 0x34, 0x00,
                                            0x02, 0x00, 0x08, 0x00, 0x02, 0x00, 0x00, 0x00
                                    };
                                    if (attempt == changeProtocolAt.get()) cc[15] = 1;
                                    raw.getOutputStream().write(cc);
                                    raw.getOutputStream().flush();
                                    try (javax.net.ssl.SSLSocket ssl = (javax.net.ssl.SSLSocket) srvSsl.getSocketFactory()
                                            .createSocket(raw, HOST, rdpPort, true)) {
                                        ssl.setUseClientMode(false);
                                        if (encryptionOnly) {
                                            ssl.setEnabledProtocols(new String[]{"TLSv1.2"});
                                            ssl.setEnabledCipherSuites(new String[]{
                                                    "TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384",
                                                    "TLS_RSA_WITH_AES_256_GCM_SHA384"});
                                            if (attempt == ecdheOnlyAt.get()) {
                                                ssl.setEnabledCipherSuites(new String[]{"TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384"});
                                            }
                                            javax.net.ssl.SSLParameters params = ssl.getSSLParameters();
                                            params.setUseCipherSuitesOrder(true);
                                            ssl.setSSLParameters(params);
                                        }
                                        ssl.startHandshake();
                                        byte[] buf = new byte[1024];
                                        int n = ssl.getInputStream().read(buf);
                                        if (n > 0) {
                                            byte[] prefix = "ANDROID-RDP-ECHO:".getBytes(UTF_8);
                                            ssl.getOutputStream().write(prefix);
                                            ssl.getOutputStream().write(buf, 0, n);
                                            ssl.getOutputStream().flush();
                                        }
                                    }
                                } catch (Exception ignored) {
                                } finally {
                                    try { raw.close(); } catch (IOException ignored) {}
                                }
                            }).start();
                        } catch (IOException ignored) {
                            break;
                        }
                    }
                });
                rdpLoop.setDaemon(true);
                rdpLoop.start();

                // 2. Probe RDP cert through SSH gateway (Client -> SshSession ephemeral local forward -> mockRdp)
                connect();
                String sshSid = request.getString("session");
                JSONObject certInfo = (JSONObject) client.invoke("rdpProbeCert",
                        new JSONObject().put("host", HOST).put("port", rdpPort).put("sshSessionId", sshSid),
                        events::add);
                String fp = certInfo.getString("fingerprint256");
                assertTrue("valid SHA-256 fingerprint", fp.matches("^[0-9A-F]{2}(:[0-9A-F]{2}){31}$"));
                assertTrue("subject matches", certInfo.getString("subject").contains("android-rdp-lab.local"));
                assertTrue("via SSH gateway flag", certInfo.getBoolean("viaSshGateway"));
                assertEquals(2, certInfo.getInt("selectedProtocol"));
                assertEquals(encryptionOnly, certInfo.getBoolean("rsaKeyExchange"));
                assertEquals(encryptionOnly ? 2 : 1, attempts.get());

                // 3. Create authenticated RDP proxy session via SSH gateway & verify WebSocket RDCleanPath + TLS echo
                JSONObject ticket = (JSONObject) client.invoke("rdpCreateProxySession",
                        new JSONObject()
                                .put("host", HOST)
                                .put("port", rdpPort)
                                .put("sshSessionId", sshSid)
                                .put("trustedFingerprint", fp)
                                .put("allowRsaRetry", certInfo.getBoolean("rsaKeyExchange")),
                        events::add);
                String proxyUrl = ticket.getString("proxyUrl");
                String authToken = ticket.getString("authToken");
                int proxyPort = Integer.parseInt(proxyUrl.substring(proxyUrl.lastIndexOf(':') + 1));

                byte[] sampleX224 = new byte[]{
                        0x03, 0x00, 0x00, 0x13, 0x0e, (byte) 0xe0, 0x00, 0x00, 0x00, 0x00, 0x00,
                        0x01, 0x00, 0x08, 0x00, 0x03, 0x00, 0x00, 0x00
                };
                // Build DER RDCleanPath Request
                byte[] destBytes = ticket.getString("destination").getBytes(UTF_8);
                byte[] tokBytes = authToken.getBytes(UTF_8);
                java.io.ByteArrayOutputStream reqBody = new java.io.ByteArrayOutputStream();
                reqBody.write(new byte[]{(byte) 0xa0, 0x04, 0x02, 0x02, 0x0d, 0x3e}); // [0] version 3390
                reqBody.write(new byte[]{(byte) 0xa2, (byte) (destBytes.length + 2), 0x0c, (byte) destBytes.length});
                reqBody.write(destBytes);
                reqBody.write(new byte[]{(byte) 0xa3, (byte) (tokBytes.length + 2), 0x0c, (byte) tokBytes.length});
                reqBody.write(tokBytes);
                reqBody.write(new byte[]{(byte) 0xa6, (byte) (sampleX224.length + 2), 0x04, (byte) sampleX224.length});
                reqBody.write(sampleX224);
                byte[] bodyArr = reqBody.toByteArray();
                java.io.ByteArrayOutputStream reqDer = new java.io.ByteArrayOutputStream();
                reqDer.write(0x30);
                if (bodyArr.length < 128) {
                    reqDer.write(bodyArr.length);
                } else {
                    reqDer.write(0x81);
                    reqDer.write(bodyArr.length);
                }
                reqDer.write(bodyArr);
                byte[] derRequest = reqDer.toByteArray();

                // Verify parseRequest directly
                RdpProxyServer.ParsedRequest parsedReq = RdpProxyServer.parseRequest(derRequest);
                assertEquals(RdpProxyServer.RDCLEANPATH_VERSION, parsedReq.version);
                assertEquals(authToken, parsedReq.proxyAuth);

                // Open real RFC 6455 WebSocket to local Android proxy
                try (Socket ws = new Socket(HOST, proxyPort)) {
                    ws.setSoTimeout(5000);
                    String upgrade = "GET / HTTP/1.1\r\nHost: 127.0.0.1:" + proxyPort + "\r\nUpgrade: websocket\r\n"
                            + "Connection: Upgrade\r\nSec-WebSocket-Key: MDEyMzQ1Njc4OWFiY2RlZg==\r\nSec-WebSocket-Version: 13\r\n\r\n";
                    ws.getOutputStream().write(upgrade.getBytes(UTF_8));
                    ws.getOutputStream().flush();
                    // Read HTTP 101 response
                    java.io.ByteArrayOutputStream hdr = new java.io.ByteArrayOutputStream();
                    while (!hdr.toString(UTF_8).endsWith("\r\n\r\n")) {
                        int b = ws.getInputStream().read();
                        assertTrue(b >= 0);
                        hdr.write(b);
                    }
                    assertTrue(hdr.toString(UTF_8).contains("101 Switching Protocols"));

                    // Send masked binary frame with RDCleanPathRequest
                    byte[] mask = new byte[]{0x11, 0x22, 0x33, 0x44};
                    ws.getOutputStream().write(0x82);
                    if (derRequest.length < 126) {
                        ws.getOutputStream().write(0x80 | derRequest.length);
                    } else {
                        ws.getOutputStream().write(0x80 | 126);
                        ws.getOutputStream().write((derRequest.length >> 8) & 0xff);
                        ws.getOutputStream().write(derRequest.length & 0xff);
                    }
                    ws.getOutputStream().write(mask);
                    for (int i = 0; i < derRequest.length; i++) {
                        ws.getOutputStream().write(derRequest[i] ^ mask[i & 3]);
                    }
                    ws.getOutputStream().flush();

                    // Read RDCleanPathResponse WS binary frame
                    int b0 = ws.getInputStream().read();
                    int b1 = ws.getInputStream().read();
                    assertEquals(0x82, b0);
                    int rLen = b1 & 0x7f;
                    if (rLen == 126) {
                        rLen = (ws.getInputStream().read() << 8) | ws.getInputStream().read();
                    }
                    byte[] respPdu = ws.getInputStream().readNBytes(rLen);
                    assertEquals(0x30, respPdu[0] & 0xff);

                    // Send payload through WS -> TLS -> mockRdp and verify echoed response
                    byte[] payload = "HELLO-ANDROID-RDP".getBytes(UTF_8);
                    ws.getOutputStream().write(0x82);
                    ws.getOutputStream().write(0x80 | payload.length);
                    ws.getOutputStream().write(mask);
                    for (int i = 0; i < payload.length; i++) {
                        ws.getOutputStream().write(payload[i] ^ mask[i & 3]);
                    }
                    ws.getOutputStream().flush();

                    String expectedEcho = "ANDROID-RDP-ECHO:HELLO-ANDROID-RDP";
                    java.io.ByteArrayOutputStream echoedBuf = new java.io.ByteArrayOutputStream();
                    while (echoedBuf.size() < expectedEcho.length()) {
                        int eb0 = ws.getInputStream().read();
                        int eb1 = ws.getInputStream().read();
                        assertEquals(0x82, eb0);
                        int eLen = eb1 & 0x7f;
                        if (eLen == 126) {
                            eLen = (ws.getInputStream().read() << 8) | ws.getInputStream().read();
                        }
                        echoedBuf.write(ws.getInputStream().readNBytes(eLen));
                    }
                    assertEquals(expectedEcho, echoedBuf.toString(UTF_8));
                    assertEquals(encryptionOnly ? 4 : 2, attempts.get());
                }

                client.invoke("rdpCloseProxySession", new JSONObject().put("sessionId", ticket.getString("sessionId")), events::add);
                if (encryptionOnly) {
                    changeProtocolAt.set(attempts.get() + 2);
                    assertThrows(java.net.ProtocolException.class,
                            () -> RdpProxyServer.probeCertificate(HOST, rdpPort, 3000));
                    assertEquals(changeProtocolAt.get(), attempts.get());

                    ecdheOnlyAt.set(attempts.get() + 2);
                    Exception err = assertThrows(java.security.cert.CertificateException.class,
                            () -> RdpProxyServer.probeCertificate(HOST, rdpPort, 3000));
                    assertTrue(err.getMessage().contains("KEY_USAGE_BIT_INCORRECT"));
                    assertEquals(ecdheOnlyAt.get(), attempts.get());
                }
                client.invoke("close", new JSONObject().put("session", sshSid), events::add);
            }
        } finally {
            ksFile.delete();
            tmpDir.delete();
        }
    }

    private static final class Echo extends AbstractCommandSupport {
        Echo(String command) { super(command, null); }
        @Override public void run() {
            try {
                boolean shell = getCommand().equals("shell");
                getOutputStream().write(shell ? getInputStream().readNBytes(2) : getCommand().getBytes(UTF_8));
                getOutputStream().flush();
                onExit(shell ? 0 : 3);
            } catch (IOException e) {
                onExit(1);
            }
        }
    }
}
