package cn.wyl.ops;

import org.apache.commons.net.telnet.EchoOptionHandler;
import org.apache.commons.net.telnet.SuppressGAOptionHandler;
import org.apache.commons.net.telnet.TelnetClient;
import org.apache.commons.net.telnet.TelnetOption;
import org.apache.commons.net.telnet.WindowSizeOptionHandler;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.util.function.BiConsumer;

import static java.nio.charset.StandardCharsets.UTF_8;

/** A Telnet, RFCOMM or USB session has a single continuous byte stream. */
final class ConsoleSession implements TerminalSession {
    interface Writer { void write(byte[] bytes) throws IOException; }
    private final InputStream input;
    private final Writer writer;
    private final Closeable connection;
    private TelnetClient telnet;
    private BiConsumer<String, String> listener;
    private boolean started;
    private volatile boolean closed;

    ConsoleSession(InputStream input, Writer writer, Closeable connection) {
        this.input = input;
        this.writer = writer;
        this.connection = connection;
    }

    static ConsoleSession telnet(String host, int port) throws Exception {
        if (host.isEmpty() || port <= 0 || port > 65535) throw new IOException("Telnet 地址或端口无效");
        TelnetClient telnet = new TelnetClient("xterm-256color");
        telnet.setConnectTimeout(12000);
        telnet.addOptionHandler(new EchoOptionHandler(false, false, false, true));
        telnet.addOptionHandler(new SuppressGAOptionHandler(false, false, true, true));
        telnet.addOptionHandler(new WindowSizeOptionHandler(80, 24, false, false, true, false));
        try {
            telnet.connect(host, port);
            ConsoleSession session = new ConsoleSession(telnet.getInputStream(), bytes -> {
                telnet.getOutputStream().write(bytes);
                telnet.getOutputStream().flush();
            }, telnet::disconnect);
            session.telnet = telnet;
            return session;
        } catch (Exception failure) {
            telnet.disconnect();
            throw failure;
        }
    }

    @Override public synchronized void start(int cols, int rows, BiConsumer<String, String> event)
            throws IOException {
        if (closed) throw new IOException("控制台已断开，请重新连接");
        listener = event;
        resize(cols, rows);
        if (!started) {
            started = true;
            new Thread(this::read, "console-output").start();
        }
    }

    private void read() {
        String reason = "";
        try {
            InputStreamReader source = new InputStreamReader(input, UTF_8);
            char[] buf = new char[4096];
            for (int count; !closed && (count = source.read(buf)) != -1;) {
                synchronized (this) {
                    if (listener != null) listener.accept("data", new String(buf, 0, count));
                }
            }
        } catch (IOException e) {
            reason = "控制台连接已断开";
        } finally {
            synchronized (this) {
                if (listener != null) listener.accept("exit", reason);
                close();
            }
        }
    }

    @Override public void resize(int cols, int rows) throws IOException {
        if (telnet != null && telnet.getLocalOptionState(TelnetOption.WINDOW_SIZE)) {
            telnet.sendSubnegotiation(new int[]{TelnetOption.WINDOW_SIZE, cols >> 8, cols & 255,
                    rows >> 8, rows & 255});
        }
    }

    @Override public void write(String data) throws IOException {
        if (closed) throw new IOException("控制台已断开");
        writer.write(data.getBytes(UTF_8));
    }

    @Override public synchronized void stop() { listener = null; }

    @Override public synchronized void close() {
        if (closed) return;
        closed = true;
        stop();
        try { connection.close(); } catch (IOException ignored) {}
    }
}
