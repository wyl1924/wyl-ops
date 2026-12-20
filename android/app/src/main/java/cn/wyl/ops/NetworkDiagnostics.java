package cn.wyl.ops;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/** Local Android network diagnostics for F11 (TCP single-port, DNS A/AAAA, conditional ICMP ping). */
final class NetworkDiagnostics {
    private static final Pattern PING_SAMPLE = Pattern.compile("from\\s+([^\\s:]+).*?(?:icmp_seq|seq)[=:](\\d+).*?time[=<]\\s*([\\d.]+)\\s*ms", Pattern.CASE_INSENSITIVE);
    private static final Pattern PING_STATS = Pattern.compile("(\\d+)\\s+packets transmitted,\\s+(\\d+)\\s+(?:packets\\s+)?received.*?([\\d.]+)%\\s+packet loss", Pattern.CASE_INSENSITIVE);
    private static final Pattern PING_RTT = Pattern.compile("(?:round-trip|rtt)\\s+min/avg/max/[^\\s=]+\\s*=\\s*([\\d.]+)/([\\d.]+)/([\\d.]+)", Pattern.CASE_INSENSITIVE);

    private final Map<String, Process> runningPings = new ConcurrentHashMap<>();

    private static String validTarget(String raw) throws IOException {
        String s = raw == null ? "" : raw.trim();
        if (s.isEmpty() || s.length() > 253 || s.startsWith("-") || !s.matches("[A-Za-z0-9_.:-]+")) {
            throw new IOException("请输入有效的主机名或 IP 地址");
        }
        return s;
    }

    JSONObject tcp(JSONObject params) throws Exception {
        String target = validTarget(params.getString("host"));
        int port = params.getInt("port");
        int timeoutMs = Math.max(500, Math.min(30000, params.optInt("timeoutMs", 3000)));
        if (port < 1 || port > 65535) throw new IOException("请输入 1–65535 范围内的端口");

        String ts = Instant.now().toString();
        long t0 = System.nanoTime();
        InetAddress resolved;
        try {
            resolved = InetAddress.getByName(target);
        } catch (UnknownHostException e) {
            return new JSONObject()
                    .put("source", "本机 (Android)")
                    .put("target", target)
                    .put("resolvedIp", "")
                    .put("port", port)
                    .put("protocol", "TCP")
                    .put("ok", false)
                    .put("status", "dns_failed")
                    .put("statusText", "域名解析失败")
                    .put("latencyMs", msSince(t0))
                    .put("rawError", "UnknownHostException: " + e.getMessage())
                    .put("timestamp", ts);
        }

        long connectStart = System.nanoTime();
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(resolved, port), timeoutMs);
            return new JSONObject()
                    .put("source", "本机 (Android)")
                    .put("target", target)
                    .put("resolvedIp", resolved.getHostAddress())
                    .put("port", port)
                    .put("protocol", "TCP")
                    .put("ok", true)
                    .put("status", "connected")
                    .put("statusText", "连接成功")
                    .put("latencyMs", msSince(connectStart))
                    .put("rawError", "")
                    .put("timestamp", ts);
        } catch (SocketTimeoutException e) {
            return new JSONObject()
                    .put("source", "本机 (Android)")
                    .put("target", target)
                    .put("resolvedIp", resolved.getHostAddress())
                    .put("port", port)
                    .put("protocol", "TCP")
                    .put("ok", false)
                    .put("status", "timeout")
                    .put("statusText", "等待超时")
                    .put("latencyMs", msSince(connectStart))
                    .put("rawError", "ETIMEDOUT · " + resolved.getHostAddress() + ":" + port)
                    .put("timestamp", ts);
        } catch (ConnectException e) {
            return new JSONObject()
                    .put("source", "本机 (Android)")
                    .put("target", target)
                    .put("resolvedIp", resolved.getHostAddress())
                    .put("port", port)
                    .put("protocol", "TCP")
                    .put("ok", false)
                    .put("status", "refused")
                    .put("statusText", "连接被拒绝")
                    .put("latencyMs", msSince(connectStart))
                    .put("rawError", "ECONNREFUSED · " + e.getMessage())
                    .put("timestamp", ts);
        } catch (IOException e) {
            return new JSONObject()
                    .put("source", "本机 (Android)")
                    .put("target", target)
                    .put("resolvedIp", resolved.getHostAddress())
                    .put("port", port)
                    .put("protocol", "TCP")
                    .put("ok", false)
                    .put("status", "error")
                    .put("statusText", "连接失败")
                    .put("latencyMs", msSince(connectStart))
                    .put("rawError", e.getMessage() == null ? "IOException" : e.getMessage())
                    .put("timestamp", ts);
        }
    }

    JSONObject dns(JSONObject params) throws Exception {
        String domain = validTarget(params.getString("domain"));
        String type = params.optString("recordType", "A+AAAA");
        String ts = Instant.now().toString();
        long start = System.nanoTime();
        JSONArray records = new JSONArray();
        try {
            InetAddress[] all = InetAddress.getAllByName(domain);
            double elapsed = Math.max(1.0, msSince(start));
            JSONArray v4 = new JSONArray();
            JSONArray v6 = new JSONArray();
            for (InetAddress addr : all) {
                if (addr instanceof Inet4Address) v4.put(addr.getHostAddress());
                else if (addr instanceof Inet6Address) v6.put(addr.getHostAddress());
            }
            if (!"AAAA".equals(type)) {
                records.put(buildDnsRow("A", v4, elapsed, v4.length() > 0 ? "resolved" : "nodata", v4.length() > 0 ? "已解析" : "无记录", "NOERROR"));
            }
            if (!"A".equals(type)) {
                records.put(buildDnsRow("AAAA", v6, elapsed, v6.length() > 0 ? "resolved" : "nodata", v6.length() > 0 ? "已解析" : "无记录", "NOERROR"));
            }
        } catch (UnknownHostException e) {
            double elapsed = Math.max(1.0, msSince(start));
            if (!"AAAA".equals(type)) {
                records.put(buildDnsRow("A", new JSONArray(), elapsed, "nxdomain", "域名不存在", "NXDOMAIN"));
            }
            if (!"A".equals(type)) {
                records.put(buildDnsRow("AAAA", new JSONArray(), elapsed, "nxdomain", "域名不存在", "NXDOMAIN"));
            }
        }
        return new JSONObject()
                .put("source", "本机 (Android)")
                .put("domain", domain)
                .put("resolver", "系统默认解析器")
                .put("protocol", "DNS")
                .put("records", records)
                .put("timestamp", ts);
    }

    private static JSONObject buildDnsRow(String type, JSONArray values, double ms, String status, String statusText, String code) throws Exception {
        return new JSONObject()
                .put("type", type)
                .put("status", status)
                .put("statusText", statusText)
                .put("values", values)
                .put("ttl", JSONObject.NULL)
                .put("latencyMs", Math.round(ms))
                .put("code", code);
    }

    JSONObject ping(JSONObject params) throws Exception {
        String target = validTarget(params.getString("host"));
        String opId = params.optString("opId", "");
        int count = Math.max(1, Math.min(20, params.optInt("count", 4)));
        int timeoutSec = Math.max(1, Math.min(10, params.optInt("timeoutSec", 2)));
        String ts = Instant.now().toString();

        ProcessBuilder pb = new ProcessBuilder("ping", "-c", String.valueOf(count), "-W", String.valueOf(timeoutSec), target);
        pb.redirectErrorStream(true);
        Process proc;
        try {
            proc = pb.start();
        } catch (IOException e) {
            return unavailablePing(target, ts, "Android 设备无法调用 ping 命令：" + e.getMessage());
        }
        if (!opId.isEmpty()) runningPings.put(opId, proc);
        StringBuilder out = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (out.length() < 32768) out.append(line).append('\n');
            }
            proc.waitFor(count * (timeoutSec + 2L) + 5L, TimeUnit.SECONDS);
        } finally {
            if (!opId.isEmpty()) runningPings.remove(opId);
            proc.destroy();
        }

        String raw = out.toString().trim();
        JSONArray samples = new JSONArray();
        double sum = 0;
        double min = Double.MAX_VALUE;
        double max = 0;
        for (String line : raw.split("\n")) {
            Matcher m = PING_SAMPLE.matcher(line);
            if (m.find()) {
                double rtt = Double.parseDouble(m.group(3));
                sum += rtt;
                min = Math.min(min, rtt);
                max = Math.max(max, rtt);
                samples.put(new JSONObject()
                        .put("seq", Integer.parseInt(m.group(2)))
                        .put("ip", m.group(1).replace("(", "").replace(")", ""))
                        .put("latencyMs", rtt)
                        .put("ok", true));
            }
        }
        int tx = 0;
        int rx = samples.length();
        Double loss = null;
        Matcher st = PING_STATS.matcher(raw);
        if (st.find()) {
            tx = Integer.parseInt(st.group(1));
            rx = Integer.parseInt(st.group(2));
            loss = Double.parseDouble(st.group(3));
        }
        Double minMs = samples.length() > 0 ? min : null;
        Double avgMs = samples.length() > 0 ? Math.round((sum / samples.length()) * 100.0) / 100.0 : null;
        Double maxMs = samples.length() > 0 ? max : null;
        Matcher rttM = PING_RTT.matcher(raw);
        if (rttM.find()) {
            minMs = Double.parseDouble(rttM.group(1));
            avgMs = Double.parseDouble(rttM.group(2));
            maxMs = Double.parseDouble(rttM.group(3));
        }

        boolean dnsFail = raw.toLowerCase().contains("unknown host") || raw.toLowerCase().contains("bad address") || raw.toLowerCase().contains("name or service not known");
        boolean noPerm = raw.toLowerCase().contains("operation not permitted") || raw.toLowerCase().contains("permission denied");
        String status = "ok";
        String statusText = "可达";
        if (dnsFail) {
            status = "dns_failed";
            statusText = "域名解析失败";
        } else if (noPerm && rx == 0) {
            status = "icmp_unavailable";
            statusText = "ICMP 不可用（Android 系统限制）";
        } else if (rx == 0) {
            status = "no_reply";
            statusText = "未收到 ICMP 回应";
        } else if (loss != null && loss > 0) {
            status = "partial";
            statusText = "部分丢包 (" + loss + "%)";
        }
        return new JSONObject()
                .put("source", "本机 (Android)")
                .put("target", target)
                .put("protocol", "ICMP")
                .put("status", status)
                .put("statusText", statusText)
                .put("transmitted", tx)
                .put("received", rx)
                .put("lossPercent", loss == null ? JSONObject.NULL : loss)
                .put("minMs", minMs == null ? JSONObject.NULL : minMs)
                .put("avgMs", avgMs == null ? JSONObject.NULL : avgMs)
                .put("maxMs", maxMs == null ? JSONObject.NULL : maxMs)
                .put("samples", samples)
                .put("rawOutput", raw)
                .put("timestamp", ts);
    }

    void abort(String opId) {
        if (opId == null || opId.isEmpty()) return;
        Process proc = runningPings.remove(opId);
        if (proc != null) proc.destroy();
    }

    JSONObject http(JSONObject params) throws Exception {
        String rawUrl = params.getString("url").trim();
        URL url = new URL(rawUrl);
        if (!"http".equalsIgnoreCase(url.getProtocol()) && !"https".equalsIgnoreCase(url.getProtocol())) {
            throw new IOException("仅支持 http:// 或 https://");
        }
        String method = "HEAD".equalsIgnoreCase(params.optString("method", "GET")) ? "HEAD" : "GET";
        int timeoutMs = Math.max(1000, Math.min(30000, params.optInt("timeoutMs", 8000)));
        String ts = Instant.now().toString();
        long start = System.nanoTime();
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod(method);
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setInstanceFollowRedirects(true);
            int status = conn.getResponseCode();
            long ttfb = Math.round(msSince(start));
            StringBuilder snippet = new StringBuilder();
            if (!"HEAD".equals(method)) {
                InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                if (stream != null) {
                    try (InputStream in = stream) {
                        byte[] buf = new byte[1024];
                        int n = in.read(buf);
                        if (n > 0) snippet.append(new String(buf, 0, n, StandardCharsets.UTF_8));
                    }
                }
            }
            long total = Math.max(1L, Math.round(msSince(start)));
            return new JSONObject()
                    .put("source", "本机 (Android)")
                    .put("url", rawUrl)
                    .put("protocol", "https".equalsIgnoreCase(url.getProtocol()) ? "HTTPS" : "HTTP")
                    .put("statusCode", status)
                    .put("statusMessage", conn.getResponseMessage() == null ? "" : conn.getResponseMessage())
                    .put("redirects", 0)
                    .put("httpVersion", "HTTP/1.1")
                    .put("timings", new JSONObject()
                            .put("dnsMs", 0)
                            .put("tcpMs", 0)
                            .put("tlsMs", 0)
                            .put("ttfbMs", ttfb)
                            .put("totalMs", total))
                    .put("bodySnippet", snippet.toString())
                    .put("error", "")
                    .put("timestamp", ts);
        } catch (IOException e) {
            return new JSONObject()
                    .put("source", "本机 (Android)")
                    .put("url", rawUrl)
                    .put("protocol", "https".equalsIgnoreCase(url.getProtocol()) ? "HTTPS" : "HTTP")
                    .put("statusCode", 0)
                    .put("statusMessage", "连接失败")
                    .put("redirects", 0)
                    .put("httpVersion", "")
                    .put("timings", new JSONObject().put("dnsMs", 0).put("tcpMs", 0).put("tlsMs", 0).put("ttfbMs", 0).put("totalMs", Math.round(msSince(start))))
                    .put("bodySnippet", "")
                    .put("error", e.getMessage() == null ? "IOException" : e.getMessage())
                    .put("timestamp", ts);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    JSONObject tls(JSONObject params) throws Exception {
        String host = validTarget(params.getString("host"));
        int port = params.optInt("port", 443);
        int timeoutMs = Math.max(1000, Math.min(20000, params.optInt("timeoutMs", 8000)));
        String ts = Instant.now().toString();
        long start = System.nanoTime();
        SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
        try (SSLSocket socket = (SSLSocket) factory.createSocket()) {
            socket.connect(new InetSocketAddress(host, port), timeoutMs);
            socket.setSoTimeout(timeoutMs);
            socket.startHandshake();
            Certificate[] certs = socket.getSession().getPeerCertificates();
            X509Certificate cert = certs.length > 0 && certs[0] instanceof X509Certificate ? (X509Certificate) certs[0] : null;
            String fp = "";
            Long daysRemaining = null;
            if (cert != null) {
                byte[] digest = MessageDigest.getInstance("SHA-256").digest(cert.getEncoded());
                StringBuilder hex = new StringBuilder();
                for (int i = 0; i < digest.length; i++) {
                    if (i > 0) hex.append(':');
                    hex.append(String.format("%02X", digest[i]));
                }
                fp = hex.toString();
                daysRemaining = (cert.getNotAfter().getTime() - System.currentTimeMillis()) / 86_400_000L;
            }
            return new JSONObject()
                    .put("source", "本机 (Android)")
                    .put("host", host)
                    .put("port", port)
                    .put("ok", cert != null)
                    .put("authorized", true)
                    .put("authError", "")
                    .put("subject", cert == null ? "" : cert.getSubjectX500Principal().getName())
                    .put("issuer", cert == null ? "" : cert.getIssuerX500Principal().getName())
                    .put("san", "")
                    .put("validFrom", cert == null ? "" : cert.getNotBefore().toInstant().toString())
                    .put("validTo", cert == null ? "" : cert.getNotAfter().toInstant().toString())
                    .put("daysRemaining", daysRemaining == null ? JSONObject.NULL : daysRemaining)
                    .put("protocol", socket.getSession().getProtocol())
                    .put("cipher", socket.getSession().getCipherSuite())
                    .put("fingerprint256", fp)
                    .put("latencyMs", Math.round(msSince(start)))
                    .put("timestamp", ts);
        } catch (Exception e) {
            return new JSONObject()
                    .put("source", "本机 (Android)")
                    .put("host", host)
                    .put("port", port)
                    .put("ok", false)
                    .put("authorized", false)
                    .put("authError", e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage())
                    .put("subject", "")
                    .put("issuer", "")
                    .put("san", "")
                    .put("validFrom", "")
                    .put("validTo", "")
                    .put("daysRemaining", JSONObject.NULL)
                    .put("protocol", "")
                    .put("cipher", "")
                    .put("fingerprint256", "")
                    .put("latencyMs", Math.round(msSince(start)))
                    .put("timestamp", ts);
        }
    }

    private static JSONObject unavailablePing(String target, String ts, String raw) throws Exception {
        return new JSONObject()
                .put("source", "本机 (Android)")
                .put("target", target)
                .put("protocol", "ICMP")
                .put("status", "icmp_unavailable")
                .put("statusText", "ICMP 不可用，请改用 TCP 端口测试")
                .put("transmitted", 0)
                .put("received", 0)
                .put("lossPercent", JSONObject.NULL)
                .put("minMs", JSONObject.NULL)
                .put("avgMs", JSONObject.NULL)
                .put("maxMs", JSONObject.NULL)
                .put("samples", new JSONArray())
                .put("rawOutput", raw)
                .put("timestamp", ts);
    }

    private static double msSince(long startNano) {
        return Math.round(((System.nanoTime() - startNano) / 1_000_000.0) * 10.0) / 10.0;
    }
}
