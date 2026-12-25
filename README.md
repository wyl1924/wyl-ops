# WYL Ops

简体中文 · [English](README.en.md) · [下载客户端](#下载客户端) · [功能清单](#功能清单) · [平台差异](#平台差异) · [设备温度](#设备温度) · [开发者指南](#开发者指南)

**使用手册**　[连接、终端与设置](guides/sessions.md) · [文件、监控与远程桌面](guides/files-monitor.md) · [部署、网络与排查](guides/operations.md)

WYL Ops v1.0.1 提供 macOS、Windows、Android、iOS 和 HarmonyOS NEXT 客户端。五个平台都能通过 SSH 查看 Linux 主机的温度与来源。Mac 用户也可以直接打开[本机终端](#这台-mac-的终端与监控)，同时查看这台电脑的运行状态。

我平时在 Mac 上用 WYL Ops 管服务器。常连的 Linux 和 Windows 机器都放在左边，按开发、测试、生产分了组。有时候记不清机器名，只记得 IP 的最后几位，输进去也能搜到。

![WYL Ops 主窗口，左侧是服务器列表，中间是 SSH 终端，右侧是设备看板](screenshots/terminal.png)

看日志时想顺手翻一下配置文件，点终端上方的「SFTP」就能打开这台机器的目录。要是你改到一半，别人先保存了，WYL Ops 会保留你写的内容，让你对照一下两边分别改了哪几行。

## 下载客户端

v1.0.1 改进了终端光标定位和超宽 `docker ps` 表格的显示，并在「监控」中新增[进程与服务](guides/files-monitor.md#进程与服务)。

选择对应系统的 v1.0.1 安装包。使用客户端无需安装 Node.js。iOS 和鸿蒙提供开发包，真机安装前需要签名。

| 电脑或手机 | 下载安装包 | 安装方法 |
| --- | --- | --- |
| Windows 10 / 11，64 位 Intel 或 AMD | [Windows 安装程序](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-windows-x64.exe) | 双击 EXE，按提示选择安装目录。连接 SSH 需要系统的 OpenSSH 客户端 |
| Mac，Apple 芯片（M 系列） | [Mac 版 DMG](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-mac-arm64.dmg) | macOS 13 及以上。打开 DMG，把 WYL Ops 拖进「应用程序」 |
| Mac，Intel 处理器 | [Intel Mac 版 DMG](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-mac-x64.dmg) | macOS 13 及以上。打开 DMG，把 WYL Ops 拖进「应用程序」 |
| Android 8.0 及以上 | [安卓版 APK](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-android.apk) | 打开 APK 安装（`versionCode 6`）。如果提示更新 Android System WebView，请先更新 |
| iOS 16 及以上 | [未签名 IPA](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-ios-unsigned.ipa) · [Xcode 归档](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-ios.xcarchive.zip) | 真机使用前需配置签名和描述文件。归档供开发者在 Xcode 中导出 |
| iOS 模拟器 | [ARM64 模拟器包](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-ios-simulator-arm64.zip) | 在 Apple 芯片 Mac 上解压，将应用拖进已启动的 iOS 模拟器 |
| 鸿蒙 HarmonyOS NEXT（API 12） | [未签名发布 HAP](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-harmonyos-release-unsigned.hap) · [未签名模拟器调试 HAP](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-harmonyos-simulator-debug-unsigned.hap) | 在 DevEco Studio 中配置签名后安装到真机。调试包供模拟器使用 |

Mac 上点左上角的苹果菜单，打开「关于本机」，就能看到芯片或处理器型号。

[v1.0.1 发布说明](https://github.com/wyl1924/wyl-ops/releases/tag/v1.0.1) · [全部文件的 SHA-256 校验值](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/SHA256SUMS.txt) · [下载源码](https://github.com/wyl1924/wyl-ops/releases/download/v1.0.1/WYL-Ops-1.0.1-source.zip)

Windows 版没有代码签名证书，首次打开时系统可能会提示无法验证开发者。

### Mac 首次打开时提示「Apple 无法验证」

Mac 版仅做了本地签名，未经 Apple 公证。如果首次打开 WYL Ops 时看到「Apple 无法验证」的提示，**请先确认安装包来源可信且未被篡改**，再按以下步骤操作。

1. 点击弹窗中的「完成」。
2. 打开「系统设置」→「隐私与安全性」，向下滚动到「安全性」。
3. 找到 WYL Ops，点击「仍要打开」。如果系统再次询问，点击「打开」。

详见 [Apple 官方说明](https://support.apple.com/zh-cn/102445)。

## 平台差异

| 客户端 | 连接与操作 | 使用限制 |
| --- | --- | --- |
| macOS | 本机终端与监控、SSH、SFTP/SCP、Telnet、RDP、VNC、隧道、串口 | 本机温度取决于硬件。将远程目录挂载到访达需另装 macFUSE 和 sshfs |
| Windows | 系统 OpenSSH、SFTP/SCP、Telnet、RDP、VNC、隧道 | 没有本机 Shell 和本机温度入口。能枚举 COM 端口，暂不能打开串口会话 |
| Android | 内置 SSH、SFTP、Telnet、跳板链、隧道、RDP、USB 串口和已配对的经典蓝牙 SPP | 文件通过系统选择器读写。串口需要兼容设备和访问权限 |
| iOS | SSH 密码或 Ed25519 私钥认证、SFTP、Telnet、TCP、DNS、HTTP 和 TLS 诊断 | 暂无 RDP、VNC、SSH 隧道、通用串口和本机 ICMP Ping |
| HarmonyOS NEXT | 原生 libssh2、SFTP、Telnet、TCP、DNS、HTTP 和 TLS 诊断 | 暂无 RDP、VNC、SSH 隧道、通用串口和本机 ICMP Ping |

手机端显示的是所选 Linux 主机的温度。测试连通性时，iOS 和鸿蒙用户可以改测 TCP 端口，或从已连接的 Linux 主机发起 Ping。五个平台都能用 SFTP 上传、下载和跨主机中转文件夹。桌面端支持双栏和四窗格拖放、文件内断点续传、SCP 和在线编辑。手机端在文件之间暂停和续传，部分鸿蒙设备通过 ZIP 导入导出目录。

## 这台 Mac 的终端与监控

点击左侧「本机终端」，即可用当前 macOS 账户的登录 Shell 在主目录中运行命令。无需配置 SSH、开启远程登录或保存密码。再次点击会返回同一会话。

右侧显示 CPU、设备温度、内存、系统盘和网络速率。点击终端上方的「监控」查看趋势、系统信息和告警。窗口较窄时，可点击「展开设备看板」。默认每 5 秒采样一次，仅在查看该终端或对应监控页时刷新。退出 Shell 后停止采样，重新打开不会重放命令。

WYL Ops 不记录本机终端输入，Shell 自身的历史设置仍然生效。内存为排除文件缓存的估算值，系统盘按 APFS 共享空间计算，网络速率汇总所有非回环接口。

## 第一次连接

连 Linux，点左下角的「新建连接」，填 SSH 地址、端口和用户名。第一次连接时，先和管理员核对主机指纹。连 Windows，点左边的「Windows 远程桌面」。已经在别处存过一批连接的，可以[批量导入](#会话导入与导出)。

下面的 25 张桌面截图来自 Mac 客户端，已遮住主机地址、账号和部分路径。文末还有 [iPhone 模拟器截图](#iphone-模拟器)。

## 功能清单

下表汇总各客户端的功能，适用范围见[平台差异](#平台差异)。按操作步骤查阅[连接与终端](guides/sessions.md)、[文件与监控](guides/files-monitor.md)或[部署与排查](guides/operations.md)。

| 模块 | 主要功能 |
| --- | --- |
| 连接管理 | 按项目和环境分组，搜索、收藏和查看最近使用的主机。保存工作区，批量导入或导出连接配置 |
| [Mac 本机终端](#这台-mac-的终端与监控) | 当前账户登录 Shell、交互式终端、窗口尺寸同步和本机实时看板。无需 SSH |
| SSH 终端 | 多标签、上下或左右分屏、专注模式、心跳保活和断线重连。在多台主机上执行同一条命令前需确认 |
| 命令与录制 | 31 条内置命令笔记、自定义参数、命令补全、历史记录、宏、终端录制和只读回放 |
| 文件传输 | SFTP 和 SCP、双栏和四窗格、拖放、并发传输、SFTP 断点续传、通过本机在两台服务器之间传文件或整个文件夹、SHA-256 校验 |
| 远程编辑 | 支持多种文件编码、语法高亮、逐行对比和文件预览。保存时检查远端文件是否已被修改 |
| [设备温度](#设备温度) | 显示当前摄氏温度、传感器来源和趋势。支持 Mac 本机与各平台连接的 Linux 主机 |
| 监控与告警 | 查看 CPU、负载、内存、各挂载点容量、磁盘 I/O 和网卡流量。可设置告警阈值、持续时间和恢复条件 |
| [进程与服务](guides/files-monitor.md#进程与服务) | 按 CPU 或内存占用查进程，查看运行中的服务。核对设备和目标后可结束进程或停止服务 |
| 服务排查 | 查看 systemd 服务状态、退出原因、日志、进程、监听端口和磁盘剩余空间 |
| 网络诊断 | Ping、TCP 端口测试、DNS 查询、路由跟踪、HTTP 请求耗时和 TLS 证书检查。已连接的 Linux 主机还可运行 MTR 和抓包，抓包结果可下载为 PCAP |
| SSH 隧道 | 本地转发、远程转发、动态 SOCKS5 代理、ProxyJump 多跳连接，通过本地隧道访问网页 |
| 远程桌面 | RDP、VNC、SSH 网关。RDP 支持中文输入、剪贴板同步和文件传输 |
| 其他连接与挂载 | Telnet、串口控制台和 macOS SSHFS 挂载，具体取决于操作系统、硬件和本机安装的工具 |
| 离线安装 | 检测目标系统，校验 DEB 或 RPM 软件包，检查依赖，确认安装后清理临时文件 |
| 环境部署 | 盘点主机上的运行环境与中间件，选择组件和安装来源，预检、预览脚本、部署并核对各主机结果 |
| 应用发布 | 环境配置、软件包校验、逐台预检、生产发布确认、滚动升级、健康检查、发布记录和应用回滚 |
| 工作区与离线演示 | 保存已选会话、分屏布局和 SFTP 目录。用离线示例熟悉界面，演示模式下不建立真实连接 |
| 凭据与偏好设置 | 核对主机指纹，可选在本机加密保存凭据。支持深浅主题、五套终端配色和快捷键冲突检查 |

## Windows 远程桌面

部分 Windows Server 2019 主机的证书只允许密钥加密，服务器却选择了要求数字签名的 ECDHE 套件。桌面端和 Android 客户端在确认密钥用途冲突后，会尝试用 TLS 1.2 和 RSA AES-GCM 重新探测一次。看到 RSA 提示时，请先向管理员核对 SHA-256 指纹，再决定是否在当前标签页连接。RSA 密钥交换不具备[前向保密性](https://www.rfc-editor.org/rfc/rfc9325.html#section-4.1)。如果服务器禁用了这些套件，建议为 RDP 绑定支持数字签名和服务器身份验证的证书。无需关闭 NLA。

连接中断后，客户端会等网络恢复再重试。默认最多重连 3 次，可在「偏好设置」中调整或关闭。遇到身份验证失败或证书指纹变化时，客户端会停止重连。

RDP 会话在独立的标签页中打开。顶部工具栏可以切换「自适应窗口」和「1:1 原始」两种显示方式，也可以向远程电脑发送 `Ctrl+Alt+Del` 或打开任务管理器。

![已连接的 Windows 桌面和 RDP 工具栏](screenshots/rdp.png)

点「中文直输」可以用本机输入法打字，再把文字发到 Windows 当前光标处。通过「剪贴板/文件」传文件时，需要在连接设置中启用文件传输，远端也要允许剪贴板重定向。

## 主机监控与告警

截图中，这台服务器的根分区已用 **90%**，还剩 **5.99 GiB**。右下角是最近一次采样时间。

![监控概览，包含 CPU、内存、网络收发速率和根分区用量](screenshots/monitor.png)

### 进程与服务

打开「监控 → 进程与服务」，可像使用 `top` 一样查看 CPU 和内存占用，按进程名、PID 或用户搜索。切到「运行中的服务」可查看 Linux 的 systemd 系统服务或 Mac 当前用户的 launchd 服务。

点「结束进程」或「停止服务」后，先核对弹窗中的设备和目标。操作使用当前账户权限，不会自动提权。Mac 上关闭的是当前服务进程，系统可能再次启动它。详见[操作说明](guides/files-monitor.md#进程与服务)。

### 设备温度

在终端右侧看板或「监控 → 实时概览」查看温度与传感器来源。打开「CPU 与负载」可对照温度趋势和 CPU 使用率。手机端点终端上方的温度值或「监控」进入看板。上面的截图取自较早版本。

- **Mac 本机**使用应用内置的只读采集工具，从 AppleSMC 读取可用的 CPU 传感器。不同机型可能显示封装、平均、核心或邻近温度，具体以来源标签为准。无需额外安装测温软件。
- **Linux SSH** 在五个平台上都通过当前 SSH 会话读取 `/sys/class/hwmon` 和 `/sys/class/thermal`。优先显示已识别的 CPU 传感器中的最高读数。若未识别出 CPU 传感器，则显示其他有效读数中的最高值和实际来源。无需安装常驻代理或 `lm-sensors`。
- **显示「不可用」**时，先查看提示。部分机型、虚拟机和容器没有暴露温度传感器，或当前用户无读取权限。缺失值会在曲线中留空，其他可读指标照常刷新。容器可见的传感器有可能属于宿主机。

看板按当前会话采样，默认间隔 5 秒，趋势保留最近 40 个采样点。可暂停、继续或手动刷新。温度目前仅供查看，告警规则支持 CPU 使用率、内存占用、系统盘占用和网络入站速率。

### CPU 与内存

「CPU 与负载」把当前 CPU 使用率和过去 1、5、15 分钟的平均负载放在一起，下面是使用率曲线。

![CPU 使用率和三个时间段的平均负载](screenshots/cpu.png)

「内存分析」分别列出物理内存总量、已用内存和估算的可用内存。

![内存用量和变化曲线](screenshots/memory.png)

### 告警规则

以图中的根分区为例，占用率达到 85% 并持续 10 秒才会触发告警，降到 80% 时解除。每条规则都可以单独静默或停用。

![CPU、内存和根分区的告警规则](screenshots/alerts.png)

## 服务排查

在「服务排查」中选好主机，填入 systemd 服务名和要读取的日志行数。图中设置为最近 50 行。排查只读取服务信息，不会改配置或重启服务。

![systemd 服务名和日志行数设置](screenshots/service.png)

## 网络诊断与 SSH 隧道

### Ping 和 DNS

如果同一个域名在电脑上能打开，在服务器上却访问不了，可以在右上角的「测试发起设备」里切换本机和远端服务器，分别测试。

![Ping 的目标、次数、间隔和超时时间](screenshots/ping.png)

先比较两边解析出的 IP 地址。DNS 查询可以指定记录类型和 DNS 服务器。

![DNS 查询，支持选择记录类型和指定解析服务器](screenshots/dns.png)

### HTTP 请求和 TLS 证书

HTTP 检测分别记录 DNS 解析、TCP 连接、TLS 握手、收到首字节和整个请求的耗时。

![HTTP 请求地址和请求方式](screenshots/http.png)

证书检查会显示域名是否匹配、颁发者、剩余有效期和 SHA-256 指纹。

![TLS 证书检查的域名和端口设置](screenshots/tls.png)

### SSH 隧道

隧道页列出正在运行的转发、端口冲突和跳板机配置。新建隧道默认只监听本机回环地址。

![SSH 隧道和 ProxyJump 配置](screenshots/tunnels.png)

## 文件传输

点「选择文件夹上传」，或选中服务器上的文件夹点「下载」，即可保留目录结构和空目录。遇到同名文件夹时，可以自动改名，也可以合并并跳过或覆盖同名文件。合并会保留目标目录中独有的文件。

桌面版可以把整个文件夹拖到另一栏。点「2×2 网格」打开四窗格，在两台已连接的主机之间拖放文件夹即可中转。手机上选中远端文件夹后点「中转文件夹」，再指定目标主机和父目录。队列展示总进度、速率、预计剩余时间及跳过项数。

![SFTP 和 SCP 文件管理工具栏](screenshots/files.png)

「偏好设置 → 监测与传输」可以调整采样间隔，也有同名文件处理选项。当前版本遇到冲突时仍需查看队列提示。详见[传输、预览与编辑](guides/files-monitor.md#文件管理)。

![监控采样间隔和 SFTP 同名文件处理方式](screenshots/transfers.png)

## 应用发布与回滚

「项目概览」列出当前项目的环境、关联主机、最新软件包和发布次数。

打开「项目部署 → 环境部署」，选择环境和目标主机，添加 OpenJDK、Nginx、Redis、MySQL、达梦等组件。先检查主机环境和安装包，预览脚本，再确认部署。完成后可查看每台主机的验证结果和部署记录。

![项目概览](screenshots/project.png)

下图里这台机器已经连上了 SSH，左边的框还没勾，所以这次不会给它发版。要更新哪几台，就在「部署升级」里勾哪几台。中途切出去查日志，回来后选的还是原来那几台。

![开发环境里有一台已连接的主机，尚未勾选](screenshots/deploy.png)

1. 选择环境、软件包和目标主机，逐台预检。改动其中任何一项都要重新预检。
2. 发布到生产环境需要再次确认。每次只升级一台，健康检查失败就停止，剩余主机保留原版本。
3. 如需回滚，从发布记录中核对备份。校验通过后可以手动恢复应用包并重启服务。数据库迁移和系统软件变更需要另外处理。

### 离线安装系统软件包

服务器不能访问外网时，可以从本机上传 DEB 或 RPM 包。客户端先检查目标系统和依赖，等你确认后再安装。

![离线安装的主机检测、选包、预检、确认和清理步骤](screenshots/offline.png)

## 命令库与终端录制

命令库按系统、进程、存储、网络、日志和容器分类。比如要查磁盘空间，搜索 `df`，点「填入终端」后可以先改参数，按回车才执行。

![内置命令笔记、收藏和填入终端按钮](screenshots/commands.png)

终端录制默认关闭。手动录制后可以在本机回放，也可以导出为 asciinema v2（`.cast`）或 RTF。回放时不会向服务器发送命令。

![终端录制列表和本地回放窗口](screenshots/playback.png)

## 会话导入与导出

在「工具」中打开「会话批量导入导出」，可以读取 JSON 文件，也可以粘贴从 XTerminal 复制的连接信息。

![工具页中的网络、维护、会话和远程桌面功能](screenshots/tools.png)

导入时按协议、主机、端口和用户名检查重复项。导出文件保留主机地址和用户名，不包含密码、私钥内容、私钥口令或命令历史。

![会话导入、重复项检查和导出选项](screenshots/import.png)

## 偏好设置

### 连接与心跳

自动重连次数设为 `0` 时，只能手动重连。重新连上后，客户端不会再次执行断线前的命令。

![连接超时、心跳间隔和重连次数上限](screenshots/heartbeat.png)

### 界面和终端配色

界面可以选深色、浅色或跟随系统。

![界面主题与对比度设置](screenshots/theme.png)

终端可以单独调整字号、光标形状和滚动缓冲区大小。下方列出了五套配色的日志高亮效果。

![终端字体和五套配色预览](screenshots/colors.png)

### 快捷键

macOS 默认用 `⌘B` 切换主机列表，`⌘I` 切换右侧看板。修改快捷键时会检查重复绑定和终端保留键冲突。

![搜索、分屏、主机列表和看板的快捷键](screenshots/shortcuts.png)

## 开发者指南

本仓库包含 [前端](src/)、[桌面客户端](desktop/)、[Android](android/)、[iOS](ios/) 和 [HarmonyOS NEXT](harmonyos/) 工程，以及 [测试](tests/)。

想看各个页面的布局和交互，可以单独运行[界面原型](design-src/)。原型使用示例数据。

### 从源码运行桌面版

先安装 Node.js 22.12 或更高版本、npm 和系统 OpenSSH 客户端，再从项目根目录运行以下命令。macOS 构建使用的是 Node.js 22.14。Mac 上请先安装 Xcode Command Line Tools（`xcode-select --install`），`npm ci` 会调用 `xcrun clang` 编译内置温度采集工具。

```bash
npm ci
npm run build
npm run desktop
```

`npm run dev` 只启动前端开发服务器。要连接真实主机，请启动 Electron 桌面客户端。首次连接前，请向服务器管理员核对 SSH 主机指纹。

### 构建与测试

以下命令都在项目根目录执行。首次构建前先运行 `npm ci`。

| 任务 | 命令 |
| --- | --- |
| 类型检查 | `npm run typecheck` |
| 运行本地测试 | `npm test` |
| 测试 SFTP 导航、拖放、文件夹续传和中转 | `npm run test:sftp-navigation` |
| 构建后执行 Electron 界面检查 | `./node_modules/.bin/electron scripts/verify-ui.mjs` |
| 运行 Linux 集成测试，需要本机 Docker 和测试镜像 | `npm run test:linux` |
| 实测 Mac 本机终端与监控 | `npm run test:mac-local` |
| 构建 macOS 应用目录 | `npm run pack:mac` |
| 构建 macOS 安装包 | `npm run dist:mac` |
| 在 Windows 上构建安装包 | `npm run dist:win` |
| 运行 Android 单元测试并构建调试 APK | `npm run build && ./android/gradlew -p android testDebugUnitTest assembleDebug` |
| 只构建并同步 iOS 和鸿蒙的前端资源 | `npm run sync:mobile` |
| 运行 iOS 的 Swift 核心库测试 | `npm run test:ios` |
| 构建 iOS 模拟器调试版 | `bash ios/scripts/build-ios.sh` |
| 构建鸿蒙未签名发布包 | `bash harmonyos/scripts/build-harmonyos.sh release` |
| 构建鸿蒙未签名调试包 | `bash harmonyos/scripts/build-harmonyos.sh debug` |

### 移动端工程

iOS 和鸿蒙目前提供开发构建。未签名的 IPA 和 HAP 需要开发者签名才能在普通真机上安装。下面两个平台的脚本都会同步前端资源。

- **Android** 需要 JDK 17 和 Android SDK 35。Windows 下把表中的 `./android/gradlew` 换成 `android\gradlew.bat`。
- **iOS** 在 Mac 上安装完整的 Xcode 后，可以运行上面的脚本构建模拟器版。也可以在 GitHub Actions 手动运行 [Package iOS](.github/workflows/package-ios.yml)，获得 Apple 芯片 Mac 使用的模拟器包、未签名 IPA 和 Xcode 归档。真机调试时，用 Xcode 打开 `ios/WylOps.xcodeproj` 并配置签名。
- **鸿蒙 HarmonyOS NEXT** 用 Mac 版 Command Line Tools 6.1.1.280 和 JDK 17 构建。将 `HARMONY_CLI` 指向解压后的 `command-line-tools` 目录。第一次运行时，[原生依赖脚本](harmonyos/scripts/build-native-deps.sh) 会下载并校验 OpenSSL 和 libssh2，再分别编译 ARM64 和 x86_64 两套库。两个 HAP 都包含这两种架构，默认保存在 `release/mobile-1.0.1/`。

在 Mac 上，[Xcode 安装脚本](scripts/install-xcode-to-wyl.sh) 会先查找已有的 Xcode，找不到时调用 `xcodes` 安装，然后构建模拟器版。[DevEco Studio 安装脚本](scripts/install-deveco-from-archive.sh) 接收本地 DMG 或 ZIP 文件路径，安装后开始构建鸿蒙版。要把工具装在其他磁盘上，先设置 `WYL_INSTALL_ROOT`。

### iPhone 模拟器

下图展示了较早版本在 iPhone 模拟器上第一次启动时的界面。点「新建连接」可以添加自己的服务器，也可以先用「启用离线演示模式」看看各个页面。

<img src="screenshots/ios-simulator.png" width="330" alt="iPhone 模拟器中首次启动 WYL Ops，显示添加第一台主机和离线演示入口">

## 验证范围

本次终端回归覆盖首个提示符、首字符输入、重新连接、分屏和窄窗口。进程与服务测试覆盖停止前确认和取消。以下是 v1.0.0 的验证记录。

- Mac 本机终端在 M4 上测过输入输出、窗口交互、采样、暂停、刷新、退出和重开，读到了实际 CPU 温度。Intel 版在同一台 Mac 上通过 Rosetta 验证，尚未在 Intel 硬件上验证传感器。
- Linux 温度采集用回环 SSH 和模拟传感器文件检查了 CPU 优先、其他传感器回退和缺少读数三种情况。实际服务器能否读到温度取决于驱动和权限。
- Windows 安装程序已在 GitHub Actions 中安装并启动窗口。Android 运行了 JVM 单元测试，iOS 运行了 Swift 核心测试。移动端真机、物理串口和蓝牙设备、实际 SSHFS 挂载及各类远程桌面服务端仍需按环境验证。

## 反馈问题

在 [GitHub Issues](https://github.com/wyl1924/wyl-ops/issues) 提交问题时，请注明系统版本、操作步骤和实际结果。上传截图前请遮住主机地址、账号、凭据和业务数据。
