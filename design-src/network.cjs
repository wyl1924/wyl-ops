// Static design fixtures only. No remote resources or native interfaces are used.
module.exports = ui => {
  const { page, mobile, btn, tag, color, mono, dim, strong, dot, row, between, stack,
    cols, grid, card, stats, pairs, field, select, check, toggle, notice, table,
    list, steps, progress, code, chart, icon } = ui
  const pages = []
  const groups = { J:'网络诊断', K:'SSH 隧道', L:'远程访问' }
  const v1 = '首版', later = '后续', lab = '预研'
  function add(id,title,refs,phase,hint,actions,body,extra={}) {
    pages.push(page(id,groups[id[0]],title,refs,phase,{ nav:'tools',hint,actions,body,...extra }))
  }
  const main = (label,ic) => btn(label,ic,1)
  const danger = (label,ic) => btn(label,ic,2)
  const good = s => tag(s,'green'), warn = s => tag(s,'amber'), bad = s => tag(s,'red')
  const gray = s => tag(s,'gray')
  const a = '192.0.2.76', b = '192.0.2.84', api = 'api.example.test', web = 'web-01'
  const source = '生产环境 · web-01 · ops@'+a
  const date = '2026-12-19'
  const local = '本机'
  const chip = (s,c='green') => row(dot(c),strong(s))
  const line = (...parts) => row(...parts.flatMap((x,i)=>i ? [dim(icon('ArrowRight',15)),x] : [x]))
  const copy = btn('复制结果','Copy')
  const run = main('重新测试','RotateCw')
  const statusTitle = (host, ip, pal='green') => row(dot(pal),strong(host),mono(ip))
  const end = (name,addr,ic,c='blue') => stack(row(color(icon(ic,20),c),strong(name)),mono(addr))
  const endpoints = (a,b,c) => grid([a,b,c],3)
  const track = (title,left,right,n,c='green') => stack(between(strong(title),dim(left+' / '+right)),progress(n,c))
  const hint = (text,tone='blue') => notice(text,tone)
  const met = (key,value,ic,c='green') => [key,value,ic,c]
  const un = (key,value,ic) => met(key,value,ic,'blue')
  const four = (a,b,c,d) => stats([a,b,c,d])
  const tabs = (labels,active=0) => ({tabs:labels,active})
  const compact = (title,headers,rows,pack) => mobile ? card(title,list(rows.map(pack))) : table(headers,rows)
  const basic = i => tabs('Ping|TCP 端口|DNS 查询',i)
  const net = i => tabs('网卡|路由表|连接与监听',i)
  const testHeader = (from,to,proto,time) => from+' → '+to+' · '+proto+' · '+time
  const testRow = (label,value,ic,tone='green') => [ic,label,value,tag(tone==='green'?'通过':'检查',tone)]
  const from = select('发起设备','web-01 · '+a)
  const aim = field('目标主机',api)
  const preflight = [['Server','远端主机','web-01 · 麒麟 V10',good('SSH 已连接')],
    ['Terminal','tcpdump','工具可用',good('通过')],['ShieldCheck','采集权限','ops · ens192',good('已授权')],
    ['Timer','远端自动停止','时长与容量双重限制',good('已启用')]]
  const filter = [['采集主机',mono('web-01 · '+a)],['网卡','ens192'],['协议与端口',mono('TCP · 443')],['对端地址',mono(b)],['管理连接','排除当前 SSH 流量']]
  const pcap = 'web-01_1219_143600.pcap'
  const capture = (id,title,actions,body,extra) => add('J'+id,title,'F08',v1,source,actions,body,extra)

  // J / Diagnostics
  add('J01','网络诊断','F08 F11',v1,'选择测试来源 · 本机可直接运行基础诊断',btn('诊断记录','History'),
    stack(
      card('',between(statusTitle('当前来源','web-01 · '+a),row(warn('生产环境'),btn('切换为本机','Laptop')))),
      cols(
        card('连通性',list([
          ['Activity','Ping','查看往返时延与丢包率',icon('ChevronRight',16)],
          ['Cable','TCP 端口测试','测试指定服务端口',icon('ChevronRight',16)],
          ['Globe','DNS 查询','解析 IPv4 和 IPv6 地址',icon('ChevronRight',16)],
          ['Radio','远端抓包','从当前 SSH 会话采集 PCAP',good('可用')]])),
        card('最近测试',list([
          ['Cable','TCP · '+api,'本机 · 14:33:14',good('已连接')],
          ['Activity','Ping · '+api,'本机 · 14:33:06',warn('无回应')],
          ['Activity','Ping · '+api,'web-01 · 14:32:16',good('0% 丢包')],
          ['Globe','DNS · '+api,'web-01 · 14:31:20',good('已解析')]]))),
      hint('切换来源后，已保存的结果会继续标注原来的发起设备。')))
  add('J02','Ping 测试','F11',v1,testHeader(web,api,'ICMP','14:32:16'),row(copy,run),
    stack(
      grid([from,aim,select('次数','4 次'),select('间隔 / 超时','1 秒 / 2 秒')],4),
      four(met('已发送 / 收到','4 / 4','Send'),met('丢包率','0%','Activity'),un('平均时延','2.2 ms','Timer'),un('最大时延','2.8 ms','MoveUp')),
      cols(
        card('往返时延',stack(chart([2.1,2.8,1.6,2.3],'green',130),between(dim('第 1 次'),dim('最小 1.6 ms'),dim('第 4 次'))),good('正常')),
        compact('逐次响应 · '+b,['序号','目标 IP','时延','结果'],['2.1','2.8','1.6','2.3'].map((v,i)=>['0'+(i+1),mono(b),v+' ms',good('收到')]), ([n,,ms,res])=>['','第 '+n+' 次',ms,res])),
      between(dim('本次用时 3.1 秒 · 每次 56 B'),btn('从本机对比','ArrowLeftRight'))),basic(0))
  add('J03','Ping 未收到回应','F11',v1,testHeader(local,api,'ICMP','14:33:06'),run,
    stack(hint('未收到 ICMP 回应。已有 SSH 会话保持连接，可继续检查业务端口。','amber'),
      four(un('发送','4','Send'),met('收到','0','Inbox','amber'),met('丢包率','100%','Activity','amber'),un('平均时延','—','Timer')),
      cols(
        card('同一目标 · 不同来源',list([
          ['Laptop','本机 · ICMP','14:33:06 · 4 次超时',warn('无回应')],
          ['Server','web-01 · ICMP','14:32:16 · 平均 2.2 ms',good('可达')],
          ['Terminal','api-01 · SSH','现有会话 · 端口 22',good('已连接')]])),
        card('检查 HTTPS 端口',stack(pairs([['来源',local],['目标',mono(b+':443')],['协议','TCP']]),main('测试 TCP 443','Cable')))),
      code('Request timeout for icmp_seq 0–3\n4 packets transmitted, 0 received','原始结果')),basic(0))
  add('J04','TCP 端口测试','F11',v1,testHeader(local,api,'TCP','14:33:14'),row(copy,run),
    stack(grid([select('发起设备',local),aim,field('目标端口','443'),select('连接超时','3 秒')],4),
      card('连接结果',stack(
        endpoints(end('本机','14:33:14','Laptop'),end('TCP 握手','12.6 ms','ArrowRightLeft','green'),end('api-01',b+':443','Server','green')),
        hint('端口可连接。此结果仅验证 TCP 握手，应用和登录状态需另行检查。','green')),good('连接成功')),
      compact('同一主机的测试记录',['测试时间','发起设备','目标地址','协议','耗时','结果'],[
        ['14:33:14',local,mono(b+':443'),'TCP','12.6 ms',good('成功')],
        ['14:33:06',local,mono(b),'ICMP','—',warn('未收到回应')],
        ['14:32:16',web,mono(b),'ICMP','2.2 ms',good('成功')]], ([t,h,ip,p,ms,res])=>['',h+' · '+p+' · '+ip,t+' · '+ms,res])),basic(1))
  add('J05','DNS 查询','F11',v1,testHeader(web,api,'DNS','14:31:20'),row(copy,main('重新查询','RefreshCw')),
    stack(grid([from,field('查询域名',api),select('记录类型','A + AAAA')],3),
      table(['类型','查询结果','返回值','有效期','耗时'],[
        [mono('A'),good('已解析'),mono(b),'300 秒','4 ms'],[mono('AAAA'),gray('无记录'),'—','—','5 ms']]),
      cols(card('解析来源',pairs([['来源',web],['解析器','系统默认'],['状态码',mono('NOERROR')],['IPv4 地址','1 条']])),
        card('后续检查',list([
          ['Activity','Ping',b,icon('ChevronRight',16)],
          ['Cable','TCP 端口测试',b+':443',icon('ChevronRight',16)]]))),
      hint('该域名仅返回 IPv4 地址。AAAA 无记录与域名不存在是两种不同的结果。')),basic(2))
  const trace = (id,title,subtitle,actions,body,extra) => add('J'+id,title,'F11',later,subtitle,actions,body,extra)
  trace('06','路由跟踪',testHeader(local,api,'Traceroute','14:40:18'),row(copy,main('重新跟踪','Route')),
    stack(grid([select('发起设备',local),aim,select('最大跳数','16 跳'),select('每跳探测','3 次')],4),
      card('路径',between(...[['本机','起点'],['办公网关','1.0 ms'],['第 2 跳','无回应'],['接入层','9.4 ms'],['api-01','12.4 ms']].map(([n,t],i)=>stack(chip(n,i===2?'amber':'green'),dim(t)))),good('已到达目标')),
      compact('逐跳响应',['跳数','返回地址','第 1 次','第 2 次','第 3 次','状态'],[
        ['01','gw.example.test','1.2 ms','0.9 ms','0.9 ms',good('正常')],
        ['02','—','*','*','*',warn('无回应')],
        ['03','edge.example.test','9.1 ms','9.6 ms','9.5 ms',good('正常')],
        ['04',mono(b),'12.0 ms','12.6 ms','12.6 ms',good('目标')]], ([n,ip,m1,m2,m3,res])=>['',n+' · '+ip,[m1,m2,m3].join(' / '),res]),
      hint('第 2 跳未返回探测结果。后续节点和目标均有回应。')))
  trace('07','MTR 链路诊断',testHeader(web,api,'MTR','14:41:00'),danger('停止测试','Square'),
    stack(card('连续采样',track('每秒采样一次','30 秒','60 秒',50),good('运行中')),
      table(['节点','已发','丢包率','最近','平均','最小','最大'],[
        ['edge.example.test',30,color('3.3%','amber'),'1.1 ms','1.2 ms','0.8 ms','1.9 ms'],
        [mono(b),30,color('0%','green'),'2.2 ms','2.1 ms','1.6 ms','2.8 ms']]),
      card('目标时延',stack(chart([1.6,2.1,2.5,2,1.8,2,2,2.6,2.8,1.9,1.8,1.9,2.2,2.3,2.1,1.8,2.3,2.1,2,2.2],'green',108),between(dim('14:41:00'),dim('单位 ms'),dim('14:41:30'))),mono(b)),
      hint('中间节点有一次未回应，最终目标收到全部 30 次响应。')))
  const https = 'https://'+api+'/health'
  trace('08','HTTP / HTTPS 检测',testHeader(web,api,'HTTPS','14:42:09'),row(copy,run),
    stack(grid([from,field('请求地址',mono(https)),select('请求方法','GET')],3),
      four(met('响应状态','200 OK','CircleCheck'),un('连接时间','2 ms','Cable'),un('首字节','38 ms','Timer'),met('总耗时','42 ms','Clock3')),
      cols(card('请求阶段',stack(...[['DNS 查询','4 ms',10],['TCP 连接','2 ms',5],['TLS 握手','8 ms',19],['等待首字节','24 ms',57],['内容接收','4 ms',10]].map(([t,d,p])=>between(dim(t),'<div style="flex:1;min-width:60px">'+progress(p,'green')+'</div>',mono(d))))),
        card('响应信息',stack(pairs([['协议','HTTP/2'],['重定向','0 次'],['证书',good('验证通过')]]),code('{"status":"UP","version":"2.8.3"}','响应正文'))))))
  trace('09','TLS 证书检查',testHeader(web,api,'TLS','14:42:15'),run,
    stack(grid([from,field('服务器名称',api),field('目标端口','443')],3),
      card('证书有效期',stack(between(mono('2026-09-20'),color('剩余 90 天','green'),mono('2027-03-19')),progress(50,'green')),good('验证通过')),
      cols(card('证书信息',pairs([['使用者',mono(api)],['颁发者','Example Internal CA'],['签名算法',mono('SHA256-RSA')],['协商协议','TLS 1.3']])),
        card('验证项目',list([testRow('域名匹配',api,'Globe'),testRow('信任链','本机信任库 · web-01','ShieldCheck'),testRow('有效期','证书处于有效期内','CalendarCheck')])))))
  trace('10','网卡信息',source+' · 14:43:12',main('刷新','RefreshCw'),
    stack(four(met('已启用','2 / 2','Network'),un('接收','1.2 MiB/s','ArrowDown'),met('发送','368 KiB/s','ArrowUp'),un('默认接口','ens192','Cable')),
      table(['接口','地址','类型','MTU','状态'],[
        [mono('ens192'),mono(a+'/24'),'以太网','1500',good('在线')],[mono('lo'),mono('127.0.0.1/8'),'回环','65536',gray('本机')]]),
      card('ens192 · 网络收发',cols(stack(dim('接收 · 近 60 秒'),chart([34,31,33,41,25,28,58,55,62,44,40,44,51,45],'blue',110)),stack(dim('发送 · 近 60 秒'),chart([14,18,21,17,23,22,24,46,27,25,21,15,17,19],'green',110))),toggle('隐藏回环接口',false))),net(0))
  trace('11','路由与网关',source+' · 14:43:12',main('刷新','RefreshCw'),
    stack(card('默认出口',endpoints(end('地址',a,'Server'),end('网卡','ens192','Cable'),end('默认网关','192.0.2.1','Router','green'))),
      table(['目标网络','下一跳','接口','优先值','来源'],[
        [mono('0.0.0.0/0'),mono('192.0.2.1'),'ens192','100','静态'],
        [mono('192.0.2.0/24'),'直连','ens192','100','内核'],
        [mono('127.0.0.0/8'),'本机','lo','0','本地表']]),
      card('目标路由',between(line(strong(web),mono('ens192'),mono(b)),good('同网段直连')))),net(1))
  trace('12','网络连接与监听',source+' · 14:43:12',main('刷新','RefreshCw'),
    stack(grid([field('搜索','端口、地址或进程'),select('协议','TCP'),select('状态','全部状态')],3),
      table(['本地端点','对端','进程','协议','状态'],[
        [mono('0.0.0.0:22'),'—','sshd','TCP',gray('监听')],
        [mono('0.0.0.0:443'),'—','nginx','TCP',gray('监听')],
        [mono('127.0.0.1:8080'),'—','gateway','TCP',gray('监听')],
        [mono(a+':49124'),mono(b+':443'),'gateway','TCP',good('已连接')]]),
      card('选中连接',between(line(strong('gateway'),mono(b+':443')),btn('查看服务','Stethoscope'))),
      hint('进程信息取决于当前账号的可见范围。')),net(2))
  const job = 'PC-143600'
  const limits = [['最长时间','30 秒'],['容量上限','20 MiB'],['停止条件','任一限制先触发']]
  const captureSteps = i => steps(['采集设置','核对范围','正在采集','下载文件'],i)
  capture('13','远端抓包',main('核对范围','ArrowRight'),
    stack(captureSteps(0),
      cols(card('采集范围',stack(select('采集主机','web-01 · '+a),grid([select('网卡','ens192'),select('协议','TCP')],2),grid([field('对端地址',b),field('端口','443')],2),check('排除当前 SSH 连接',true))),
        stack(card('自动停止',stack(grid([field('时长上限','30 秒'),field('文件上限','20 MiB')],2),dim('任一上限触发时，由远端停止采集。'))),
          card('环境检查',list(preflight.slice(0,3))))),
      hint('仅采集已获授权的流量。文件可能包含敏感业务数据。','amber')))
  capture('14','确认抓包范围',row(btn('返回修改','ChevronLeft'),main('开始采集','Radio')),
    stack(captureSteps(1),hint('即将在生产环境写入临时抓包文件，完成后请下载并清理。','amber'),
      cols(card('采集对象',pairs(filter),warn('生产环境')),card('远端保护',pairs([...limits,['断开 SSH','限制继续生效'],['文件格式','PCAP']]),good('检查通过'))),
      card('授权确认',stack(check('已获得 web-01 的采集授权，并核对网卡和对端地址',true),dim('采集任务以 ops 身份运行，仅管理本次任务创建的文件。')))))
  capture('15','正在抓包',danger('停止采集','Square'),
    stack(captureSteps(2),
      four(met('已用时间','18 秒','Timer'),un('文件大小','4.8 MiB','File'),un('已收数据包','5,912','Package'),met('内核丢包','0','Activity')),
      cols(card('任务限制',stack(track('采集时间','18 秒','30 秒',60),track('文件大小','4.8 MiB','20 MiB',24,'blue'),dim('预计 12 秒后自动停止。')),good('采集中')),card('采集范围',pairs(filter))),
      code('14:36:00   '+job+'   远端保护已启动\n14:36:00   ens192      开始采集\n14:36:18   '+pcap+'   4.8 MiB','任务记录')))
  capture('16','抓包已完成',row(btn('清理远端文件','Trash2'),main('下载 PCAP','Download')),
    stack(captureSteps(3),card('采集文件',stack(between(row(icon('FileCheck',20),strong(pcap)),mono('7.9 MiB')),progress(100,'green'),between(dim('14:36:00 — 14:36:30'),good('达到时长上限'))),mono(job)),
      cols(card('采集范围',pairs(filter)),card('采集结果',pairs([['持续时间','30 秒'],['捕获包数','9,612'],['内核丢包','0'],['保存位置','web-01 · 任务目录'],['本地副本',gray('未下载')]]))),
      hint('下载后可用本地分析工具读取 PCAP。清理前请确认文件已经保存。')))
  capture('17','抓包文件下载',btn('取消下载','X'),
    stack(card(pcap,stack(track('通过 SFTP 下载','5.5 MiB','7.9 MiB',70),between(dim('1.2 MiB/s'),dim('预计剩余 2 秒'))),good('70%')),
      cols(card('源文件',pairs([['任务标识',mono(job)],['服务器',web],['采集网卡','ens192'],['文件大小','7.9 MiB']])),
        card('本地保存',stack(field('位置',mobile?'下载 / 抓包':ui.os==='Windows'?'下载 / WYL Ops':'~/Downloads/WYL Ops'),check('下载后校验文件完整性',true),check('下载后打开所在目录',false)))),
      hint('取消下载将保留远端文件，可从任务记录中重新下载。')))
  capture('18','清理抓包文件',row(btn('保留','X'),danger('确认清理','Trash2')),
    stack(hint('清理后无法再从服务器下载此文件，其他采集任务不受影响。','amber'),
      card('本次清理范围',pairs([['任务',mono(job)],['远端主机',web+' · '+a],['文件',mono(pcap)],['释放空间','7.9 MiB']]),warn('仅远端')),
      card('本地副本',list([['FileCheck',pcap,'7.9 MiB · SHA-256 一致',good('已保存')]])),
      check('已核对本地副本，删除本次任务的远端文件',true)))
  capture('19','抓包暂不可用',main('重新检查','RefreshCw'),
    stack(hint('ops 对选定网卡没有采集权限，任务未启动。','red'),
      cols(card('环境检查',list([preflight[0],preflight[1],['ShieldAlert','采集权限','ops · ens192',bad('权限不足')],preflight[3]])),
        card('检查范围',pairs(filter))),
      code('ens192: Permission denied','远端错误'),dim('请联系管理员确认网卡授权。也可返回网络诊断，使用无需抓包的连通性测试。')))
  capture('20','恢复抓包任务',main('重新连接','RefreshCw'),
    stack(hint('SSH 连接中断，暂时无法确认任务状态。已设置的远端限额继续生效。','amber'),
      cols(card('断开前的最后一次采样',pairs([['任务',mono(job)],['最后更新','14:36:18'],['文件大小','4.8 MiB'],['已用时间','18 秒'],['当前状态',gray('待核实')]])),
        card('停止条件',stack(pairs(limits),dim('重连后先查询原有任务，不会自动启动新抓包。')))),
      card('重连后',steps(['查找任务','核对状态','下载或清理'],0))))
  add('J21','诊断记录','F08 F11',v1,date+' · 按来源独立保留结果',btn('导出记录','Download'),
    stack(grid([field('搜索目标',api),select('发起设备','全部来源'),select('工具','全部工具')],3),
      compact('已完成测试',['时间','来源','目标','工具','结果','详情'],[
        ['14:36:30',web,mono(b+':443'),'远端抓包',good('已完成'),'7.9 MiB'],
        ['14:33:14',local,mono(b+':443'),'TCP',good('连接成功'),'12.6 ms'],
        ['14:33:06',local,api,'Ping',warn('无回应'),'4 次超时'],
        ['14:32:16',web,api,'Ping',good('全部收到'),'2.2 ms'],
        ['14:31:20',web,api,'DNS',good('已解析'),b]], ([t,h,ip,p,res,details])=>['',p+' · '+ip,t+' · '+h+' · '+details,res]),
      card('来源对比',between(dim('同一目标 · 本机与 web-01 的 Ping 结果不同'),btn('查看对比','ArrowLeftRight')))))
  add('J22','ICMP 不可用','F11',v1,testHeader(local,api,'ICMP','14:46:02'),main('切换为 TCP 测试','Cable'),
    stack(hint('当前设备未提供可用的 ICMP 能力，尚未发送数据包。','amber'),
      cols(card('测试信息',pairs([['发起设备',local],['目标域名',api],['协议','ICMP'],['发送数量','0'],['结果',gray('未执行')]])),
        card('可用选项',list([['Cable','测试 TCP 端口',b+':443',icon('ChevronRight',16)],['Server','改从 web-01 发起','重新检查远端 Ping 能力',icon('ChevronRight',16)]]))),
      code('ICMP socket unavailable · Permission denied','本机错误'),
      dim('TCP 测试会生成独立记录，原 ICMP 结果保留。')),basic(0))
  add('J23','端口连接失败','F11',v1,testHeader(local,api,'TCP','14:47:02'),run,
    stack(hint('目标拒绝连接，请核对服务端口和监听状态。','red'),
      grid([select('发起设备',local),aim,field('目标端口','8443'),select('超时','3 秒')],4),
      table(['时间','目标','阶段','状态','耗时'],[
        ['14:47:02',mono(b+':8443'),'TCP 握手',bad('连接被拒绝'),'11 ms'],
        ['14:46:34',mono(b+':8443'),'TCP 握手',warn('等待超时'),'3 秒'],
        ['14:46:12',api,'DNS',bad('解析失败'),'—']]),
      code('ECONNREFUSED · '+b+':8443','最近一次错误'),
      between(dim('已有 SSH 会话不受影响。'),btn('排查服务','Stethoscope'))),basic(1))
  add('J24','DNS 查询异常','F11',v1,testHeader(local,'preview.example.test','DNS','14:48:02'),main('重试查询','RotateCw'),
    stack(grid([select('发起设备',local),field('查询域名','preview.example.test'),select('记录类型','A')],3),
      hint('解析器返回 NXDOMAIN。请核对域名拼写与当前网络的解析范围。','amber'),
      table(['发起时间','发起设备','解析器','状态','原始结果'],[
        ['14:48:02',local,'系统默认',bad('域名不存在'),mono('NXDOMAIN')],
        ['14:47:45',local,'系统默认',warn('查询超时'),mono('ETIMEDOUT')],
        ['14:47:12',web,'系统默认',gray('无 A 记录'),mono('NOERROR')]]),
      between(dim('不同来源的 DNS 结果已分开保存。'),btn('从远端复查','Server'))),basic(2))

  // K / Forwarding and gateways
  const k = (n,title,refs,phase,h,action,body,extra) => add('K'+n,title,refs,phase,h,action,body,extra)
  const loop = p => '127.0.0.1:'+p, win = 'desk.example.test'
  const tunnel = 'F09 R15'
  const tunnelTabs = i => tabs('本地转发|远端转发|动态转发',i)
  const tunHost = select('SSH 会话','web-01 · ops@'+a)
  const ports = (label,n) => grid([field(label,'127.0.0.1'),field('监听端口',n)],2)
  const forward = (title,n,host) => grid([field(title,host),field('目标端口',n)],2)
  const tunControls = row(btn('仅保存','Save'),main('保存并启动','Play'))
  const bound = '业务看板', remote = '回调调试', socks = '内部代理', gateway = '桌面网关'
  const localBound = loop(18080), localDest = b+':8080'
  const readiness = card('启动检查',list([
    testRow('SSH 会话','web-01 · 已连接','Terminal'),
    testRow('监听范围','仅允许回环地址','LockKeyhole'),
    testRow('端口状态','当前可用，启动时重新确认','CircleCheck')]))
  k('01','全局隧道','F09 R15 R28 R29',v1,'业务平台 · 全部 SSH 会话',main('新建隧道','Plus'),
    stack(four(met('运行中','2','Waypoints'),un('活动连接','4','Cable'),met('已停止','1','CircleStop','gray'),met('需处理','1','TriangleAlert','amber')),
      compact('隧道与端点',['隧道','方向','监听端点','目标端点','来源','状态','操作'],[
        [strong(bound),'本地',mono(localBound),mono(localDest),web,good('运行中'),row(icon('Copy',16),icon('Square',16))],
        [strong(socks),'动态',mono(loop(1080)),'SOCKS5','api-01',good('运行中'),row(icon('Copy',16),icon('Square',16))],
        [strong(remote),'远端',mono(loop(9080)),mono(loop(3000)),web,gray('已停止'),icon('Play',16)],
        [strong(gateway),'本地',mono(loop(13389)),mono(win+':3389'),web,warn('端口占用'),icon('Pencil',16)]], ([name,kind,lp,rp,h,state,act])=>['',name+' · '+kind+' · '+h,lp+'<br>→ '+rp,stack(state,act)]),
      card(bound+' · 连接详情',between(row(chip('3 条连接'),dim('运行 28 分钟'),mono(localBound)),btn('复制本地地址','Copy'))),
      dim(mobile?'Android 进入后台后，转发可能中断。':'关闭应用时将停止由本应用启动的转发。')))
  k('02','新建本地转发',tunnel+' R29',v1,source,tunControls,
    stack(card('转发路径',endpoints(end('本机监听',localBound,'Laptop'),end('SSH 会话',web,'Lock'),end('远端目标',localDest,'Server','green'))),
      cols(card('转发设置',stack(grid([field('名称',bound),tunHost],2),ports('本机监听地址','18080'),forward('目标主机','8080',b))),readiness),
      hint('连接本机的 18080 端口时，将由 web-01 访问 api-01 的 8080 端口。')),tunnelTabs(0))
  k('03','新建远端转发',tunnel,v1,source,tunControls,
    stack(card('转发路径',endpoints(end('web-01 监听',loop(9080),'Server'),end('SSH 会话',web,'Lock'),end('本机目标',loop(3000),'Laptop','green'))),
      cols(card('转发设置',stack(grid([field('名称',remote),tunHost],2),ports('远端监听地址','9080'),forward('本机目标地址','3000','127.0.0.1'))),
        card('远端监听策略',stack(pairs([['申请范围','仅远端回环'],['实际绑定',gray('启动时核实')],['异常处理','停止并报告原因']]),hint('仅当服务器允许绑定到指定回环地址时继续。','amber'))))),tunnelTabs(1))
  k('04','新建动态转发',tunnel,v1,'生产环境 · api-01 · ops@'+b,tunControls,
    stack(card('动态代理',endpoints(end('本机代理',loop(1080),'Laptop'),end('SSH 会话','api-01','Lock'),end('目标地址','按应用请求确定','Globe','green'))),
      cols(card('代理设置',stack(grid([field('名称',socks),select('SSH 会话','api-01 · '+b)],2),ports('本机监听地址','1080'),select('代理类型','SOCKS5'))),
        card('连接参数',stack(pairs([['代理协议','SOCKS5'],['主机',mono('127.0.0.1')],['端口',mono('1080')],['监听范围','仅本机']]),check('启动后复制代理地址',true)))),
      hint('仅使用此代理的应用会通过隧道发起请求。')), {...tunnelTabs(2),host:'api-01'})
  k('05','监听端口已被占用',tunnel+' R29',v1,gateway+' · 本地转发',main('重新检查','RotateCw'),
    stack(hint('13389 已由其他进程监听。本次转发未启动，请修改端口后重新检查。','red'),
      cols(card('冲突详情',pairs([['监听地址',mono(loop(13389))],['目标端点',mono(win+':3389')],['来源会话',web],['检查时间','14:48:16'],['系统错误',mono('EADDRINUSE')]]),bad('未绑定')),
        card('更换本地端口',stack(ports('监听地址','13390'),dim('仅修改当前隧道，保留已有连接。'),check('同步调整引用此隧道的桌面配置',true)))),
      card('更新后的路径',line(mono(loop(13390)),web,mono(win+':3389')),warn('待验证'))))
  k('06','隧道连接详情',tunnel+' R28',v1,source,row(btn('复制本地地址','Copy'),danger('停止隧道','Square')),
    stack(card(bound,endpoints(end('本地监听',localBound,'Laptop'),end('SSH 会话','ops@web-01','Lock'),end('远端目标',localDest,'Server','green')),good('运行中')),
      four(met('连接数','3','Cable'),un('累计接收','8.6 MiB','ArrowDown'),un('累计发送','1.2 MiB','ArrowUp'),met('已运行','28 分钟','Clock3')),
      table(['连接来源','开始时间','接收','发送','状态'],[
        [mono(loop(51326)),'14:43:11','6.2 MiB','0.8 MiB',good('已连接')],
        [mono(loop(51470)),'14:45:43','1.8 MiB','0.3 MiB',good('已连接')],
        [mono(loop(51871)),'14:47:27','0.6 MiB','0.1 MiB',good('已连接')]])))
  k('07','远端监听策略冲突',tunnel,v1,source,main('返回修改','Pencil'),
    stack(hint('服务器没有按指定范围监听。已撤销本次转发，避免扩大访问范围。','red'),
      card(remote,grid([end('申请绑定',loop(9080),'Lock'),end('实际绑定','0.0.0.0:9080','TriangleAlert','amber'),end('撤销结果','已停止监听','ShieldCheck','green')],3),warn('策略不符')),
      cols(card('远端检查',pairs([['主机',web],['端口','9080'],['连接方向','远端 → 本机'],['本机目标',mono(loop(3000))]])),
        card('下一步',stack(strong('确认服务器允许回环地址绑定'),dim('请管理员核对 GatewayPorts 策略。修改前保持隧道关闭。'),btn('复制诊断详情','Copy'))))))
  k('08','确认停止隧道',tunnel+' R28',v1,bound+' · 本地转发',row(btn('继续运行','X'),danger('停止隧道','Square')),
    stack(hint('停止后，正在使用这条隧道的 3 个连接将断开。SSH 终端会保持连接。','amber'),
      card('受影响的隧道',pairs([['名称',bound],['来源',source],['本机监听',mono(localBound)],['远端目标',mono(localDest)],['活动连接','3 条']])),
      card('保留项',row(check('保留隧道配置',true),check('保留来源 SSH 会话',true)))))
  const browserPath = 'http://'+localBound+'/status'
  k('09','SSH 远程浏览器','R16',later,bound+' · 经 web-01 访问内网 Web 服务',btn('关闭浏览会话','X'),
    stack(between(row(icon('ArrowLeft'),icon('ArrowRight'),icon('RotateCw'),mono(browserPath)),tag('会话隔离','blue')),
      card('',stack(between(row(icon('Boxes',20),strong('业务平台 · 服务状态')),good('运行正常')),
        four(met('服务','3 / 3','Boxes'),un('响应','42 ms','Timer'),met('成功率','99.98%','Activity'),un('版本','2.8.3','Tag')),
        list([['Layers','gateway','入口服务',good('就绪')],['Server','platform-api','业务接口',good('就绪')],['Database','redis','缓存',good('就绪')]]))),
      between(dim('独立 Cookie 存储 · 网页无权访问客户端接口'),btn('隧道详情','Waypoints'))))
  k('10','ProxyJump 跳板配置','R17',later,'测试环境 · test-01 · 192.0.2.73',row(btn('保存','Save'),main('验证路径','Route')),
    stack(card('连接路径',line(strong(local),mono('gate.example.test'),mono('relay.example.test'),strong('test-01'))),
      table(['顺序','跳板机','端口','认证方式','主机密钥','操作'],[
        ['01',mono('gate.example.test'),'22','系统密钥代理',good('已核对'),row(icon('ArrowDown',16),icon('Pencil',16))],
        ['02',mono('relay.example.test'),'22','私钥文件',warn('待核对'),row(icon('ArrowUp',16),icon('Pencil',16))]]),
      between(dim('按列表顺序连接，每一跳独立校验身份。'),btn('添加跳板机','Plus')),
      card('最终目标',grid([field('主机','test-01'),field('地址','192.0.2.73'),field('端口','22')],3))),{host:'test-01'})
  k('11','跳板机身份待复核','R17',later,'测试环境 · test-01 · 第 2 跳',row(btn('复制指纹','Copy'),main('检查配置','Pencil')),
    stack(hint('第 2 跳的主机密钥与保存记录不符。已中止后续连接。','red'),
      card('路径验证',list([
        ['ShieldCheck','gate.example.test','第 1 跳 · 密钥一致',good('通过')],
        ['ShieldAlert','relay.example.test','第 2 跳 · 密钥发生变化',bad('已拦截')],
        ['Server','test-01','192.0.2.73 · 目标主机',gray('未连接')]])),
      code('已保存  SHA256:1p1981kCTjv+Og2y+XwMKZH4ahJSUJML8PvaaLSbh74\n当前值  SHA256:cW9VVbMU3E0zLGBGIY+Up96L3CrbNuI5+HMjDgYgP9c','ED25519 主机密钥指纹'),
      dim('请通过独立渠道联系主机管理员核对变更。')),{host:'test-01'})

  // L / Remote access prototypes
  const l = (id,title,refs,h,act,body,extra) => add('L'+id,title,refs,(/^(0[1-6]|09|1[01]|2[1-3])$/).test(id)?later:lab,h,act,body,extra)
  const rdp = 'RDP · '+win+' · 3389', gRoute = '经 SSH 网关 · web-01'
  const rdTabs = i => tabs('连接|显示|共享|USB 设备',i)
  const rdActions = row(btn('保存','Save'),main('连接','Monitor'))
  const rdTarget = grid([field('主机名',win),field('端口','3389')],2)
  const rdForm = mode => card('连接设置',stack(select('连接方式',mode),rdTarget,grid([field('用户名','ops'),field('域','EXAMPLE')],2),check('每次连接时询问密码',true)))
  const rdHost = end('远程桌面',win+':3389','Monitor','green')
  const rdGateway = end('SSH 网关',web+' · 22','Lock')
  const vnc = 'VNC · lab.example.test · 5900'
  const serial = 'SN-0471'
  const usb = [['Usb','调试适配器',serial,true],['Usb','条码读取器','SN-0638',false],['Usb','USB 存储设备','无唯一序列号',false]]
  const routeBanner = card('连接路径',endpoints(end('本机',loop(13390),'Laptop'),rdGateway,rdHost),good('网关就绪'))
  l('01','远程桌面','R21 R25','业务平台 · 桌面会话',main('新建桌面','Plus'),
    stack(grid([field('搜索','名称或地址'),select('协议','全部协议'),select('连接方式','全部方式')],3),
      table(['名称','协议','目标','连接方式','状态','操作'],[
        [strong('运维工作站'),'RDP',mono(win+':3389'),gateway,good('已连接'),btn('进入','Monitor')],
        [strong('运维工作站 · 直连'),'RDP',mono(win+':3389'),'直接连接',gray('未连接'),btn('连接','Play')],
        [strong('测试桌面'),'VNC',mono('lab.example.test:5900'),'直接连接',gray('未连接'),btn('连接','Play')]]),
      card('当前桌面',between(line(strong('运维工作站'),mono('1920 × 1080'),dim('13 ms')),btn('显示设置','SlidersHorizontal'))),
      hint('使用已保存的 SSH 网关时，可从此处独立发起连接。')))
  l('02','RDP 直接连接','R21',rdp,rdActions,
    stack(cols(rdForm('直接连接'),card('目标核对',stack(pairs([['目标',mono(win+':3389')],['认证','连接时输入'],['证书','每个标签独立核对'],['共享目录',gray('已关闭')],['USB 转发',gray('已关闭')]]),btn('检查目标端口','Cable')))),
      hint('首次遇到未知证书时将显示 SHA-256 指纹。关闭标签后，临时信任失效。')),rdTabs(0))
  l('03','RDP 经 SSH 网关连接','R21',rdp,rdActions,
    stack(routeBanner,cols(rdForm('经 SSH 网关'),
      card('已保存的隧道',stack(select('隧道配置',gateway),pairs([['来源',web],['监听地址',mono(loop(13390))],['目标端点',mono(win+':3389')]]),check('连接时自动启动所选隧道',true)))),
      dim('无需先打开 SSH 终端。仅由此桌面启用的隧道可随桌面关闭。')),rdTabs(0))
  l('04','远程桌面显示设置','R25',rdp,btn('保存设置','Save',1),
    stack(cols(card('画面',stack(select('分辨率','1920 × 1080'),grid([select('缩放比例','125%'),select('画质','均衡')],2),toggle(ui.os==='macOS'?'使用 Retina 高分辨率':'使用高分辨率',true),toggle('窗口变化时自动调整分辨率',true))),
      card('全屏预览',stack('<div style="display:flex;aspect-ratio:16/8;max-height:190px;background:var(--bg);align-items:center;justify-content:center;border-radius:6px;border:1px solid var(--line)">'+stack(color(icon('Monitor',32),'green'),mono('1920 × 1080'))+'</div>',between(dim('显示器 1'),mono('60 Hz'))))),
      card('全屏模式',between(toggle('使用原生光标',true),toggle('跟随显示器刷新率',true)))),rdTabs(1))
  l('05','文件传输与剪贴板','R24',rdp,main('保存共享设置','Save'),
    stack(card('本次连接授权',stack(
      pairs([['本机 → Windows',toggle('允许发送文件',true)],['Windows → 本机',toggle('允许接收文件',false)],['双向文本',toggle('允许共享文本',false)]]),
      hint('仅对当前会话生效。断开连接后自动撤销本次授权。'))),
      cols(card('发送资料',stack(strong(win),dim(mobile?'从系统文件选择器中选取资料。':'选择本机资料或将文件拖到「上传资料」区域。'),
        dim('进入远端目标文件夹，粘贴后开始传输。'),main('选择文件','FileUp'))),
        card('目录映射',stack(tag('待验证','gray'),dim('当前版本只发送选定的文件，不共享整个本地目录。'),dim('目录映射需独立验证驱动器重定向与读写权限。')))),
      hint('文件传输受 Windows 策略限制。允许复制文字时，文件仍可能被禁用。','amber')),rdTabs(2))
  l('06','核对 RDP 证书','R22',rdp,row(btn('取消连接','X'),main('信任并连接','ShieldCheck')),
    stack(hint('证书颁发机构不受信任。请通过独立渠道核对指纹与目标身份。','amber'),
      cols(card('服务器证书',pairs([['目标',mono(win)],['颁发者','Example Remote Desktop CA'],['有效期至','2027-03-19'],['匹配域名',good('匹配')]])),
        card('授权范围',stack(strong('仅信任当前标签页'),dim('关闭后清除临时信任。其他标签仍需独立验证。'),hint('未通过正常证书验证时，USB 重定向保持关闭。','amber')))),
      card('SHA-256 指纹',code('2A:1D:91:E3:50:FA:80:21:98:5F:22:6C:07:52:BC:D3\n44:C9:6F:A1:AB:40:9E:8D:38:A8:9F:47:8D:0C:B8:79'),btn('复制指纹','Copy'))))
  l('07','USB 重定向','R22 R23',rdp+' · 证书已验证',main('应用更改','Check'),
    stack(hint('兼容性验证方案。设备须有唯一序列号，实际支持数量以硬件与驱动验证为准。','amber'),
      card('选择本地设备',stack(list(usb.map(([ic,t,n,on],i)=>[ic,t,n,i===2?gray('不可选'):check('共享',on)])),between(dim('已选 1 台 · 参考上限 32 台'),btn('刷新设备','RefreshCw')))),
      card('重定向目标',between(line(mono(serial),strong('远程 Windows'),mono(win)),tag('当前标签','blue'))),
      dim('连接期间申请更新选择。若驱动不支持在线切换，将保留当前连接并提示原因。')),rdTabs(3))
  l('08','USB 共享已停用','R22 R23',rdp+' · 临时信任',btn('查看证书','Shield'),
    stack(hint('当前标签使用临时信任，USB 重定向不可用。','amber'),
      card('安全检查',pairs([['连接目标',mono(win)],['服务器证书',warn('未通过完整验证')],['授权范围','当前标签'],['USB 共享',gray('已关闭')]])),
      card('恢复条件',stack(dim('由管理员配置受信任且匹配目标名称的证书，重新连接后再验证。'),btn('重新核对','RefreshCw')))),rdTabs(3))
  l('09','正在连接远程桌面','R21 R26',rdp,btn('取消连接','X'),
    stack(steps(['建立网关','验证证书','登录桌面','等待首帧'],3),routeBanner,
      card('运维工作站',stack(chip('正在等待第一帧画面','blue'),progress(80,'blue'),between(dim('已等待 3 秒'),dim('超时设置 15 秒'))),tag('连接中','blue')),
      code('14:52:03   SSH 网关已就绪\n14:52:04   证书已验证\n14:52:05   桌面身份验证通过\n14:52:06   等待远端画面','连接过程')))
  l('10','远程桌面连接失败','R26',rdp,row(btn('复制详情','Copy'),main('重试','RotateCw')),
    stack(hint('网关已连接，但目标端口 3389 拒绝连接。请核对远程桌面服务和监听端口。','red'),
      cols(card('连接阶段',list([
        ['ShieldCheck','SSH 网关','web-01',good('就绪')],
        ['Cable','目标端口',win+':3389',bad('被拒绝')],
        ['Shield','证书验证','未取得服务器证书',gray('未开始')],
        ['Monitor','桌面画面','等待连接',gray('未开始')]])),
        card('处理建议',stack(strong('先核对目标地址和端口'),dim('确认目标已开启远程桌面，并允许当前网关访问。'),btn('检查目标端口','Cable'),btn('编辑会话设置','Settings')))),
      code('14:52:21   '+win+':3389   ECONNREFUSED','原始错误')))
  const vncDesktop = () => {
    const signs=['主目录','文件系统','回收站']
    const top = '工作目录'
    const windowBar = between(row(icon('Folder',17),strong(top)),row(icon('Minus',13),icon('Square',12),icon('X',13)))
    const items = [['Folder','Documents','目录'],['Folder','Downloads','目录'],['FileText','status.txt','1 KB']]
    return '<div style="border-radius:8px;overflow:hidden;border:1px solid var(--line);background:'+'#31354e'+'">'+
      '<div style="display:flex;gap:18px;align-items:flex-start;padding:'+(mobile?'16px':'28px')+';min-height:'+(mobile?'290px':'375px')+'">'+
        (mobile?'':'<div style="width:92px;text-align:center">'+stack(...signs.map((s,i)=>'<div>'+icon(['Monitor','Folder','Trash2'][i],23)+'<div style="font-size:12px">'+s+'</div></div>'))+'</div>')+
        '<div style="margin:12px auto;width:100%;max-width:580px;background:var(--panel);border-radius:8px;overflow:hidden;border:1px solid var(--line)">'+
          '<div style="padding:12px 16px;border-bottom:1px solid var(--line)">'+windowBar+'</div>'+
          '<div style="padding:12px 16px">'+between(row(icon('ArrowLeft',15),icon('ChevronUp',15),dim('主目录'),icon('ChevronRight',13),top),icon('Search',15))+list(items.map(([ic,t,k])=>[ic,t,'',dim(k)]))+'</div></div>'+
      '</div><div style="background:var(--panel);padding:10px 18px">'+between(row(icon('Menu'),icon('Search'),color(icon('Folder'),'amber'),icon('SquareTerminal')),row(icon('Volume2'),icon('Wifi'),'14:52'))+'</div></div>'
  }
  for (const [id,title] of [['11','运维工作站'],['21','上传资料 · 等待远端粘贴'],['22','上传资料 · 正在发送'],['23','上传资料 · 文件传输受限']]) {
    l(id,title,id==='11'?'R21 R24 R25':'R24',rdp,'',require('./rdp.cjs')(ui,win,web,id),
      {custom:true,desktopSession:{name:'运维工作站',hostname:win}})
  }
  l('12','VNC 显示设置','R25',vnc,rdActions,
    stack(cols(card('桌面地址',stack(field('主机名','lab.example.test'),field('端口','5900'),select('连接方式','直接连接'))),
      card('显示偏好',stack(grid([select('画质','均衡'),select('帧率上限','60 FPS')],2),select('缩放','适应窗口'),toggle('全屏时使用原生光标',true)))),
      card('帧率限制',between(row(tag('30 FPS','gray'),tag('60 FPS','green'),tag('120 FPS','gray'),tag('240 FPS · 待验证','amber')),dim('显示器 60 Hz'))),
      hint('实际帧率取决于设备、可用带宽与对端能力。240 FPS 仅作兼容性评估。')))
  l('13','测试桌面','R25',vnc,row(btn('全屏','Maximize'),btn('断开','Unplug')),
    stack(between(row(good('已连接'),dim('直接连接')),row(icon('Keyboard'),icon('Clipboard'),icon('Settings'))),vncDesktop(),
      between(dim('VNC · 适应窗口 · 均衡画质'),row(mono('18 ms'),mono('60 FPS 上限')))))

  // SSHFS is a macOS-only concept, including the reverse mount.
  const remoteDir = '/srv/platform/logs', macDir = '~/Volumes/web-logs'
  const exportsDir = '~/Documents/交接资料', mountDir = '/home/ops/shared'
  const mount = (id,title,act,body,extra={}) => l(id,title,'R27','macOS · '+source,act,body,{...extra,macOnly:true})
  const directions = i => tabs('远端 → Mac|Mac → 远端',i)
  const mountFlags = row(check('只读',true),check('断线后自动恢复',true))
  const checks = (reverse=false) => card('挂载前检查',list([
      testRow(reverse?'远端 sshfs':'macFUSE 与 SSHFS',reverse?'web-01 · 已安装':'Mac · 已安装','Package'),
      testRow(reverse?'受限 SFTP 目录':'远端 SFTP',reverse?'仅授权所选目录':'web-01 · 可用','Lock'),
      testRow('挂载点为空',reverse?mountDir:macDir,'Folder'),
      testRow('目录所有权',reverse?'ops · 当前远端用户':'当前 Mac 用户','UserCheck')]),good('全部通过'))
  const mountButtons = row(btn('再次检查','RefreshCw'),main('挂载','HardDrive'))
  mount('14','SSHFS 目录挂载',main('新建挂载','Plus'),
    stack(four(met('已挂载','1','HardDrive'),un('只读','2','Lock'),met('待恢复','1','RefreshCw','amber'),un('可用空间','128 GiB','Database')),
      table(['名称','方向','源目录','挂载点','状态','操作'],[
        ['业务日志','远端 → Mac',mono(remoteDir),mono(macDir),good('已挂载'),icon('FolderOpen')],
        ['交接资料','Mac → 远端',mono(exportsDir),mono(mountDir),warn('待恢复'),icon('RefreshCw')]]),
      card('选中挂载 · 业务日志',stack(between(line(strong(web),mono(remoteDir),mono(macDir)),good('只读')),
        between(dim('挂载于 14:20 · 已启用断线恢复'),row(btn('在 Finder 中显示','FolderOpen'),btn('刷新状态','RefreshCw'))))),
      dim('仅列出 WYL Ops 管理的挂载。')))
  mount('15','挂载远端目录',mountButtons,
    stack(cols(card('挂载设置',stack(tunHost,field('远端源目录',remoteDir),field('Mac 挂载点',macDir),mountFlags)),checks()),
      card('访问路径',between(line(strong(web),mono(remoteDir),mono(macDir)),btn('在 Finder 中显示','FolderOpen'))),
      hint('文件将以只读方式显示在 Mac 上。挂载前再次检查目录所有权和内容。')),directions(0))
  mount('16','挂载 Mac 目录',mountButtons,
    stack(cols(card('挂载设置',stack(tunHost,field('Mac 授权目录',exportsDir),field('远端挂载点',mountDir),mountFlags)),checks(true)),
      card('访问范围',line(mono(exportsDir),strong('受限 SFTP'),mono('web-01 · '+mountDir))),
      hint('仅向当前主机开放已选择的目录。若无法限制访问范围，将停止挂载。','amber')),directions(1))
  mount('17','挂载状态与详情',row(btn('刷新状态','RefreshCw'),btn('在 Finder 中显示','FolderOpen')),
    stack(card('业务日志',endpoints(end('远端源',remoteDir,'Server'),end('访问模式','只读 · SFTP','Lock','green'),end('Mac 挂载点',macDir,'FolderOpen')),good('已挂载')),
      cols(card('挂载信息',pairs([['创建者','WYL Ops'],['任务编号',mono('FS-1420')],['连接主机',web],['自动恢复','开启'],['挂载时间','14:20:00']])),
        card('所在文件系统',stack(track('磁盘使用量','72 GiB','200 GiB',36),pairs([['可用空间','128 GiB'],['最近刷新','14:52:03']]),btn('卸载目录','HardDrive')))),
      dim('磁盘使用量为目录所在分区的整体数据。')))
  mount('18','挂载点检查失败',btn('选择其他目录','FolderOpen'),
    stack(hint('目标目录包含现有文件且所有者不匹配。没有执行挂载或修改目录。','red'),
      cols(card('Mac 挂载点',stack(field('当前目录','/Users/Shared/交接'),pairs([['目录内容','3 个项目'],['所有者','其他用户'],['操作状态',bad('已阻止')]]))),
        card('检查明细',list([testRow('macFUSE 与 SSHFS','已安装','Package'),testRow('远端 SFTP','可用','Server'),['Folder','非空目录','请改选空目录',bad('未通过')],['UserRound','所有者不匹配','请使用自己的目录',bad('未通过')]]))),
      card('替代挂载点',between(mono(macDir),main('使用并检查','RefreshCw')))))
  mount('19','挂载断线恢复',row(btn('取消重试','X'),main('立即恢复','RefreshCw')),
    stack(hint('网络中断，远端目录暂不可用。正在等待重新验证 SSH 连接。','amber'),
      card('交接资料',stack(line(mono(exportsDir),strong(web),mono(mountDir)),steps(['检查连接','验证授权','检查挂载点','恢复挂载'],0)),warn('待恢复')),
      cols(card('恢复策略',pairs([['方向','Mac → 远端'],['访问方式','只读'],['自动重试','第 2 次'],['下一次尝试','10 秒后']])),
        card('恢复前核对',stack(dim('重新确认远端身份并检查目录是否仍为空、归属是否变化。'),dim('如果授权已撤销或挂载点被占用，自动恢复将停止。'),btn('查看日志','ScrollText'))))))
  mount('20','卸载目录确认',row(btn('保留挂载','X'),danger('卸载目录','HardDrive')),
    stack(hint('卸载后，使用该路径的程序将无法继续读取远端文件。','amber'),
      card('业务日志',pairs([['任务编号',mono('FS-1420')],['挂载来源','由 WYL Ops 创建'],['源目录',mono(remoteDir)],['Mac 挂载点',mono(macDir)],['访问方式','只读']]),good('归属已核实')),
      card('本次操作',stack(check('卸载后暂停自动恢复',true),dim('只移除本次挂载。保留源文件、挂载点目录和配置，其他挂载不受影响。')))))
  return pages
}
