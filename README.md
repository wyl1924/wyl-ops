# WYL Ops

**简体中文** · [English](README.en.md)

**SSH 里查 Linux，另一个标签页连 Windows。**

WYL Ops 是一款中文运维客户端。按项目和环境组织主机，连接后在终端旁看实时指标。需要传文件、排查服务或发布应用时，直接在同一个窗口打开对应工具。

![主机树、SSH 终端和右侧设备看板](screenshots/terminal.png)

> 本仓库提供功能介绍和 25 张真实界面截图。截图取自 macOS 客户端，部分画面经过裁剪或遮挡以保护主机、账号和文件信息。当前仓库不含源码和安装包。

## 功能清单

| 模块 | 功能 |
| --- | --- |
| 连接管理 | 项目和环境分组、搜索、收藏、最近使用、工作区恢复、JSON 批量导入与脱敏导出、XTerminal 剪贴板导入 |
| SSH 终端 | 多标签、横向与纵向分屏、专注模式、多机同步输入确认、心跳保活、断线重连 |
| 命令和回放 | 31 条离线命令笔记、参数化指令、补全、历史、宏、语义着色、手动录制、只读回放、`.cast` 和 RTF 导出 |
| 文件管理 | SFTP、SCP、双栏与四窗格、拖放、并发队列、SFTP 断点续传、跨主机中转、SHA-256 校验 |
| 远端编辑 | 多编码读写、语法高亮、保存冲突检测、逐行差异对比、文本和多媒体预览 |
| 监控与告警 | CPU、负载、内存、挂载点容量、磁盘 I/O、网卡流量、持续时间阈值、告警静默与恢复 |
| 服务排查 | 只读查看 systemd 状态、退出原因、日志、进程、监听端口和磁盘余量 |
| 网络诊断 | 本机或远端 Ping、TCP、DNS、Traceroute、MTR、HTTP 分段耗时、TLS 证书检查、限时限量抓包和 PCAP 下载 |
| 隧道和跳板 | SSH 本地转发、远端转发、动态 SOCKS5、ProxyJump 多跳、隧道内浏览器 |
| 远程桌面 | 内嵌 Windows RDP、VNC、SSH 网关、RDP 中文直输、剪贴板和文件传输 |
| 设备与挂载 | Telnet、串口控制台、macOS SSHFS 挂载。可用性取决于系统、硬件和本机依赖 |
| 离线安装 | DEB 和 RPM 软件包、目标系统检测、依赖预检、校验、变更确认和临时目录清理 |
| 应用发布 | 按环境配置、软件包校验、逐台预检、生产确认、滚动升级、健康检查、发布记录和应用包回滚 |
| 凭据和偏好 | 主机指纹核对、可选本机加密保存凭据、快捷键冲突检测、深浅主题和五套终端配色 |

## 在标签页里操作 Windows

下图是已经连上的 Windows 远程桌面。工具栏可以切换自适应或原始分辨率，发送 `Ctrl+Alt+Del`，打开任务管理器，也能直接输入中文。

![Windows 远程桌面及中文直输、剪贴板与文件传输入口](screenshots/rdp.png)

## 从磁盘用量查到告警规则

终端旁的看板显示根分区已用 **90%**。展开监控页可以看到还剩 **5.99 GiB**。右下角的采样时间可以帮助判断数据是否为最新。

![CPU、内存、网络速率和根分区剩余空间](screenshots/monitor.png)

<details>
<summary><strong>查看 CPU、内存与告警规则</strong></summary>

![当前 CPU 使用率及 1、5、15 分钟平均负载](screenshots/cpu.png)

![物理内存总量、已用内存和估算可用内存](screenshots/memory.png)

图中根分区规则要求占用率达到 85% 并持续 10 秒才告警。降至 80% 时恢复。

![CPU、内存和根分区的告警阈值与恢复条件](screenshots/alerts.png)

</details>

## 只读排查与网络诊断

指定 systemd 服务和日志行数，查看状态、进程、端口及近期日志。排查过程不会修改配置或重启服务。

![服务排查表单，日志行数为 50](screenshots/service.png)

<details>
<summary><strong>查看 Ping、DNS、HTTP、TLS 与 SSH 隧道</strong></summary>

遇到“本机能访问，服务器却连不上”的情况，先核对右上角的测试发起设备，再比较两端的解析和连通性。以下是测试配置界面。

![选择测试来源、目标、次数、间隔和超时](screenshots/ping.png)

![选择 DNS 记录类型与解析服务器](screenshots/dns.png)

![HTTP 请求方式及 DNS、TCP、TLS、首字节耗时说明](screenshots/http.png)

![TLS 主机名、端口和证书检查入口](screenshots/tls.png)

![SSH 隧道管理和跳板机配置概览](screenshots/tunnels.png)

</details>

## 文件传输和应用发布

文件页可切换 SFTP 或 SCP，也可把双栏切换成四窗格。下图保留了两侧工具栏，目录内容已裁去。

![本机与远端目录工具栏、上传入口及布局切换](screenshots/files.png)

项目部署页单独保存发布目标。切换 SSH 标签查日志时，已选主机保持不变。下图处于开发环境，主机已连接但尚未勾选，预检和发布都还没开始。

![从部署配置、逐台预检到结果核对的五步流程](screenshots/deploy.png)

更换软件包、目标或环境配置后需要重新预检。生产发布需要再次确认。每次升级一台，健康检查失败后停止更新后续主机。手动回滚会恢复经校验的应用包并重启服务，数据库迁移和系统软件变更不在回滚范围内。

<details>
<summary><strong>查看项目概览、离线安装和文件冲突策略</strong></summary>

![项目概览中的环境、关联主机、软件包及发布记录](screenshots/project.png)

![离线安装 DEB 或 RPM 的五个步骤](screenshots/offline.png)

![同名文件冲突策略与监控采样间隔](screenshots/transfers.png)

</details>

## 命令、会话与工作习惯

在命令库里找到需要的命令，点击「填入终端」后还能修改参数，按下回车才会执行。

![按系统、进程、存储、网络、日志和容器分类的命令笔记](screenshots/commands.png)

<details>
<summary><strong>查看工具页、会话导入与终端回放</strong></summary>

![网络连接、服务器维护、效率工具及远程桌面入口](screenshots/tools.png)

导入页先校验再去重。输入框中的 JSON 是客户端自带的格式提示。录制需要手动开启，回放不会向服务器发送命令。

![会话批量导入、校验和脱敏导出](screenshots/import.png)

![本机终端录制列表和只读回放器](screenshots/playback.png)

</details>

<details>
<summary><strong>查看心跳重连、主题、终端配色和快捷键</strong></summary>

重连后不会自动重放断线前的命令。终端字体、配色和快捷键都能单独调整。

![连接超时、心跳间隔和重连次数](screenshots/heartbeat.png)

![深色、浅色、跟随系统与对比度设置](screenshots/theme.png)

![终端字体、滚动缓冲区和五套配色](screenshots/colors.png)

![分屏、主机树与设备看板的快捷键设置](screenshots/shortcuts.png)

</details>

## 平台与反馈

本页展示 macOS 桌面端。项目也包含 Windows、Android、iOS 和 HarmonyOS NEXT 的开发工作，各平台的功能和验证进度有所不同。

欢迎在 [GitHub Issues](https://github.com/wyl1924/wyl-ops/issues) 分享你的值班场景。提交截图前请隐藏主机地址、凭据和业务数据。
