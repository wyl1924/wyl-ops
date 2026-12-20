package cn.wyl.ops;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * Local loopback-only authenticated RDCleanPath WebSocket <-> RDP TCP/TLS proxy for IronRDP WASM.
 *
 * Security model:
 * - Binds strictly to 127.0.0.1 on an OS-assigned ephemeral port.
 * - Requires a single-use cryptographically random authToken per session (constant-time comparison).
 * - Connects exclusively to the pre-registered target endpoint (never trusting arbitrary WS destinations).
 * - Verifies leaf X.509 certificate SHA-256 fingerprint against the per-tab trusted pin when provided.
 */
final class RdpProxyServer implements AutoCloseable {
    static final int RDCLEANPATH_VERSION = 3390;
    private static final String WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private static final int TAG_SEQUENCE = 0x30;
    private static final int TAG_INTEGER = 0x02;
    private static final int TAG_OCTET_STRING = 0x04;
    private static final int TAG_UTF8STRING = 0x0c;

    private final SecureRandom random = new SecureRandom();
    private final Map<String, Ticket> tickets = new ConcurrentHashMap<>();
    private final Map<String, Runnable> activeSessions = new ConcurrentHashMap<>();
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private ServerSocket serverSocket;
    private int listenPort;
    private volatile boolean closed;

    static final class ParsedRequest {
        final int version;
        final String destination;
        final String proxyAuth;
        final byte[] x224Request;

        ParsedRequest(int version, String destination, String proxyAuth, byte[] x224Request) {
            this.version = version;
            this.destination = destination;
            this.proxyAuth = proxyAuth;
            this.x224Request = x224Request;
        }
    }

    private static final class Ticket {
        final String sessionId;
        final String host;
        final int port;
        final String trustedFingerprint;
        final int timeoutMs;
        final long expiresAtMs;
        final Runnable onCleanup;
        final AtomicBoolean cleaned = new AtomicBoolean(false);

        Ticket(String sessionId, String host, int port, String trustedFingerprint, int timeoutMs, Runnable onCleanup) {
            this.sessionId = sessionId;
            this.host = host;
            this.port = port;
            this.trustedFingerprint = trustedFingerprint;
            this.timeoutMs = timeoutMs;
            this.expiresAtMs = System.currentTimeMillis() + 60_000L;
            this.onCleanup = onCleanup;
        }

        void runCleanupOnce() {
            if (cleaned.compareAndSet(false, true) && onCleanup != null) {
                try { onCleanup.run(); } catch (Exception ignored) {}
            }
        }
    }

    // =========================================================================
    // ASN.1 DER Codec for RDCleanPath
    // =========================================================================

    private static byte[] derEncodeLength(int length) {
        if (length < 0x80) return new byte[]{(byte) length};
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] tmp = new byte[4];
        int n = 0;
        int v = length;
        while (v > 0) {
            tmp[n++] = (byte) (v & 0xff);
            v >>>= 8;
        }
        out.write(0x80 | n);
        for (int i = n - 1; i >= 0; i--) out.write(tmp[i]);
        return out.toByteArray();
    }

    private static byte[] derWrap(int tag, byte[] content) {
        byte[] len = derEncodeLength(content.length);
        byte[] out = new byte[1 + len.length + content.length];
        out[0] = (byte) tag;
        System.arraycopy(len, 0, out, 1, len.length);
        System.arraycopy(content, 0, out, 1 + len.length, content.length);
        return out;
    }

    private static byte[] derConcat(List<byte[]> parts) {
        int total = 0;
        for (byte[] p : parts) total += p.length;
        byte[] out = new byte[total];
        int pos = 0;
        for (byte[] p : parts) {
            System.arraycopy(p, 0, out, pos, p.length);
            pos += p.length;
        }
        return out;
    }

    private static byte[] derEncodeInteger(int value) {
        if (value == 0) return derWrap(TAG_INTEGER, new byte[]{0});
        byte[] tmp = new byte[5];
        int n = 0;
        int v = value;
        while (v != 0 && n < 4) {
            tmp[n++] = (byte) (v & 0xff);
            v >>>= 8;
        }
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        if ((tmp[n - 1] & 0x80) != 0) buf.write(0);
        for (int i = n - 1; i >= 0; i--) buf.write(tmp[i]);
        return derWrap(TAG_INTEGER, buf.toByteArray());
    }

    private static byte[] derWrapContext(int ctxTag, byte[] content) {
        return derWrap(0xa0 + ctxTag, content);
    }

    private static final class Tlv {
        final int tag;
        final byte[] value;
        final int totalLength;

        Tlv(int tag, byte[] value, int totalLength) {
            this.tag = tag;
            this.value = value;
            this.totalLength = totalLength;
        }
    }

    private static Tlv derDecodeTlv(byte[] buf, int offset) throws IOException {
        if (offset >= buf.length) throw new IOException("ASN.1 DER 越界");
        int tag = buf[offset] & 0xff;
        if (offset + 1 >= buf.length) throw new IOException("ASN.1 DER 长度缺失");
        int first = buf[offset + 1] & 0xff;
        int len;
        int headerLen;
        if (first < 0x80) {
            len = first;
            headerLen = 2;
        } else {
            int numBytes = first & 0x7f;
            if (numBytes == 0 || numBytes > 4 || offset + 2 + numBytes > buf.length) {
                throw new IOException("无效的 ASN.1 DER 长度");
            }
            len = 0;
            for (int i = 0; i < numBytes; i++) {
                len = (len << 8) | (buf[offset + 2 + i] & 0xff);
            }
            headerLen = 2 + numBytes;
        }
        if (len < 0 || offset + headerLen + len > buf.length) throw new IOException("ASN.1 DER 数据截断");
        byte[] val = Arrays.copyOfRange(buf, offset + headerLen, offset + headerLen + len);
        return new Tlv(tag, val, headerLen + len);
    }

    private static int derDecodeInt(byte[] buf) {
        int v = 0;
        for (byte b : buf) v = (v << 8) | (b & 0xff);
        return v;
    }

    static ParsedRequest parseRequest(byte[] data) throws IOException {
        Tlv outer = derDecodeTlv(data, 0);
        if (outer.tag != TAG_SEQUENCE) {
            throw new IOException("期望 ASN.1 SEQUENCE，收到 0x" + Integer.toHexString(outer.tag));
        }
        int version = -1;
        String destination = null;
        String proxyAuth = null;
        byte[] x224 = null;

        int pos = 0;
        while (pos < outer.value.length) {
            Tlv child = derDecodeTlv(outer.value, pos);
            pos += child.totalLength;
            int ctx = child.tag & 0x1f;
            switch (ctx) {
                case 0:
                    version = derDecodeInt(derDecodeTlv(child.value, 0).value);
                    break;
                case 2:
                    destination = new String(derDecodeTlv(child.value, 0).value, StandardCharsets.UTF_8);
                    break;
                case 3:
                    proxyAuth = new String(derDecodeTlv(child.value, 0).value, StandardCharsets.UTF_8);
                    break;
                case 6:
                    x224 = derDecodeTlv(child.value, 0).value;
                    break;
                default:
                    break;
            }
        }
        if (version != RDCLEANPATH_VERSION) {
            throw new IOException("不支持的 RDCleanPath 版本：" + version);
        }
        if (destination == null || destination.isEmpty()) throw new IOException("缺少目标地址");
        if (x224 == null || x224.length == 0) throw new IOException("缺少 X.224 请求报文");
        return new ParsedRequest(version, destination, proxyAuth, x224);
    }

    static byte[] buildResponse(String serverAddr, byte[] x224Response, List<byte[]> certChain) {
        List<byte[]> parts = new ArrayList<>();
        parts.add(derWrapContext(0, derEncodeInteger(RDCLEANPATH_VERSION)));
        parts.add(derWrapContext(6, derWrap(TAG_OCTET_STRING, x224Response)));
        List<byte[]> certOctets = new ArrayList<>();
        for (byte[] cert : certChain) certOctets.add(derWrap(TAG_OCTET_STRING, cert));
        parts.add(derWrapContext(7, derWrap(TAG_SEQUENCE, derConcat(certOctets))));
        parts.add(derWrapContext(9, derWrap(TAG_UTF8STRING, serverAddr.getBytes(StandardCharsets.UTF_8))));
        return derWrap(TAG_SEQUENCE, derConcat(parts));
    }

    static byte[] buildError(int errorCode, Integer httpStatusCode, Integer wsaLastError, Integer tlsAlertCode) {
        List<byte[]> errParts = new ArrayList<>();
        errParts.add(derWrapContext(0, derEncodeInteger(errorCode)));
        if (httpStatusCode != null) errParts.add(derWrapContext(1, derEncodeInteger(httpStatusCode)));
        if (wsaLastError != null) errParts.add(derWrapContext(2, derEncodeInteger(wsaLastError)));
        if (tlsAlertCode != null) errParts.add(derWrapContext(3, derEncodeInteger(tlsAlertCode)));
        List<byte[]> parts = new ArrayList<>();
        parts.add(derWrapContext(0, derEncodeInteger(RDCLEANPATH_VERSION)));
        parts.add(derWrapContext(1, derWrap(TAG_SEQUENCE, derConcat(errParts))));
        return derWrap(TAG_SEQUENCE, derConcat(parts));
    }

    // =========================================================================
    // RDP Certificate Probe & Upstream Handshake
    // =========================================================================

    static String sha256ColonHex(byte[] der) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(der);
        StringBuilder sb = new StringBuilder(digest.length * 3);
        for (int i = 0; i < digest.length; i++) {
            if (i > 0) sb.append(':');
            sb.append(String.format(Locale.ROOT, "%02X", digest[i] & 0xff));
        }
        return sb.toString();
    }

    private static String normalizeFp(String fp) {
        return fp == null ? "" : fp.replaceAll("[^0-9a-fA-F]", "").toUpperCase(Locale.ROOT);
    }

    private static boolean isIpLiteral(String host) {
        if (host == null || host.isEmpty()) return true;
        return host.matches("^[0-9.]+$") || host.contains(":");
    }

    private static SSLSocketFactory trustAllSslSocketFactory() throws Exception {
        SSLContext ctx = SSLContext.getInstance("TLS");
        ctx.init(null, new TrustManager[]{new X509TrustManager() {
            @Override public void checkClientTrusted(X509Certificate[] chain, String authType) {}
            @Override public void checkServerTrusted(X509Certificate[] chain, String authType) {}
            @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
        }}, randomOrDefault());
        return ctx.getSocketFactory();
    }

    private static SecureRandom randomOrDefault() {
        return new SecureRandom();
    }

    private static void readExact(InputStream in, byte[] dst, int off, int len) throws IOException {
        int got = 0;
        while (got < len) {
            int n = in.read(dst, off + got, len - got);
            if (n < 0) throw new EOFException("RDP 服务器提前关闭了连接");
            got += n;
        }
    }

    private static byte[] readTpktFrame(InputStream in) throws IOException {
        byte[] hdr = new byte[4];
        readExact(in, hdr, 0, 4);
        if ((hdr[0] & 0xff) != 0x03) throw new IOException("目标端口未返回合法的 RDP TPKT 报文头");
        int totalLen = ((hdr[2] & 0xff) << 8) | (hdr[3] & 0xff);
        if (totalLen < 7 || totalLen > 4096) throw new IOException("非法的 RDP TPKT 报文长度：" + totalLen);
        byte[] pkt = new byte[totalLen];
        System.arraycopy(hdr, 0, pkt, 0, 4);
        readExact(in, pkt, 4, totalLen - 4);
        return pkt;
    }

    private static int checkX224Negotiation(byte[] pkt) throws IOException {
        if (pkt.length < 11 || (pkt[5] & 0xff) != 0xd0) {
            throw new IOException("目标端口未返回有效的 RDP X.224 确认报文");
        }
        if (pkt.length >= 19) {
            int negType = pkt[11] & 0xff;
            int val = (pkt[15] & 0xff)
                    | ((pkt[16] & 0xff) << 8)
                    | ((pkt[17] & 0xff) << 16)
                    | ((pkt[18] & 0xff) << 24);
            if (negType == 0x03) {
                throw new IOException("RDP 安全协商失败（错误码 0x" + Integer.toHexString(val) + "）");
            }
            if (negType == 0x02) return val;
        }
        return 0;
    }

    private static SSLSocket upgradeToTls(Socket raw, String host, int port, int timeoutMs) throws Exception {
        SSLSocketFactory factory = trustAllSslSocketFactory();
        SSLSocket ssl = (SSLSocket) factory.createSocket(raw, host, port, true);
        ssl.setUseClientMode(true);
        ssl.setSoTimeout(timeoutMs);
        // Enable TLS 1.0–1.3 when supported by the runtime so legacy Windows 7 / Server 2008 R2 / 2012 RDP servers work seamlessly.
        List<String> supported = Arrays.asList(ssl.getSupportedProtocols());
        List<String> desired = new ArrayList<>();
        for (String p : new String[]{"TLSv1.3", "TLSv1.2", "TLSv1.1", "TLSv1"}) {
            if (supported.contains(p)) desired.add(p);
        }
        if (!desired.isEmpty()) {
            ssl.setEnabledProtocols(desired.toArray(new String[0]));
        }
        if (!isIpLiteral(host)) {
            SSLParameters params = ssl.getSSLParameters();
            params.setServerNames(Collections.singletonList(new SNIHostName(host)));
            ssl.setSSLParameters(params);
        }
        ssl.startHandshake();
        return ssl;
    }

    static JSONObject probeCertificate(String host, int port, int timeoutMs) throws Exception {
        String cleanHost = host == null ? "" : host.trim();
        if (cleanHost.isEmpty() || cleanHost.length() > 253) throw new IOException("请输入有效的 RDP 主机地址");
        if (port < 1 || port > 65535) throw new IOException("无效的 RDP 端口");
        int timeout = Math.max(2000, Math.min(30_000, timeoutMs));

        Socket raw = new Socket();
        try {
            raw.connect(new InetSocketAddress(cleanHost, port), timeout);
            raw.setTcpNoDelay(true);
            raw.setSoTimeout(timeout);
            byte[] x224Req = new byte[]{
                    0x03, 0x00, 0x00, 0x13,
                    0x0e, (byte) 0xe0, 0x00, 0x00, 0x00, 0x00, 0x00,
                    0x01, 0x00, 0x08, 0x00, 0x03, 0x00, 0x00, 0x00
            };
            raw.getOutputStream().write(x224Req);
            raw.getOutputStream().flush();
            byte[] x224Resp = readTpktFrame(raw.getInputStream());
            int selectedProtocol = checkX224Negotiation(x224Resp);
            if (selectedProtocol == 0) {
                throw new IOException("目标 RDP 服务器未启用 TLS/NLA 安全层");
            }
            try (SSLSocket ssl = upgradeToTls(raw, cleanHost, port, timeout)) {
                Certificate[] chain = ssl.getSession().getPeerCertificates();
                if (chain == null || chain.length == 0) throw new IOException("未获取到 RDP 服务器证书");
                X509Certificate leaf = (X509Certificate) chain[0];
                SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.ROOT);
                iso.setTimeZone(TimeZone.getTimeZone("UTC"));
                return new JSONObject()
                        .put("host", cleanHost)
                        .put("port", port)
                        .put("authorized", false)
                        .put("authError", "自签名或内部证书（请核对 SHA-256 指纹）")
                        .put("fingerprint256", sha256ColonHex(leaf.getEncoded()))
                        .put("subject", leaf.getSubjectX500Principal().getName())
                        .put("issuer", leaf.getIssuerX500Principal().getName())
                        .put("validFrom", iso.format(leaf.getNotBefore()))
                        .put("validTo", iso.format(leaf.getNotAfter()))
                        .put("selectedProtocol", selectedProtocol)
                        .put("tlsProtocol", ssl.getSession().getProtocol());
            }
        } catch (Exception e) {
            try { raw.close(); } catch (IOException ignored) {}
            throw e;
        }
    }

    // =========================================================================
    // Local WebSocket Server Lifecycle & Ticket Management
    // =========================================================================

    synchronized int ensureStarted() throws IOException {
        if (closed) throw new IOException("RDP 代理服务已关闭");
        if (serverSocket != null && !serverSocket.isClosed() && listenPort > 0) return listenPort;
        serverSocket = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
        listenPort = serverSocket.getLocalPort();
        ServerSocket acceptor = serverSocket;
        Thread t = new Thread(() -> {
            while (!closed && !acceptor.isClosed()) {
                try {
                    Socket client = acceptor.accept();
                    executor.execute(() -> handleClient(client));
                } catch (IOException ignored) {
                    if (closed || acceptor.isClosed()) break;
                }
            }
        }, "wyl-rdp-proxy-accept");
        t.setDaemon(true);
        t.start();
        return listenPort;
    }

    JSONObject issueTicket(String host, int port, String trustedFingerprint, int timeoutMs, Runnable onCleanup) throws Exception {
        int localPort = ensureStarted();
        String sessionId = UUID.randomUUID().toString();
        byte[] rawToken = new byte[24];
        random.nextBytes(rawToken);
        StringBuilder tok = new StringBuilder(48);
        for (byte b : rawToken) tok.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        String authToken = tok.toString();

        Ticket ticket = new Ticket(sessionId, host.trim(), port, trustedFingerprint == null ? "" : trustedFingerprint,
                Math.max(3000, Math.min(30_000, timeoutMs)), onCleanup);
        tickets.put(authToken, ticket);
        activeSessions.put(sessionId, () -> {
            tickets.remove(authToken);
            ticket.runCleanupOnce();
            activeSessions.remove(sessionId);
        });
        return new JSONObject()
                .put("sessionId", sessionId)
                .put("proxyUrl", "ws://127.0.0.1:" + localPort)
                .put("authToken", authToken)
                .put("destination", host.trim() + ":" + port)
                .put("effectiveHost", host.trim())
                .put("effectivePort", port);
    }

    void closeSession(String sessionId) {
        if (sessionId == null) return;
        Runnable closer = activeSessions.remove(sessionId);
        if (closer != null) {
            try { closer.run(); } catch (Exception ignored) {}
        }
    }

    private Ticket matchTicket(String candidate) {
        if (candidate == null || candidate.isEmpty()) return null;
        long now = System.currentTimeMillis();
        byte[] candBytes = candidate.getBytes(StandardCharsets.UTF_8);
        for (Map.Entry<String, Ticket> e : tickets.entrySet()) {
            if (e.getValue().expiresAtMs < now) {
                Ticket expired = tickets.remove(e.getKey());
                if (expired != null) expired.runCleanupOnce();
                continue;
            }
            byte[] keyBytes = e.getKey().getBytes(StandardCharsets.UTF_8);
            if (MessageDigest.isEqual(keyBytes, candBytes)) {
                return tickets.remove(e.getKey());
            }
        }
        return null;
    }

    // =========================================================================
    // RFC 6455 WebSocket Handler + RDCleanPath Bridge
    // =========================================================================

    private static void writeWsFrame(OutputStream out, int opcode, byte[] payload) throws IOException {
        synchronized (out) {
            int len = payload.length;
            out.write(0x80 | (opcode & 0x0f));
            if (len < 126) {
                out.write(len);
            } else if (len < 65536) {
                out.write(126);
                out.write((len >>> 8) & 0xff);
                out.write(len & 0xff);
            } else {
                out.write(127);
                long l = len & 0xffffffffL;
                for (int i = 7; i >= 0; i--) out.write((int) ((l >>> (i * 8)) & 0xff));
            }
            if (len > 0) out.write(payload);
            out.flush();
        }
    }

    private static byte[] readWsMessage(InputStream in, OutputStream out) throws IOException {
        ByteArrayOutputStream assembled = null;
        while (true) {
            int b0 = in.read();
            if (b0 < 0) return null;
            int b1 = in.read();
            if (b1 < 0) return null;
            boolean fin = (b0 & 0x80) != 0;
            int opcode = b0 & 0x0f;
            boolean masked = (b1 & 0x80) != 0;
            long len = b1 & 0x7f;
            if (len == 126) {
                byte[] ext = new byte[2];
                readExact(in, ext, 0, 2);
                len = ((ext[0] & 0xff) << 8) | (ext[1] & 0xff);
            } else if (len == 127) {
                byte[] ext = new byte[8];
                readExact(in, ext, 0, 8);
                len = 0;
                for (int i = 0; i < 8; i++) len = (len << 8) | (ext[i] & 0xff);
                if (len < 0 || len > 64L * 1024L * 1024L) throw new IOException("WebSocket 帧过大");
            }
            byte[] mask = null;
            if (masked) {
                mask = new byte[4];
                readExact(in, mask, 0, 4);
            }
            byte[] payload = new byte[(int) len];
            if (len > 0) readExact(in, payload, 0, (int) len);
            if (masked) {
                for (int i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
            }

            if (opcode == 0x8) {
                try { writeWsFrame(out, 0x8, new byte[]{0x03, (byte) 0xe8}); } catch (IOException ignored) {}
                return null;
            }
            if (opcode == 0x9) {
                writeWsFrame(out, 0x0a, payload);
                continue;
            }
            if (opcode == 0x0a) continue;

            if (fin && assembled == null) {
                return payload;
            }
            if (assembled == null) assembled = new ByteArrayOutputStream();
            assembled.write(payload);
            if (fin) return assembled.toByteArray();
        }
    }

    private static String readHttpHeaderBlock(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int matched = 0;
        while (buf.size() < 16384) {
            int b = in.read();
            if (b < 0) throw new EOFException();
            buf.write(b);
            if ((matched == 0 || matched == 2) && b == '\r') matched++;
            else if ((matched == 1 || matched == 3) && b == '\n') matched++;
            else matched = (b == '\r') ? 1 : 0;
            if (matched == 4) return buf.toString(StandardCharsets.ISO_8859_1.name());
        }
        throw new IOException("HTTP Upgrade 请求头过大");
    }

    private void handleClient(Socket wsSocket) {
        Ticket boundTicket = null;
        Socket rawRdp = null;
        SSLSocket sslRdp = null;
        AtomicBoolean tornDown = new AtomicBoolean(false);

        try {
            wsSocket.setTcpNoDelay(true);
            InputStream wsIn = new BufferedInputStream(wsSocket.getInputStream());
            OutputStream wsOut = wsSocket.getOutputStream();

            String headers = readHttpHeaderBlock(wsIn);
            String wsKey = null;
            String wsProto = null;
            for (String line : headers.split("\r\n")) {
                int colon = line.indexOf(':');
                if (colon <= 0) continue;
                String name = line.substring(0, colon).trim().toLowerCase(Locale.ROOT);
                String val = line.substring(colon + 1).trim();
                if ("sec-websocket-key".equals(name)) wsKey = val;
                else if ("sec-websocket-protocol".equals(name)) wsProto = val.split(",")[0].trim();
            }
            if (wsKey == null || wsKey.isEmpty()) {
                wsOut.write("HTTP/1.1 400 Bad Request\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                wsOut.flush();
                return;
            }
            byte[] sha1 = MessageDigest.getInstance("SHA-1").digest((wsKey + WS_GUID).getBytes(StandardCharsets.US_ASCII));
            String accept = Base64.getEncoder().encodeToString(sha1);
            StringBuilder resp = new StringBuilder();
            resp.append("HTTP/1.1 101 Switching Protocols\r\n");
            resp.append("Upgrade: websocket\r\n");
            resp.append("Connection: Upgrade\r\n");
            resp.append("Sec-WebSocket-Accept: ").append(accept).append("\r\n");
            if (wsProto != null && !wsProto.isEmpty()) {
                resp.append("Sec-WebSocket-Protocol: ").append(wsProto).append("\r\n");
            }
            resp.append("\r\n");
            wsOut.write(resp.toString().getBytes(StandardCharsets.US_ASCII));
            wsOut.flush();

            // Step 1: Receive RDCleanPath Request PDU
            byte[] firstMsg = readWsMessage(wsIn, wsOut);
            if (firstMsg == null) return;
            ParsedRequest req = parseRequest(firstMsg);
            boundTicket = matchTicket(req.proxyAuth);
            if (boundTicket == null) {
                writeWsFrame(wsOut, 0x2, buildError(1, 403, null, null));
                return;
            }

            final Ticket finalTicket = boundTicket;
            rawRdp = new Socket();
            rawRdp.connect(new InetSocketAddress(finalTicket.host, finalTicket.port), finalTicket.timeoutMs);
            rawRdp.setTcpNoDelay(true);
            rawRdp.setSoTimeout(finalTicket.timeoutMs);

            String resolvedIp = rawRdp.getInetAddress() != null ? rawRdp.getInetAddress().getHostAddress() : finalTicket.host;
            String serverAddr = resolvedIp.contains(":") ? "[" + resolvedIp + "]:" + finalTicket.port : resolvedIp + ":" + finalTicket.port;

            rawRdp.getOutputStream().write(req.x224Request);
            rawRdp.getOutputStream().flush();
            byte[] x224Resp = readTpktFrame(rawRdp.getInputStream());
            int selProto = checkX224Negotiation(x224Resp);
            if (selProto == 0) {
                writeWsFrame(wsOut, 0x2, buildError(2, 502, null, null));
                return;
            }

            sslRdp = upgradeToTls(rawRdp, finalTicket.host, finalTicket.port, finalTicket.timeoutMs);
            Certificate[] peerCerts = sslRdp.getSession().getPeerCertificates();
            if (peerCerts == null || peerCerts.length == 0) {
                writeWsFrame(wsOut, 0x2, buildError(1, 502, null, 40));
                return;
            }
            List<byte[]> certChain = new ArrayList<>();
            for (Certificate c : peerCerts) certChain.add(c.getEncoded());
            if (!finalTicket.trustedFingerprint.isEmpty()) {
                String actualFp = normalizeFp(sha256ColonHex(certChain.get(0)));
                String expectedFp = normalizeFp(finalTicket.trustedFingerprint);
                if (!actualFp.equals(expectedFp)) {
                    writeWsFrame(wsOut, 0x2, buildError(1, 502, null, 42));
                    return;
                }
            }
            sslRdp.setSoTimeout(0); // blocking streaming mode

            final SSLSocket finalSsl = sslRdp;
            Runnable closeAll = () -> {
                if (!tornDown.compareAndSet(false, true)) return;
                activeSessions.remove(finalTicket.sessionId);
                try { finalSsl.close(); } catch (IOException ignored) {}
                try { wsSocket.close(); } catch (IOException ignored) {}
                finalTicket.runCleanupOnce();
            };
            activeSessions.put(finalTicket.sessionId, closeAll);

            // Step 2: Send RDCleanPath Response PDU
            writeWsFrame(wsOut, 0x2, buildResponse(serverAddr, x224Resp, certChain));

            // Step 3: Bidirectional relay (TLS -> WS on background thread, WS -> TLS on current thread)
            Thread tlsToWs = new Thread(() -> {
                try {
                    InputStream tlsIn = finalSsl.getInputStream();
                    byte[] buf = new byte[32768];
                    int n;
                    while (!tornDown.get() && (n = tlsIn.read(buf)) != -1) {
                        if (n > 0) writeWsFrame(wsOut, 0x2, Arrays.copyOf(buf, n));
                    }
                } catch (IOException ignored) {
                } finally {
                    closeAll.run();
                }
            }, "wyl-rdp-tls-to-ws");
            tlsToWs.setDaemon(true);
            tlsToWs.start();

            OutputStream tlsOut = finalSsl.getOutputStream();
            while (!tornDown.get()) {
                byte[] msg = readWsMessage(wsIn, wsOut);
                if (msg == null) break;
                if (msg.length > 0) {
                    tlsOut.write(msg);
                    tlsOut.flush();
                }
            }
            closeAll.run();
        } catch (Exception err) {
            try {
                OutputStream wsOut = wsSocket.getOutputStream();
                writeWsFrame(wsOut, 0x2, buildError(1, 502, null, null));
            } catch (Exception ignored) {}
        } finally {
            if (boundTicket != null) {
                activeSessions.remove(boundTicket.sessionId);
                boundTicket.runCleanupOnce();
            }
            if (sslRdp != null) try { sslRdp.close(); } catch (IOException ignored) {}
            if (rawRdp != null) try { rawRdp.close(); } catch (IOException ignored) {}
            try { wsSocket.close(); } catch (IOException ignored) {}
        }
    }

    @Override public synchronized void close() {
        closed = true;
        for (Ticket t : tickets.values()) t.runCleanupOnce();
        tickets.clear();
        for (Runnable r : new ArrayList<>(activeSessions.values())) {
            try { r.run(); } catch (Exception ignored) {}
        }
        activeSessions.clear();
        if (serverSocket != null) {
            try { serverSocket.close(); } catch (IOException ignored) {}
            serverSocket = null;
            listenPort = 0;
        }
        executor.shutdownNow();
    }
}
