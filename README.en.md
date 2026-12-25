# WYL Ops

[简体中文](README.md) · English · [Download](#download) · [Features](#features) · [Platform support](#platform-support) · [Temperature](#device-temperature) · [Developer guide](#developer-guide)

**User guides in Chinese**　[Connections, terminals and settings](guides/sessions.md) · [Files, monitoring and remote desktops](guides/files-monitor.md) · [Deployment, networking and troubleshooting](guides/operations.md)

WYL Ops v1.0.1 runs on macOS, Windows, Android, iOS and HarmonyOS NEXT. All five clients can read temperature sensors on a Linux host over SSH. On a Mac, you can also open a [local terminal](#local-terminal-and-monitoring-on-mac) and watch the Mac’s own metrics.

I use WYL Ops on my Mac to manage Linux and Windows servers. In the sidebar, I group them by environment. If all I remember about a machine is the last few digits of its IP address, I can type those into the search box.

![The server list on the left, SSH terminal in the middle and host metrics on the right](screenshots/terminal.png)

When a log entry sends me looking for a config file, I click **SFTP** above the terminal. It opens the files on the host I’m already connected to. If someone else saves a change while I’m editing, WYL Ops keeps my edits and lets me compare the two versions line by line.

## Download

Version 1.0.1 improves terminal focus and wide `docker ps` tables. The monitoring page now includes [processes and services](guides/files-monitor.md#进程与服务).

Choose the v1.0.1 package for your device. The client has a Simplified Chinese interface and runs without Node.js installed. The iOS and HarmonyOS development packages require signing for physical devices.

| Device | Installer | Installation |
| --- | --- | --- |
| Windows 10 or 11, Intel or AMD x64 | [Windows EXE](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-windows-x64.exe) | Run the installer and choose an installation folder. SSH requires Windows OpenSSH Client. |
| Apple silicon Mac, macOS 13 or later | [Apple silicon DMG](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-mac-arm64.dmg) | Open the disk image and drag WYL Ops into Applications. |
| Intel Mac, macOS 13 or later | [Intel DMG](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-mac-x64.dmg) | Open the disk image and drag WYL Ops into Applications. |
| Android 8.0 or later | [Android APK](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-android.apk) | Open the APK (`versionCode 6`) on your phone. Update Android System WebView if prompted. |
| iOS 16 or later | [Unsigned IPA](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-ios-unsigned.ipa) · [Xcode archive](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-ios.xcarchive.zip) | Configure signing and provisioning before installing on an iPhone. Developers can export the archive in Xcode. |
| iOS Simulator | [ARM64 simulator app](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-ios-simulator-arm64.zip) | On an Apple silicon Mac, unzip the app and drag it onto a running simulator. |
| HarmonyOS NEXT (API 12) | [Unsigned release HAP](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-harmonyos-release-unsigned.hap) · [Unsigned simulator debug HAP](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-harmonyos-simulator-debug-unsigned.hap) | Configure signing in DevEco Studio before installing on a physical device. Use the debug package for the simulator. |

To check which Mac you have, open the Apple menu and choose **About This Mac**. Look for the chip or processor name.

[v1.0.1 release notes](https://github.com/wyl1924/wyl-ops/releases/tag/v1.0.1) · [SHA-256 checksums for all files](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/SHA256SUMS.txt) · [Source ZIP](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-source.zip)

The Windows installer is unsigned. Windows may warn that it cannot verify the publisher.

### If macOS cannot verify WYL Ops on first launch

The Mac builds have ad hoc signatures and have not been notarized by Apple. If macOS says Apple cannot verify WYL Ops, **first confirm that you trust the source and that the download has not been tampered with**.

1. Click **Done** in the alert.
2. Open **System Settings** → **Privacy & Security** and scroll down to **Security**.
3. Find WYL Ops and click **Open Anyway**. If prompted again, click **Open**.

See [Apple’s guide to safely opening apps on your Mac](https://support.apple.com/en-us/102445).

## Platform support

| Client | Connections and tools | Limitations |
| --- | --- | --- |
| macOS | Local terminal and metrics, SSH, SFTP/SCP, Telnet, RDP, VNC, tunnels and serial consoles | Local temperature readings depend on the hardware. Mounting a remote folder in Finder requires macFUSE and sshfs. |
| Windows | System OpenSSH, SFTP/SCP, Telnet, RDP, VNC and tunnels | No local shell or local temperature monitor. The client lists COM ports but cannot open serial sessions yet. |
| Android | Built-in SSH, SFTP, Telnet, jump hosts, tunnels, RDP, USB serial and paired classic Bluetooth SPP devices | File transfers use the system picker. Serial consoles require compatible hardware and permission to access it. |
| iOS | SSH with password or Ed25519 authentication, SFTP, Telnet, TCP, DNS, HTTP and TLS diagnostics | RDP, VNC, SSH tunnels, general serial access and local ICMP ping are unavailable. |
| HarmonyOS NEXT | Native libssh2, SFTP, Telnet, TCP, DNS, HTTP and TLS diagnostics | RDP, VNC, SSH tunnels, general serial access and local ICMP ping are unavailable. |

Mobile clients show the temperature of the selected Linux host. For connectivity checks on iOS and HarmonyOS, test a TCP port or run ping from a connected Linux host. All five clients can upload, download and relay folders over SFTP. Desktop clients support split panes, SCP, remote editing and byte-level resume. Mobile clients resume folder jobs between files. HarmonyOS devices without a folder picker import and export folders as ZIP archives.

## Local terminal and monitoring on Mac

Click **本机终端** in the sidebar to open your login shell in your home directory. You can use it without SSH, Remote Login or stored credentials. Click the same entry to return to an open session.

The right panel shows CPU usage, device temperature, memory, system disk usage and network throughput. In a narrow window, click **展开设备看板** to reopen it. Click **监控** above the terminal for graphs, system information and alerts. Samples refresh every five seconds by default while the terminal or its dashboard is visible. Exiting the shell stops sampling. Reopening starts a new shell without replaying commands.

WYL Ops excludes local input from its command history. Your shell's own history settings still apply. Memory use is an estimate excluding file cache. Disk use reflects APFS shared space. Network totals include all non-loopback interfaces.

## First connection

For SSH, click **新建连接** (New connection) at the bottom left and enter the host, port and username. Verify the host fingerprint with your administrator the first time you connect. For RDP, click **Windows 远程桌面** (Windows Remote Desktop) in the sidebar. You can also [import existing connections](#importing-and-exporting-connections).

The 25 desktop screenshots below were taken on macOS. Host addresses, account names and some paths are hidden. See also the [iPhone simulator screenshot](#iphone-simulator).

## Features

This list covers the full product. See [platform support](#platform-support) for differences between clients. The Chinese guides cover [terminals](guides/sessions.md), [files and monitoring](guides/files-monitor.md) and [deployments and diagnostics](guides/operations.md).

| Area | What you can do |
| --- | --- |
| Connections | Group hosts by project and environment, search recent and favorite hosts, save workspaces and import or export connections in bulk. |
| [Local Mac terminal](#local-terminal-and-monitoring-on-mac) | Open an interactive login shell as the current user, resize it and monitor the Mac without SSH. |
| SSH terminal | Open tabs, split panes vertically or horizontally, use focus mode and set up keepalives and reconnection attempts. Running a command on multiple hosts requires confirmation. |
| Commands and recording | Search 31 built-in command notes, define commands with parameters, use completion, history and macros, and record or replay terminal output. |
| File transfers | Use SFTP or SCP in two or four panes. Drag files and folders, set the number of concurrent transfers, resume SFTP transfers, copy between servers via the client and verify SHA-256 checksums. |
| Remote editing | Preview files, choose a text encoding, highlight syntax and compare changes line by line. The editor checks for remote changes before saving. |
| [Device temperature](#device-temperature) | Track the current temperature in °C, its sensor source and recent readings on a local Mac or a Linux host reached over SSH from any client. |
| Monitoring and alerts | Track CPU, load, memory, filesystem usage, disk I/O and traffic by interface. Set alert thresholds, durations and recovery conditions. |
| [Processes and services](guides/files-monitor.md#进程与服务) | Sort by CPU or memory, list running services, and confirm the device and target before ending a process or stopping a service. |
| Service diagnostics | Inspect systemd unit status, exit details, logs, processes, listening ports and free disk space. |
| Network diagnostics | Run ping, TCP port tests, DNS queries and traceroute. Inspect HTTP timings and TLS certificates. Run MTR and packet captures on a connected Linux host and download PCAP files. |
| SSH tunnels | Set up local and remote forwarding, a SOCKS5 proxy or a ProxyJump chain. Open web pages through a local tunnel. |
| Remote desktops | Connect over RDP or VNC, directly or through an SSH gateway. RDP supports Chinese input, clipboard sharing and file transfers. |
| Other connections and mounts | Use Telnet, serial consoles and SSHFS mounts on macOS, subject to hardware, platform and local tool requirements. |
| Offline installation | Identify the target system, verify DEB or RPM packages, check dependencies and confirm installation. The client cleans up temporary files afterward. |
| Environment setup | Inspect installed runtimes and middleware, select packages and sources, run preflight checks, review scripts, deploy and verify the results on each host. |
| Deployments | Configure environments, verify packages, check each host, confirm production releases, roll out updates, review health checks and roll back application packages. |
| Workspaces and offline demo | Save sessions, split layouts and SFTP directories. Explore the interface with sample data in offline demo mode, which blocks live connections. |
| Credentials and preferences | Verify host fingerprints, optionally store credentials locally with encryption, choose light or dark mode, select a terminal palette and check for shortcut conflicts. |

## Windows Remote Desktop

Some Windows Server 2019 hosts select an ECDHE suite that requires a signature even though their certificate only permits key encipherment. When the desktop or Android client detects this mismatch, it can retry the probe once using TLS 1.2 with RSA and AES-GCM. If you see the RSA notice, verify the SHA-256 fingerprint with your administrator before accepting it for the current tab. RSA key exchange lacks [forward secrecy](https://www.rfc-editor.org/rfc/rfc9325.html#section-4.1). If the server disallows these suites, ask the administrator to bind an RDP certificate that permits digital signatures and server authentication. Keep NLA enabled.

After a network interruption, the client waits for connectivity and retries up to three times by default. You can adjust or disable retries in Preferences. Authentication failures and certificate changes stop reconnection.

Each RDP session opens in its own tab. The toolbar lets you fit the desktop to the window, switch to 1:1 scaling, send `Ctrl+Alt+Del` or open Task Manager.

![Windows desktop and RDP toolbar](screenshots/rdp.png)

Use the Chinese input button to type with your local input method and send text to the cursor on Windows. File transfers require the option to be enabled in the connection settings and clipboard redirection to be allowed on the remote system.

## Host monitoring and alerts

The root filesystem in this screenshot is **90%** full with **5.99 GiB** free. The timestamp in the lower right shows when the client last collected a sample.

![CPU, memory, network throughput and root filesystem usage](screenshots/monitor.png)

### Processes and services

Open **监控 → 进程与服务** (Monitor → Processes and services) for a live view similar to `top`. Search by process name, PID or user. **运行中的服务** lists running systemd system services on Linux or launchd jobs for the current Mac user.

Choose **结束进程** (End process) or **停止服务** (Stop service), then check the device and target before confirming. WYL Ops uses the current account’s permissions without elevation. On macOS, it sends SIGTERM to the current instance, which launchd may start again.

### Device temperature

Check the temperature and sensor source in the terminal’s right panel or in **监控 → 实时概览** (Monitor → Overview). Open **CPU 与负载** (CPU and load) to compare temperature and CPU utilization over time. On mobile, tap the temperature or **监控** above the terminal. The screenshot above shows an earlier version.

- **Local Mac** readings come from a bundled, read-only utility that queries AppleSMC for CPU sensors. Depending on your Mac, the label may identify a package, average, core or proximity sensor. No additional temperature software is required.
- **Linux over SSH** works on all five clients. WYL Ops reads `/sys/class/hwmon` and `/sys/class/thermal` over the current SSH connection. It selects the highest reading among identified CPU sensors. If it cannot identify a CPU sensor, it shows the highest other valid reading and its source. No agent or `lm-sensors` installation is required.
- **不可用** means the reading is unavailable. Some machines, VMs and containers expose no readable sensors, or the current user may lack access. Missing readings leave gaps in the graph while other metrics continue to update. Sensors visible inside a container may belong to the host.

The dashboard samples the selected session every five seconds by default and retains the latest 40 samples. You can pause, resume or refresh it manually. Alert rules cover CPU usage, memory usage, system disk usage and inbound network traffic. Temperature is available for display only.

### CPU and memory

The CPU panel shows current utilization alongside the 1-, 5- and 15-minute load averages. The graph below tracks utilization over time.

![CPU utilization and load averages](screenshots/cpu.png)

The memory panel lists total physical memory, memory in use and estimated available memory.

![Memory usage over time](screenshots/memory.png)

### Alert rules

The disk rule below fires when root filesystem usage stays at or above 85% for 10 seconds. It clears at 80%. You can mute or disable individual rules.

![Alert and recovery thresholds for CPU, memory and disk usage](screenshots/alerts.png)

## Service diagnostics

Select a host, enter the systemd unit name and choose how many recent log lines to read. The form below requests 50 lines. The check reads service information without changing configuration or restarting the service.

![Service name and log line count](screenshots/service.png)

## Network diagnostics and SSH tunnels

### Ping and DNS

If a site loads on your computer but the server cannot reach it, use the selector in the upper right to run the same test from each machine.

![Ping destination, count, interval and timeout](screenshots/ping.png)

Compare the IP addresses the two machines resolve for the same hostname. You can specify both the DNS record type and the resolver.

![DNS record type and resolver](screenshots/dns.png)

### HTTP timing and TLS certificates

The HTTP test reports DNS lookup time, TCP connection time, TLS handshake time, time to first byte and total request time.

![HTTP request URL and method](screenshots/http.png)

The certificate check reports whether the hostname matches, who issued the certificate, how many days remain before expiry and the SHA-256 fingerprint.

![TLS hostname and port](screenshots/tls.png)

### SSH tunnels

The tunnel manager lists active forwards, port conflicts and jump hosts. New tunnels listen on the loopback address by default.

![SSH tunnels and ProxyJump settings](screenshots/tunnels.png)

## File transfers

Choose **选择文件夹上传** to upload a folder, or select a remote folder and choose **下载** to download it. Empty folders and subdirectories are preserved. You can rename the incoming folder or merge it while skipping or replacing matching files. Merging keeps unrelated destination files.

On desktop, drag folders between panes. Use the 2×2 grid to relay a folder between connected hosts. On mobile, select a remote folder, choose **中转文件夹**, then specify the target host and parent directory. The queue shows overall progress, speed, estimated time remaining and skipped entries.

![SFTP and SCP file browser controls](screenshots/files.png)

Preferences include the monitoring interval and a file conflict option. In this version, check the transfer queue for confirmation prompts even after choosing a preference.

![Sampling interval and SFTP file conflict settings](screenshots/transfers.png)

## Application deployments and rollback

The project overview lists environments, linked hosts, the latest package and the number of releases.

In **项目部署 → 环境部署**, choose an environment and target hosts, then add components such as OpenJDK, Nginx, Redis, MySQL or DM. Check the hosts and packages, review the installation scripts and confirm deployment. You can then inspect verification results and deployment history for each host.

![Project overview](screenshots/project.png)

Only hosts you select on the deployment page receive the update. Switching to an SSH tab to read logs leaves that selection intact.

![A connected host in the development environment with its deployment checkbox still clear](screenshots/deploy.png)

1. Choose the environment, package and hosts. Run the preflight checks again if any of these change.
2. Confirm production releases before proceeding. The client updates one host at a time. If a health check fails, the remaining hosts keep their current version.
3. To roll back, select the release and verify its backup. You can then restore the application package and restart the service. Database migrations and system package changes need separate handling.

### Offline package installation

For a server without internet access, upload DEB or RPM packages from your computer. The client checks the target system and dependencies, then waits for confirmation before installing.

![Offline installation steps from system detection to cleanup](screenshots/offline.png)

## Command library and terminal recordings

The library groups commands by system, processes, storage, networking, logs and containers. To check disk space, for example, search for `df` and insert the command into the terminal. Edit the arguments as needed and press Enter to run it.

![Built-in commands, favorites and insert buttons](screenshots/commands.png)

Recording is off by default. Once you start a recording, you can replay it locally or export it as asciinema v2 (`.cast`) or RTF. Playback sends no commands to the server.

![Local recording list and playback panel](screenshots/playback.png)

## Importing and exporting connections

Open the connection import tool to load a JSON file or paste connection details copied from XTerminal.

![Tools for network checks, server maintenance, connections and remote desktops](screenshots/tools.png)

The importer checks for duplicates by protocol, host, port and username. Exports include host addresses and usernames but omit passwords, private key material, passphrases and command history.

![Connection import, duplicate checks and export settings](screenshots/import.png)

## Preferences

### SSH keepalives and reconnection

Set the retry limit to `0` to reconnect manually. Reconnecting does not rerun commands from the previous session.

![Timeout, keepalive interval and retry limit](screenshots/heartbeat.png)

### Appearance and terminal colors

Choose a light or dark theme, or follow the system setting.

![Theme and contrast options](screenshots/theme.png)

The terminal has separate settings for font size, cursor shape, scrollback and colors. Each of the five palettes previews how log entries will look.

![Terminal settings and five color previews](screenshots/colors.png)

### Keyboard shortcuts

On macOS, `⌘B` toggles the host list and `⌘I` toggles the metrics panel by default. When you edit a shortcut, the app checks for duplicate bindings and conflicts with terminal control keys.

![Shortcuts for search, split panes, the host list and metrics](screenshots/shortcuts.png)

## Developer guide

The repository contains the [frontend](src/), [desktop client](desktop/), [Android](android/), [iOS](ios/) and [HarmonyOS NEXT](harmonyos/) projects, and [tests](tests/).

The [interface prototypes](design-src/README.en.md) use sample data. You can preview them separately from the app.

### Run the desktop app from source

Install Node.js 22.12 or later, npm and the system OpenSSH client. Run these commands from the project root. The macOS build was tested with Node.js 22.14. On a Mac, install Xcode Command Line Tools first (`xcode-select --install`). The `npm ci` postinstall step uses `xcrun clang` to compile the bundled temperature utility.

```bash
npm ci
npm run build
npm run desktop
```

`npm run dev` starts the frontend development server only. Use the Electron desktop app to connect to a server. Verify the SSH host fingerprint with your administrator before accepting it.

### Build and test

Run these commands from the project root. Run `npm ci` before your first build.

| Task | Command |
| --- | --- |
| Check types | `npm run typecheck` |
| Run local tests | `npm test` |
| Test SFTP navigation, drag and drop, folder resume and relay | `npm run test:sftp-navigation` |
| Check the Electron UI after building | `./node_modules/.bin/electron scripts/verify-ui.mjs` |
| Run Linux integration tests with Docker and the test images | `npm run test:linux` |
| Test the Mac terminal and dashboard in Electron | `npm run test:mac-local` |
| Build the macOS app bundle | `npm run pack:mac` |
| Package the macOS app | `npm run dist:mac` |
| Build the installer on Windows | `npm run dist:win` |
| Run Android unit tests and build a debug APK | `npm run build && ./android/gradlew -p android testDebugUnitTest assembleDebug` |
| Build and sync only the web assets for iOS and HarmonyOS | `npm run sync:mobile` |
| Test the iOS Swift core library | `npm run test:ios` |
| Build a debug app for the iOS Simulator | `bash ios/scripts/build-ios.sh` |
| Build an unsigned HarmonyOS NEXT release HAP | `bash harmonyos/scripts/build-harmonyos.sh release` |
| Build an unsigned HarmonyOS NEXT debug HAP | `bash harmonyos/scripts/build-harmonyos.sh debug` |

### Mobile projects

The iOS and HarmonyOS builds are for development. Sign the IPA or HAP before installing it on a physical device. Both scripts sync the web assets automatically.

- **Android** requires JDK 17 and Android SDK 35. On Windows, replace `./android/gradlew` with `android\gradlew.bat`.
- **iOS** requires Xcode on a Mac for local simulator builds. You can also run [Package iOS](.github/workflows/package-ios.yml) manually in GitHub Actions to produce a simulator app for Apple silicon, an unsigned IPA and an Xcode archive. To test on an iPhone, open `ios/WylOps.xcodeproj` in Xcode and configure signing.
- **HarmonyOS NEXT** was built with Command Line Tools 6.1.1.280 for macOS and JDK 17. Set `HARMONY_CLI` to the extracted `command-line-tools` directory. On the first build, the [native dependency script](harmonyos/scripts/build-native-deps.sh) downloads and verifies OpenSSL and libssh2, then compiles both libraries for ARM64 and x86_64. The release and debug HAP files include both architectures. The default output directory is `release/mobile-1.0.1/`.

On macOS, the [Xcode helper](scripts/install-xcode-to-wyl.sh) reuses an existing Xcode installation or calls `xcodes` before building the simulator app. The [DevEco Studio helper](scripts/install-deveco-from-archive.sh) accepts a local DMG or ZIP file and starts the HarmonyOS build. Set `WYL_INSTALL_ROOT` to choose where new tools are installed.

### iPhone simulator

This screenshot shows the first launch of an earlier build on an iPhone simulator. Tap **新建连接** to add a server or **启用离线演示模式** to explore the app offline.

<img src="screenshots/ios-simulator.png" width="330" alt="WYL Ops on an iPhone simulator with options to add a host or try the offline demo">

## Test coverage

Terminal regression checks cover the first prompt and keystroke, reconnection, split panes and narrow windows. Process controls include checks for confirming and cancelling a stop request. The following results are from v1.0.0.

- On an M4 Mac, we checked local shell input and output, window interaction, sampling, pause, refresh, exit and reopening. We read real CPU temperatures. The Intel build ran under Rosetta on that Mac. Sensor behavior on Intel hardware still needs verification.
- A loopback SSH test with simulated Linux sensor files covered CPU priority, fallback sensors and missing readings. On real hosts, sensor access depends on drivers and permissions.
- The Windows installer ran and opened a window on GitHub Actions. Android JVM and iOS Swift core tests ran locally. Physical phones, serial and Bluetooth devices, live SSHFS mounts and remote desktop servers still require testing in the target environment.

## Report a problem

When [reporting a bug](https://github.com/wyl1924/wyl-ops/issues), include the OS version, steps to reproduce the problem and what happened. Please remove host addresses, account names, credentials and business data from screenshots.
