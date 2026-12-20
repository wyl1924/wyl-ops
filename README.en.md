# WYL Ops

[简体中文](README.md) · **English**

**Check Linux over SSH. Open Windows in the next tab.**

WYL Ops is a Chinese-language operations client. Group hosts by project and environment, follow live metrics beside your shell, and open file transfers, service diagnostics or deployments in the same window.

![SSH terminal between the host tree and the live metrics panel](screenshots/terminal.png)

> This repository is a product tour with 25 screenshots from the macOS client. Some views are cropped or redacted to protect host, account and file details. The repository does not include source code or installers.

## Features

| Area | Capabilities |
| --- | --- |
| Connections | Projects, environment groups, search, favorites, recent hosts, saved workspaces, bulk JSON import, redacted export and XTerminal clipboard import |
| SSH terminal | Tabs, horizontal and vertical splits, focus mode, confirmation before sending input to multiple hosts, keepalives and reconnects |
| Commands and playback | 31 built-in command notes, parameterized commands, completion, history, macros, semantic highlighting, manual recording, read-only playback, `.cast` and RTF export |
| File transfers | SFTP, SCP, two or four panes, drag and drop, concurrent queues, resumable SFTP, host-to-host transfers via the client and SHA-256 checks |
| Remote editing | Multiple encodings, syntax highlighting, conflict detection on save, line-by-line diffs, text and media previews |
| Monitoring | CPU, load averages, memory, filesystem capacity, disk I/O, per-interface traffic, sustained thresholds, muting and recovery notifications |
| Service diagnostics | Read-only inspection of systemd status, exit details, logs, processes, listening ports and free space |
| Network diagnostics | Local and remote ping, TCP, DNS, traceroute, MTR, HTTP timing, TLS certificates, time- and size-limited captures and PCAP downloads |
| Tunnels and jump hosts | Local and remote SSH forwarding, dynamic SOCKS5, ProxyJump chains and a browser for local tunnels |
| Remote desktops | Embedded Windows RDP, VNC, SSH gateways, direct Chinese input for RDP, clipboard and file transfer |
| Devices and mounts | Telnet, serial consoles and macOS SSHFS mounts. Availability depends on the operating system, hardware and installed tools |
| Offline installation | DEB and RPM packages, target detection, dependency checks, verification, change confirmation and temporary file cleanup |
| Deployments | Per-environment settings, package verification, per-host preflight checks, production confirmation, rolling updates, health checks, release history and package rollback |
| Credentials and preferences | Host fingerprint verification, optional encrypted local credential storage, shortcut conflict checks, light and dark themes and five terminal palettes |

## Windows in a tab

This is a connected RDP session. The toolbar switches between fit-to-window and original resolution, sends `Ctrl+Alt+Del`, opens Task Manager and supports direct Chinese text input.

![Connected Windows desktop with Chinese input, clipboard and file transfer controls](screenshots/rdp.png)

## From disk usage to an alert rule

The terminal sidebar shows the root filesystem at **90%**. The full dashboard shows **5.99 GiB** free. Check the timestamp at the bottom right to see how recent the sample is.

![CPU, memory, network throughput and free space on the root filesystem](screenshots/monitor.png)

<details>
<summary><strong>View CPU, memory and alert rules</strong></summary>

![Current CPU usage and 1-, 5- and 15-minute load averages](screenshots/cpu.png)

![Total, used and estimated available memory](screenshots/memory.png)

The rule shown below triggers after 10 seconds at or above 85% usage and clears when usage falls to 80%.

![Trigger and recovery thresholds for CPU, memory and disk usage](screenshots/alerts.png)

</details>

## Read-only service checks and network diagnostics

Choose a systemd unit and a log line count to inspect status, processes, ports and recent logs. The check leaves configuration and service state unchanged.

![Service inspection form set to 50 log lines](screenshots/service.png)

<details>
<summary><strong>View ping, DNS, HTTP, TLS and SSH tunnels</strong></summary>

If your laptop reaches a service but the server cannot, check the test source in the upper right and compare resolution and connectivity from both ends. The screenshots show the setup forms.

![Ping source, destination, count, interval and timeout](screenshots/ping.png)

![DNS record type and resolver selection](screenshots/dns.png)

![HTTP method and timing breakdown for DNS, TCP, TLS and first byte](screenshots/http.png)

![TLS host, port and certificate check](screenshots/tls.png)

![SSH tunnel manager and jump host configuration](screenshots/tunnels.png)

</details>

## File transfers and deployments

Switch between SFTP and SCP, or change the two-pane browser to a four-pane grid. The screenshot shows both toolbars with directory contents cropped out.

![Local and remote toolbars, upload button and layout controls](screenshots/files.png)

Deployment targets stay selected when you switch SSH tabs to read logs. In this development environment the host is connected but unchecked. Neither preflight checks nor deployment have started.

![Five stages from deployment setup to result verification](screenshots/deploy.png)

Changing the package, targets or environment settings requires fresh checks. Production deployments require confirmation. Hosts update one at a time. A failed health check stops the rollout before the next host. Manual rollback restores a verified application package and restarts its service. Database migrations and system software changes remain in place.

<details>
<summary><strong>View project details, offline installation and file conflict settings</strong></summary>

![Environments, linked hosts, latest package and release count](screenshots/project.png)

![Five steps for offline DEB or RPM installation](screenshots/offline.png)

![File conflict policy and monitoring interval](screenshots/transfers.png)

</details>

## Commands, sessions and preferences

Search the command library, insert a command into the terminal and edit its arguments. The command runs when you press Enter.

![Command notes grouped by system, processes, storage, networking, logs and containers](screenshots/commands.png)

<details>
<summary><strong>View tools, session import and terminal playback</strong></summary>

![Tools for networking, maintenance, terminal workflows and remote desktops](screenshots/tools.png)

The import wizard validates entries and checks for duplicates. The JSON shown is the app’s built-in format hint. Recording starts manually. Playback sends no commands to the server.

![Bulk session import, validation and redacted export](screenshots/import.png)

![Local recordings and read-only player](screenshots/playback.png)

</details>

<details>
<summary><strong>View reconnect settings, themes, palettes and shortcuts</strong></summary>

Reconnecting never replays the last command. You can customize the terminal font, color palette and keyboard shortcuts independently.

![Connection timeout, keepalive interval and reconnect limit](screenshots/heartbeat.png)

![Dark, light, system and contrast settings](screenshots/theme.png)

![Font, scrollback and five terminal color palettes](screenshots/colors.png)

![Keyboard shortcuts for split panes, the host tree and the metrics panel](screenshots/shortcuts.png)

</details>

## Platforms and feedback

This tour shows the macOS desktop client. Work is also underway for Windows, Android, iOS and HarmonyOS NEXT. Feature coverage and testing vary by platform.

Share your on-call workflow in [GitHub Issues](https://github.com/wyl1924/wyl-ops/issues). Please remove host addresses, credentials and business data from any screenshots you share.
