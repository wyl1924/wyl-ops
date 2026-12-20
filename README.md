# WYL Ops

**在 SSH 终端旁看主机状态，切换会话时保留发布目标。**

WYL Ops 是一款面向 Linux 值班人员和开发者的中文运维客户端。你可以在一个窗口里对照两台服务器的输出、核对应用包，再逐台发布。

**See host metrics beside your SSH terminal and keep deployment targets fixed as you switch sessions.**

WYL Ops is a Chinese-language client for developers and on-call engineers managing Linux servers. Compare two hosts, check the application package and roll out an update one host at a time, all in one window.

![web-01 的 SSH 终端和设备看板 · SSH session and host metrics for web-01](screenshots/terminal.png)

图中，`web-01` 的健康检查返回 `UP`，当前版本是 **2.8.3**。右侧看板同时显示 CPU、内存、磁盘和网络流量。接下来要把两台主机升级到 **2.8.4**。

The health check on `web-01` reports `UP` on **2.8.3**. The panel on the right shows CPU, memory, disk usage and network traffic. The next step is to prepare **2.8.4** for two hosts.

> 这是 WYL Ops 的产品展示仓库，暂不提供源码或安装包。「服务排查」截自运行中的 macOS 客户端，已隐藏主机地址。其余截图使用离线演示数据。
>
> This repository is a product tour. The service diagnostics screenshot comes from the running macOS app with the host address hidden. All other screenshots use offline demo data. Source code and installers are not included.

## 对照两台主机 · Compare the hosts

| 分屏终端 · Split terminals | 监控看板 · Host metrics |
| --- | --- |
| [![并排查看 web-01 和 api-01 的终端输出 · Side-by-side SSH sessions](screenshots/split.png)](screenshots/split.png) | [![web-01 的资源曲线和根分区容量 · Resource charts and root filesystem usage](screenshots/monitor.png)](screenshots/monitor.png) |
| 左边是 `web-01`，右边是 `api-01`。逐行对照两台机器的服务状态和版本。 | `web-01` 的根分区已用 36%，剩余 128 GiB。右下角标明了最近采样时间。 |
| Compare service status and version output on `web-01` (left) and `api-01` (right). | The root filesystem on `web-01` is 36% full with 128 GiB free. The last sample time appears at the bottom right. |

## 只读排查服务 · Inspect a service without restarting it

![macOS 客户端的只读排查表单，主机地址已隐藏 · Read-only diagnostics in the macOS app with the host address hidden](screenshots/service.png)

如果两台机器的状态不同，可以在「服务排查」中指定 systemd 服务和日志行数。图中填的是 `demo-app` 和最近 50 行日志。排查时可查看退出原因、进程、监听端口和磁盘余量，客户端不会修改配置或重启服务。

If the hosts disagree, choose a systemd service and how many log lines to fetch. The form shows `demo-app` and the last 50 lines. You can check exit details, processes, listening ports and free disk space without changing configuration or restarting the service.

## 核对文件 · Check the files

![SFTP 双栏文件管理器，左侧为本机，右侧为 web-01 · Local and remote directories in the SFTP browser](screenshots/files.png)

左边是本机的 `platform-api-2.8.4.jar`，右边是 `web-01` 上的 `/srv/platform-api`。可以先核对当前的 `app.jar`、配置文件和备份目录。下方的传输队列支持暂停和 SFTP 断点续传。

The local package `platform-api-2.8.4.jar` is on the left. On the right, inspect the current `app.jar`, configuration file and backups in `/srv/platform-api` on `web-01`. The queue below lets you pause and resume SFTP transfers.

## 核对目标，逐台发布 · Review targets and roll out

![已选 web-01 和 api-01，等待逐台预检 · Two selected hosts awaiting preflight checks](screenshots/deploy.png)

图中已选中 `web-01` 和 `api-01`，**尚未开始发布**。此时切回 SSH 查日志，再回到部署页，目标仍是这两台。

Both `web-01` and `api-01` are selected. **The rollout hasn’t started.** Switch to an SSH tab to check the logs, then return to find the same two hosts selected.

| 发布阶段 · Stage | 客户端行为 · What happens |
| --- | --- |
| 预检 · Preflight | 更换软件包、目标主机或环境配置后，要重新预检。<br>Changing the package, targets or environment settings requires fresh checks. |
| 发布 · Rollout | 生产发布需要再次确认。每次更新一台，健康检查失败就停止后续批次。<br>Production requires confirmation. Hosts update one at a time. A failed health check stops the rollout before the next host. |
| 回滚 · Rollback | 备份校验通过后，可手动恢复应用包并重启服务。数据库迁移和系统软件变更不在回滚范围内。<br>After backup verification, you can restore the application package and restart the service. Database migrations and system software changes remain in place. |

<details>
<summary><strong>再看两个值班工具 · Command notes and network diagnostics</strong></summary>

| 命令笔记 · Command notes | 网络诊断 · Network diagnostics |
| --- | --- |
| [![按用途搜索命令 · Search commands by task](screenshots/commands.png)](screenshots/commands.png) | [![选择网络测试的发起设备 · Choose where to run a network test](screenshots/network.png)](screenshots/network.png) |
| 在 31 条离线笔记里搜索命令。点击「填入终端」后可以先修改参数，按回车才执行。 | 从本机和已连接的 Linux 主机分别做 Ping、TCP 或 DNS 测试，对比两边的结果。 |
| Search 31 built-in command notes. Insert a command, edit its arguments and press Enter when ready. | Compare ping, TCP or DNS results from your computer and a connected Linux host. |

</details>

## 窄屏预览 · Mobile layout

| 选择会话 · Sessions | 终端快捷键 · Terminal keys | 常用工具 · Tools |
| --- | --- | --- |
| [![按环境查找主机 · Find a host by environment](screenshots/mobile-sessions.png)](screenshots/mobile-sessions.png) | [![终端底部的快捷键栏 · Terminal shortcut bar](screenshots/mobile-terminal.png)](screenshots/mobile-terminal.png) | [![文件、部署与诊断入口 · Files, deployments and diagnostics](screenshots/mobile-tools.png)](screenshots/mobile-tools.png) |

从会话列表进入终端，底部可直接用 `Esc`、`Ctrl`、`Tab` 和方向键。工具页提供 SFTP、设备看板和服务排查入口。以上三图截自 Electron 窄窗口，展示移动布局，未使用手机真机。

Open a session to access `Esc`, `Ctrl`, `Tab` and the arrow keys below the terminal. The tools screen links to SFTP, host metrics and service diagnostics. These three screenshots show the responsive layout in a narrow Electron window. They were captured on desktop.

---

**你值班时最想少切换哪两个窗口？** 欢迎在 [GitHub Issues](https://github.com/wyl1924/wyl-ops/issues) 分享使用场景，请隐去真实主机地址和凭据。

**Which two windows do you switch between most often on call?** Tell us about your workflow in [GitHub Issues](https://github.com/wyl1924/wyl-ops/issues). Please omit real host addresses and credentials.
