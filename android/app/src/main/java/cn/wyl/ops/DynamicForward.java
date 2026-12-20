package cn.wyl.ops;

import com.jcraft.jsch.ChannelDirectTCPIP;
import com.jcraft.jsch.Session;

import java.io.Closeable;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/** Local SOCKS5 CONNECT only. Never binds to a LAN address or resolves domain names locally. */
final class DynamicForward implements AutoCloseable {
    private final Session ssh;
    private final ServerSocket server;
    private final Set<Socket> clients = ConcurrentHashMap.newKeySet();

    DynamicForward(Session ssh, int port) throws IOException {
        this.ssh = ssh;
        server = new ServerSocket(port, 16, InetAddress.getByName("127.0.0.1"));
        server.setSoTimeout(1000);
        new Thread(this::accept, "ssh-dynamic").start();
    }

    private void accept() {
        try {
            while (ssh.isConnected() && !server.isClosed()) {
                try {
                    Socket socket = server.accept();
                    if (clients.size() >= 16 || server.isClosed()) {
                        socket.close();
                        continue;
                    }
                    clients.add(socket);
                    new Thread(() -> forward(socket), "socks-client").start();
                } catch (SocketTimeoutException checkSession) {
                    // Periodically re-check SSH state, even with no incoming connections.
                }
            }
        } catch (IOException ignored) {
            // Stop or network failure.
        } finally {
            close();
        }
    }

    private void forward(Socket socket) {
        ChannelDirectTCPIP channel = null;
        try (Socket client = socket) {
            client.setSoTimeout(10000);
            DataInputStream input = new DataInputStream(client.getInputStream());
            OutputStream output = client.getOutputStream();
            if (input.readUnsignedByte() != 5) return;
            int methods = input.readUnsignedByte();
            boolean supported = false;
            for (int i = 0; i < methods; i++) supported |= input.readUnsignedByte() == 0;
            output.write(new byte[]{5, (byte) (supported ? 0 : 255)});
            if (!supported || input.readUnsignedByte() != 5) return;
            if (input.readUnsignedByte() != 1 || input.readUnsignedByte() != 0) {
                reply(output, 7);
                return;
            }
            int type = input.readUnsignedByte();
            if (type != 1 && type != 3 && type != 4) {
                reply(output, 8);
                return;
            }
            byte[] address = new byte[type == 3 ? input.readUnsignedByte() : type == 1 ? 4 : 16];
            input.readFully(address);
            String host = type == 3 ? new String(address, StandardCharsets.US_ASCII)
                    : InetAddress.getByAddress(address).getHostAddress();
            int port = input.readUnsignedShort();
            if (port == 0 || !host.matches("[A-Za-z0-9_.:-]+")) {
                reply(output, 4);
                return;
            }
            channel = (ChannelDirectTCPIP) ssh.openChannel("direct-tcpip");
            channel.setOrgPort(client.getPort());
            channel.setHost(host);
            channel.setPort(port);
            InputStream remote = channel.getInputStream();
            OutputStream upstream = channel.getOutputStream();
            try {
                channel.connect(12000);
            } catch (Exception rejected) {
                reply(output, 5);
                return;
            }
            reply(output, 0);
            client.setSoTimeout(0);
            new Thread(() -> copy(input, upstream, upstream), "socks-upload").start();
            copy(remote, output, client);
        } catch (Exception ignored) {
            // Failure of a single connection should not tear down the listener.
        } finally {
            if (channel != null) channel.disconnect();
            clients.remove(socket);
        }
    }

    private static void reply(OutputStream out, int result) throws IOException {
        out.write(new byte[]{5, (byte) result, 0, 1, 0, 0, 0, 0, 0, 0});
    }

    private static void copy(InputStream in, OutputStream out, Closeable close) {
        try {
            byte[] buf = new byte[16384];
            for (int n; (n = in.read(buf)) >= 0;) {
                out.write(buf, 0, n);
                out.flush();
            }
        } catch (IOException ignored) {
        } finally {
            try { close.close(); } catch (IOException ignored) {}
        }
    }

    @Override public void close() {
        try { server.close(); } catch (IOException ignored) {}
        for (Socket socket : clients) {
            try { socket.close(); } catch (IOException ignored) {}
        }
    }
}
