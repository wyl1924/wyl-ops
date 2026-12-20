export interface Note {
  id: string
  title: string
  category: string
  description: string
  command: string
}

// Stable IDs let a saved selection survive title or command edits.
export const notes: Note[] = [
  {
    id: 'uptime', title: '运行时间与负载', category: '系统',
    description: '查看开机时长和近 1、5、15 分钟的平均负载。可结合逻辑核数判断是否持续繁忙。',
    command: 'uptime',
  },
  {
    id: 'os', title: '发行版与内核', category: '系统',
    description: '查 Linux 版本、内核版本和 CPU 架构，核对软件包的兼容性。',
    command: 'cat /etc/os-release && uname -srm',
  },
  {
    id: 'cpu', title: 'CPU 拓扑', category: '系统',
    description: '核对处理器型号、逻辑核数、每核线程数和虚拟化信息。',
    command: 'lscpu',
  },
  {
    id: 'memory', title: '内存与交换空间', category: '系统',
    description: '先看 available 估计可用内存，再看 Swap 的占用量。',
    command: 'free -h',
  },
  {
    id: 'vmstat', title: 'CPU 与 I/O 等待', category: '系统',
    description: '首行是开机以来的统计。接下来每秒观察运行队列 r、阻塞进程 b 和等待占比 wa。',
    command: 'vmstat 1 4',
  },
  {
    id: 'clock', title: '系统时间与时区', category: '系统',
    description: '对照服务器本地时间和 UTC，排查定时任务或跨机器日志的时间偏差。',
    command: 'date && date -u',
  },
  {
    id: 'process-cpu', title: 'CPU 占用前十', category: '进程',
    description: '按进程生命周期内的平均 CPU 占用排序，显示 PID、所属用户和进程名。',
    command: 'ps -eo pid,user,comm,%cpu,%mem --sort=-%cpu | head -n 11',
  },
  {
    id: 'process-ram', title: '常驻内存前十', category: '进程',
    description: '按 RSS 排序，定位占用物理内存较多的进程。RSS 单位为 KiB，可能包含共享页。',
    command: 'ps -eo pid,user,comm,rss,%mem --sort=-rss | head -n 11',
  },
  {
    id: 'process-stuck', title: '阻塞和僵尸进程', category: '进程',
    description: '筛出不可中断睡眠 D 和僵尸进程 Z，根据父进程 PPID 继续定位。',
    command: "ps -eo stat,pid,ppid,comm | awk 'NR == 1 || $1 ~ /^[DZ]/' | head -n 51",
  },
  {
    id: 'sessions', title: '在线会话', category: '进程',
    description: '查看当前登录的用户、终端、来源和登录时间。',
    command: 'who',
  },
  {
    id: 'failed-units', title: '启动失败的服务', category: '进程',
    description: '在 systemd 主机上列出当前处于 failed 状态的服务。',
    command: 'systemctl --failed --type=service --no-pager',
  },
  {
    id: 'timers', title: '定时任务计划', category: '进程',
    description: '查 systemd 定时器的上次和下次触发时间，另用 crontab -l 查询用户的 cron 任务。',
    command: 'systemctl list-timers --all --no-pager',
  },
  {
    id: 'disk', title: '磁盘空间使用率', category: '存储',
    description: '列出已挂载文件系统的类型、容量、可用空间和挂载点。',
    command: 'df -hT',
  },
  {
    id: 'inodes', title: '排查 inode 耗尽', category: '存储',
    description: '磁盘有剩余空间却无法新建文件时，检查 IUse% 是否接近 100%。',
    command: 'df -ih',
  },
  {
    id: 'blocks', title: '磁盘与分区', category: '存储',
    description: '对照块设备、分区、文件系统类型和挂载点，定位数据卷。',
    command: 'lsblk -o NAME,TYPE,SIZE,FSTYPE,MOUNTPOINT',
  },
  {
    id: 'deleted-files', title: '已删除但仍占用的文件', category: '存储',
    description: '用 lsof 查链接数为零的打开文件。普通用户通常只能看到自己进程的文件。',
    command: 'lsof -nP +L1 | head -n 31',
  },
  {
    id: 'io', title: '磁盘读写与延迟', category: '存储',
    description: '每秒采样一次，关注 await 和 %util。需要安装 sysstat。',
    command: 'iostat -dxy 1 3',
  },
  {
    id: 'listeners', title: '监听端口与进程', category: '网络',
    description: '查当前 TCP 和 UDP 监听地址，确认服务是否只绑定了回环地址。进程名受权限限制。',
    command: 'ss -lntup',
  },
  {
    id: 'sockets', title: '连接状态汇总', category: '网络',
    description: '快速查看 TCP 已建立连接和 TIME_WAIT 的数量，无需逐条打印连接。',
    command: 'ss -s',
  },
  {
    id: 'ips', title: '网卡地址与状态', category: '网络',
    description: '逐行查看网卡的启用状态、IPv4 和 IPv6 地址。',
    command: 'ip -br address',
  },
  {
    id: 'routes', title: '默认网关与路由', category: '网络',
    description: '核对 IPv4 主路由表中的默认网关、出口网卡和直连网段。',
    command: 'ip -4 route show',
  },
  {
    id: 'nic-errors', title: '网卡丢包与错误', category: '网络',
    description: '查看网卡收发计数。间隔几秒再查一次，比较 errors 和 dropped 的增量。',
    command: 'ip -s link show',
  },
  {
    id: 'dns', title: 'DNS 解析配置', category: '网络',
    description: '查看系统解析器的 nameserver 与搜索域。使用本地解析服务时可能只显示回环地址。',
    command: 'cat /etc/resolv.conf',
  },
  {
    id: 'journal-errors', title: '本次启动的系统错误', category: '日志',
    description: '从 systemd 日志提取最近 50 条错误及更高优先级的记录。',
    command: 'journalctl -b -p err -n 50 --no-pager',
  },
  {
    id: 'journal-kernel', title: '内核警告与错误', category: '日志',
    description: '检查驱动异常、磁盘报错或内核内存不足记录。可见范围取决于日志权限。',
    command: 'journalctl -k -p warning -n 50 --no-pager',
  },
  {
    id: 'journal-ssh', title: 'SSH 登录日志', category: '日志',
    description: '查看 ssh 或 sshd 服务的最近 30 条记录，定位登录失败和断连原因。',
    command: 'journalctl -u ssh -u sshd -n 30 --no-pager',
  },
  {
    id: 'journal-size', title: '系统日志占用空间', category: '日志',
    description: '汇总 systemd 活跃日志与归档日志的磁盘占用。',
    command: 'journalctl --disk-usage',
  },
  {
    id: 'docker-ps', title: '容器运行状态', category: '容器',
    description: '查看最近创建的 30 个 Docker 容器，包括已退出容器，检查镜像、端口和退出码。',
    command: 'docker ps -a --last 30',
  },
  {
    id: 'docker-stats', title: '容器资源快照', category: '容器',
    description: '一次性查看运行中容器的 CPU、内存、网络和块设备用量。',
    command: 'docker stats --no-stream',
  },
  {
    id: 'docker-size', title: 'Docker 存储占用', category: '容器',
    description: '汇总镜像、容器、数据卷和构建缓存的大小，评估可回收空间。',
    command: 'docker system df',
  },
  {
    id: 'docker-compose', title: 'Compose 项目状态', category: '容器',
    description: '列出全部项目及其配置文件路径，包括已停止的项目。需要 Docker Compose 插件。',
    command: 'docker compose ls --all',
  },
]
