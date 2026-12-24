# WYL Ops

[简体中文](README.md) · English · [Download](#download) · [Features](#features) · [Developer guide](#developer-guide)

I use WYL Ops on my Mac to manage Linux and Windows servers. In the sidebar, I group them by environment. If all I remember about a machine is the last few digits of its IP address, I can type those into the search box.

![The server list on the left, SSH terminal in the middle and host metrics on the right](screenshots/terminal.png)

When a log entry sends me looking for a config file, I click **SFTP** above the terminal. It opens the files on the host I’m already connected to. If someone else saves a change while I’m editing, WYL Ops keeps my edits and lets me compare the two versions line by line.

## Download

Choose the installer for your device. You can use the app without installing Node.js or running any terminal commands. The interface is in Simplified Chinese.

| Device | Installer | Installation |
| --- | --- | --- |
| Windows 10 or 11, Intel or AMD x64 | [Windows EXE](https://github.com/wyl1924/wyl-ops/releases/download/v0.1.2/WYL-Ops-0.1.2-windows-x64.exe) | Run the installer and choose an installation folder. SSH requires Windows OpenSSH Client. |
| Apple silicon Mac, macOS 13 or later | [Apple silicon DMG](https://github.com/wyl1924/wyl-ops/releases/download/v0.1.3/WYL-Ops-0.1.3-mac-arm64.dmg) | Open the disk image and drag WYL Ops into Applications. |
| Intel Mac, macOS 13 or later | [Intel DMG](https://github.com/wyl1924/wyl-ops/releases/download/v0.1.3/WYL-Ops-0.1.3-mac-x64.dmg) | Open the disk image and drag WYL Ops into Applications. |
| Android 8.0 or later | [Android APK](https://github.com/wyl1924/wyl-ops/releases/download/v0.1.2/WYL-Ops-0.1.2-android.apk) | Open the APK on your phone. Update Android System WebView if prompted. |

To check which Mac you have, open the Apple menu and choose **About This Mac**. Look for the chip or processor name.

[Mac 0.1.3 release notes](https://github.com/wyl1924/wyl-ops/releases/tag/v0.1.3) · [Mac SHA-256](https://github.com/wyl1924/wyl-ops/releases/download/v0.1.3/SHA256SUMS.txt)

[0.1.2 release notes](https://github.com/wyl1924/wyl-ops/releases/tag/v0.1.2) · [SHA-256 checksums](https://github.com/wyl1924/wyl-ops/releases/download/v0.1.2/SHA256SUMS.txt)

The Mac builds have ad hoc signatures and have not been notarized by Apple. The Windows installer is unsigned. Your system may warn that it cannot verify the publisher.

## Local terminal and monitoring on Mac

Click **本机终端** in the sidebar to open your login shell in your home directory. You can use it without SSH, Remote Login or stored credentials. Click the same entry to return to an open session.

The sidebar shows CPU, memory, system disk usage and network throughput. Click **监控** above the terminal for graphs, system information and alerts. Samples refresh every five seconds by default while the terminal or its dashboard is visible. Exiting the shell stops sampling. Reopening starts a new shell without replaying commands.

WYL Ops excludes local input from its command history. Your shell's own history settings still apply. Memory use is an estimate excluding file cache. Disk use reflects APFS shared space. Network totals include all non-loopback interfaces.

## First connection

For SSH, click **新建连接** (New connection) at the bottom left and enter the host, port and username. Verify the host fingerprint with your administrator the first time you connect. For RDP, click **Windows 远程桌面** (Windows Remote Desktop) in the sidebar. You can also [import existing connections](#importing-and-exporting-connections).

The 25 desktop screenshots below were taken on macOS. Host addresses, account names and some paths are hidden. See also the [iPhone simulator screenshot](#iphone-simulator).

## Features

| Area | What you can do |
| --- | --- |
| Connections | Group hosts by project and environment, search recent and favorite hosts, save workspaces and import or export connections in bulk. |
| SSH terminal | Open tabs, split panes vertically or horizontally, use focus mode and set up keepalives and reconnection attempts. Running a command on multiple hosts requires confirmation. |
| Commands and recording | Search 31 built-in command notes, define commands with parameters, use completion, history and macros, and record or replay terminal output. |
| File transfers | Use SFTP or SCP in two or four panes. Drag files, set the number of concurrent transfers, resume SFTP transfers, copy between servers via the client and verify SHA-256 checksums. |
| Remote editing | Preview files, choose a text encoding, highlight syntax and compare changes line by line. The editor checks for remote changes before saving. |
| Monitoring and alerts | Track CPU, load, memory, filesystem usage, disk I/O and traffic by interface. Set alert thresholds, durations and recovery conditions. |
| Service diagnostics | Inspect systemd unit status, exit details, logs, processes, listening ports and free disk space. |
| Network diagnostics | Run ping, TCP port tests, DNS queries and traceroute. Inspect HTTP timings and TLS certificates. Run MTR and packet captures on a connected Linux host and download PCAP files. |
| SSH tunnels | Set up local and remote forwarding, a SOCKS5 proxy or a ProxyJump chain. Open web pages through a local tunnel. |
| Remote desktops | Connect over RDP or VNC, directly or through an SSH gateway. RDP supports Chinese input, clipboard sharing and file transfers. |
| Other connections and mounts | Use Telnet, serial consoles and SSHFS mounts on macOS, subject to hardware, platform and local tool requirements. |
| Offline installation | Identify the target system, verify DEB or RPM packages, check dependencies and confirm installation. The client cleans up temporary files afterward. |
| Deployments | Configure environments, verify packages, check each host, confirm production releases, roll out updates, review health checks and roll back application packages. |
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

Local files appear on the left and remote files on the right. Select the 2×2 grid to browse four directories at once. You can resume interrupted SFTP transfers from the queue.

![SFTP and SCP file browser controls](screenshots/files.png)

The monitoring and transfer preferences control the sampling interval and how SFTP handles files with the same name. The client shown here asks before overwriting a file.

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

Install Node.js 22.12 or later, npm and the system OpenSSH client. Run these commands from the project root. The macOS build was tested with Node.js 22.14.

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
- **HarmonyOS NEXT** was built with Command Line Tools 6.1.1.280 for macOS and JDK 17. Set `HARMONY_CLI` to the extracted `command-line-tools` directory. On the first build, the [native dependency script](harmonyos/scripts/build-native-deps.sh) downloads and verifies OpenSSL and libssh2, then compiles both libraries for ARM64 and x86_64. The release and debug HAP files include both architectures. The default output directory is `release/mobile-0.1.2/`.

On macOS, the [Xcode helper](scripts/install-xcode-to-wyl.sh) reuses an existing Xcode installation or calls `xcodes` before building the simulator app. The [DevEco Studio helper](scripts/install-deveco-from-archive.sh) accepts a local DMG or ZIP file and starts the HarmonyOS build. Set `WYL_INSTALL_ROOT` to choose where new tools are installed.

### iPhone simulator

This is the first launch of 0.1.0 on an iPhone simulator. Tap **新建连接** to add a server or **启用离线演示模式** to explore the app offline.

<img src="screenshots/ios-simulator.png" width="330" alt="WYL Ops on an iPhone simulator with options to add a host or try the offline demo">

## Report a problem

When [reporting a bug](https://github.com/wyl1924/wyl-ops/issues), include the OS version, steps to reproduce the problem and what happened. Please remove host addresses, account names, credentials and business data from screenshots.
