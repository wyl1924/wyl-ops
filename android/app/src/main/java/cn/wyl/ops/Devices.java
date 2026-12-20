package cn.wyl.ops;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbManager;
import android.os.Build;

import com.hoho.android.usbserial.driver.UsbSerialDriver;
import com.hoho.android.usbserial.driver.UsbSerialPort;
import com.hoho.android.usbserial.driver.UsbSerialProber;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

final class Devices implements Client.Devices {
    private static final int BLUETOOTH = 72;
    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805f9b34fb");
    private final Activity activity;
    private final UsbManager usb;
    private CompletableFuture<Boolean> bluetoothPermission;

    Devices(Activity activity) {
        this.activity = activity;
        usb = activity.getSystemService(UsbManager.class);
    }

    @Override @SuppressLint("MissingPermission")
    public JSONArray list(String protocol) throws Exception {
        JSONArray devices = new JSONArray();
        if ("serial".equals(protocol)) {
            for (UsbSerialPort port : ports()) {
                UsbDevice device = port.getDevice();
                String name = device.getProductName();
                if (name == null) name = port.getDriver().getClass().getSimpleName();
                devices.put(new JSONObject().put("name", name + " · " + (port.getPortNumber() + 1))
                        .put("path", path(port)));
            }
        } else if ("bluetooth".equals(protocol)) {
            for (BluetoothDevice device : paired()) {
                String name = device.getName();
                devices.put(new JSONObject().put("name", name == null ? device.getAddress() : name)
                        .put("path", device.getAddress()));
            }
        }
        return devices;
    }

    @Override @SuppressLint("MissingPermission")
    public TerminalSession open(String protocol, String path, int baud) throws Exception {
        if ("serial".equals(protocol)) {
            for (UsbSerialPort port : ports()) {
                if (path.equals(path(port))) return serial(port, baud);
            }
            throw new IOException("未找到 USB 串口，请重新连接并刷新设备");
        }
        for (BluetoothDevice device : paired()) {
            if (!device.getAddress().equalsIgnoreCase(path)) continue;
            BluetoothSocket socket = device.createRfcommSocketToServiceRecord(SPP);
            try {
                socket.connect();
                return new ConsoleSession(socket.getInputStream(),
                        bytes -> socket.getOutputStream().write(bytes), socket);
            } catch (IOException e) {
                socket.close();
                throw new IOException("无法连接蓝牙设备，请确认设备支持经典蓝牙串口 SPP", e);
            }
        }
        throw new IOException("请先在系统设置中配对蓝牙串口设备");
    }

    @SuppressLint("MissingPermission")
    private Set<BluetoothDevice> paired() throws Exception {
        BluetoothManager manager = activity.getSystemService(BluetoothManager.class);
        BluetoothAdapter adapter = manager == null ? null : manager.getAdapter();
        if (adapter == null) throw new IOException("设备不支持蓝牙");
        if (Build.VERSION.SDK_INT >= 31 && activity.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)
                != PackageManager.PERMISSION_GRANTED) {
            CompletableFuture<Boolean> grant = new CompletableFuture<>();
            activity.runOnUiThread(() -> {
                if (bluetoothPermission != null || activity.isDestroyed()) {
                    grant.complete(false);
                    return;
                }
                bluetoothPermission = grant;
                activity.requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT}, BLUETOOTH);
            });
            if (!grant.get(90, TimeUnit.SECONDS)) throw new IOException("需要蓝牙连接权限");
        }
        if (!adapter.isEnabled()) throw new IOException("请先开启蓝牙");
        return adapter.getBondedDevices();
    }

    void onPermissions(int request, int[] grants) {
        if (request == BLUETOOTH && bluetoothPermission != null) {
            bluetoothPermission.complete(grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED);
            bluetoothPermission = null;
        }
    }

    private List<UsbSerialPort> ports() throws IOException {
        if (usb == null) throw new IOException("设备不支持 USB 主机模式");
        List<UsbSerialPort> ports = new ArrayList<>();
        for (UsbSerialDriver driver : UsbSerialProber.getDefaultProber().findAllDrivers(usb)) {
            ports.addAll(driver.getPorts());
        }
        return ports;
    }

    private String path(UsbSerialPort port) {
        return port.getDevice().getDeviceName() + "#" + port.getPortNumber();
    }

    private void requirePermission(UsbDevice device) throws Exception {
        if (usb.hasPermission(device)) return;
        String action = activity.getPackageName() + ".USB_PERMISSION." + UUID.randomUUID();
        CompletableFuture<Boolean> result = new CompletableFuture<>();
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                // Ignore all extras, query the USB service directly.
                if (action.equals(intent.getAction())) result.complete(usb.hasPermission(device));
            }
        };
        Intent intent = new Intent(action).setPackage(activity.getPackageName());
        PendingIntent grant = PendingIntent.getBroadcast(activity, 0, intent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_ONE_SHOT);
        Context context = activity.getApplicationContext();
        if (Build.VERSION.SDK_INT >= 33) {
            context.registerReceiver(receiver, new IntentFilter(action), Context.RECEIVER_NOT_EXPORTED);
        } else {
            context.registerReceiver(receiver, new IntentFilter(action));
        }
        try {
            usb.requestPermission(device, grant);
            if (!result.get(90, TimeUnit.SECONDS)) throw new IOException("未获得 USB 设备访问权限");
        } finally {
            context.unregisterReceiver(receiver);
            grant.cancel();
        }
    }

    private TerminalSession serial(UsbSerialPort port, int baud) throws Exception {
        if (baud < 1 || baud > 4_000_000) throw new IOException("波特率无效");
        requirePermission(port.getDevice());
        UsbDeviceConnection connection = usb.openDevice(port.getDevice());
        if (connection == null) throw new IOException("无法打开 USB 设备");
        try {
            port.open(connection);
            port.setParameters(baud, UsbSerialPort.DATABITS_8, UsbSerialPort.STOPBITS_1,
                    UsbSerialPort.PARITY_NONE);
            InputStream input = new InputStream() {
                @Override public int read(byte[] buf, int offset, int len) throws IOException {
                    if (len == 0) return 0;
                    byte[] data = offset == 0 ? buf : new byte[len];
                    int count;
                    do {
                        count = port.read(data, len, 0);
                    } while (count == 0 && port.isOpen());
                    if (count <= 0) return -1;
                    if (offset != 0) System.arraycopy(data, 0, buf, offset, count);
                    return count;
                }
                @Override public int read() throws IOException {
                    byte[] single = new byte[1];
                    return read(single) < 0 ? -1 : single[0] & 255;
                }
            };
            return new ConsoleSession(input, bytes -> port.write(bytes, 5000), port);
        } catch (Exception failure) {
            if (port.isOpen()) port.close();
            else connection.close();
            throw failure;
        }
    }
}
