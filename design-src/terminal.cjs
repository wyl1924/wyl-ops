module.exports=u=>{
const {page,el,icon,btn,tag,color,mono,dim,strong,dot,row,between,stack,cols,grid,card,stats,pairs,field,select,check,toggle,notice,table,list,steps,progress,code,chart,mobile}=u
const pages=[]
const add=(id,title,refs,body,more={})=>pages.push(page(id,'终端',title,refs,more.phase||'首版',{nav:'terminal',body,...more}))
const time='14:32:06'
const a=[13,14,11,15,14,16,12,9,12,16,19,16,18,17,15,22,29,19,17,13,16,18,13,17,13,11,12,14,16,15,20,17,18,28,23,19,17,13,19,21,18]
const ram=[33,33,32,34,36,35,32,33,35,36,37,36,40,39,39,38,38,37,37,39,44,44,43,41,42,42,41,44,42,42,42,43,42]
const net=[7,13,9,12,11,8,8,10,8,17,15,9,10,12,14,13,22,38,28,29,20,15,19,13,13,9,16,18,15,22,17,16]
const chartBox=(ic,name,val,c,points)=>el('spark',between(row(icon(ic,16),name),color(strong(val),c)),chart(points,c,55))
const compact=el('inspector',
 between(el('insTitle','设备看板'),row(dot(),dim('实时'),icon('PanelRightClose',16))),
 el('miniOS',el('hostLogo',icon('Server',22)),el('osInfo',strong('web-01'),el('micro','麒麟 V10'))),
 pairs([['运行时间','32 天 3 小时'],['平均负载',mono('0.32  0.41  0.28')]]),
 chartBox('Cpu','CPU','18%','green',a),
 chartBox('MemoryStick','内存','42%','blue',ram),
 el('spark',between(row(icon('HardDrive',16),'磁盘'),color(strong('36%'),'amber')),progress(36,'amber'),between(dim('根分区 /'),mono('72 / 200 GB'))),
 el('spark',between(row(icon('ArrowRightLeft',16),'网络 I/O'),dim('全部网卡')),chart(net,'purple',46),between(color('↓ 3.2 MB/s','purple'),color('↑ 1.1 MB/s','blue'))),
 el('quick',strong('常用工具'),el('quickGrid', [['Radio','Ping'],['SquareTerminal','Telnet'],['Globe','DNS'],['Cable','TCP'],['ScanLine','抓包'],['Waypoints','隧道']].map(([ic,t])=>btn(t,ic)))))
const shell=(cmd,host='web-01')=>color('ops@'+host,'green')+':'+color('~','blue')+'$ '+cmd
const head=el('termToolbar',row(tag('生产环境','amber'),mobile?'':icon('LockKeyhole',15),mono('ops@192.0.2.76')),mobile?icon('Activity',18):row(icon('Folder',16),'SFTP',dim('│'),icon('Network',16),'网络诊断',dim('│'),icon('Columns2',17),icon('Ellipsis',18)))
const tx=(out)=>'<pre class="tty">'+out.join('\n')+'</pre>'
const cur='<i class="cursor"></i>'
const commands=[
dim('麒麟 V10  ·  web-01  ·  SSH'),
'',
shell('uptime'),
mobile?' 14:32:06 up 32 days,  3:18,  2 users\n load average: 0.32, 0.41, 0.28':' 14:32:06 up 32 days,  3:18,  2 users,  load average: '+color('0.32, 0.41, 0.28','amber'),
'',
shell('systemctl status platform-api'),
color('● ','green')+'platform-api.service - Platform API',
'   Loaded: loaded (platform-api.service; enabled)',
'   Active: '+color('active (running)','green')+' since 09:16:32 CST',
' Main PID: 1284 (java)',
'    Tasks: 32',
'   Memory: 482.3M',
'',
shell('df -h /'),
dim('Filesystem      Size  Used Avail Use% Mounted on'),
'/dev/vda1       200G   72G  128G  '+color('36%','blue')+' /',
'',
shell('curl -s localhost:8080/health'),
'{"status":'+color('"UP"','green')+',"version":'+color('"2.8.3"','blue')+'}',
'',
shell(cur)]
const mobileKeys=el('softkeys', ['Esc','Ctrl','Alt','Tab','/','↑','↓','←','→'].map(k=>'<span>'+k+'</span>'))
const terminal=out=>el('ttyColumn',head,tx(out),mobile?mobileKeys:el('ttyTools',row(icon('BookOpen',16),'命令笔记',dim('│'),icon('History',16),'历史',dim('│'),icon('CodeXml',16),'自定义指令'),row(icon('Maximize',15),dim('全屏'))))
const main=(out,ins=true)=>el('ttyView',terminal(out),!mobile&&ins?compact:'')
add('B01','SSH 终端与实时看板','F01 F02 F05 R18 R20 R32',main(commands),{custom:true})
add('B02','专注终端','F02 R32',mobile?el('keyboardPage',tx(commands.slice(0,-1).concat([shell('systemctl is-active nginx'),color('active','green'),shell(cur)])),mobileKeys):main(commands,false),{custom:true,focus:true})
const dual=stack(notice('同步输入已关闭。每个终端只接收当前焦点中的输入。','blue'),
 cols(card('web-01',tx([shell('uptime'),'14:32:06 up 32 days,  3:18','load average: 0.32, 0.41, 0.28','',shell('systemctl is-active platform-api'),color('active','green'),'',shell(cur)]),tag('当前','green')),card('api-01',tx([shell('uptime','api-01'),'14:32:07 up 27 days,  2:08','load average: 0.44, 0.46, 0.29','',shell('systemctl is-active platform-api','api-01'),color('active','green'),'',shell('','api-01')]),tag('已连接','gray'))),
 card('运行日志 · web-01',tx(['14:32:02  '+color('INFO','green')+'  GET /health    200   4 ms','14:32:03  '+color('WARN','amber')+'  Worker queue at 72%','14:32:06  '+color('INFO','green')+'  GET /health    200   6 ms']),dim('跟随输出')))
add('B03','多终端分屏','R03 R04 R41',dual,{phase:'后续',hint:'业务平台  /  生产环境',actions:row(btn('水平分屏','Rows2'),btn('垂直分屏','Columns2'),btn('同步输入','Radio',1))})
add('B04','同步执行确认','R03',stack(notice('本次仅向下方勾选的 2 台生产主机发送一次命令。','amber'),card('待发送命令',code('systemctl is-active platform-api')),table(['选择','主机','连接','环境'],[['web-01','76'],['api-01','84']].map(([n,i])=>[check('选中',true),strong(n),mono('ops@192.0.2.'+i),tag('生产环境','amber')])),check('我已核对命令与目标主机',true)),{phase:'后续',hint:'2 个会话 · 各自保留输出',bottom:row(btn('取消'),btn('发送至 2 台','Send',1))})
add('B05','命令补全','R05 R06',stack(card('web-01',tx([shell('cd /opt/platform-api'),'',shell('systemctl st'+cur)])),card('候选命令',list([['History','systemctl status platform-api','今天 14:32',tag('当前会话')],['BookOpen','systemctl status nginx','服务状态',tag('命令笔记','blue')],['CodeXml','systemctl status --no-pager','不分页显示',tag('我的指令','purple')]]),dim('3 条')),notice('用方向键选择，按 Tab 补全，Esc 关闭。确认前不修改命令行。')),{phase:'后续',hint:'生产环境 · web-01'})
add('B06','命令历史','R06',stack(cols(field('搜索命令','systemctl'),select('会话','web-01 · 生产环境')),table(['时间','命令','操作'],['is-active platform-api','status nginx','status platform-api','list-units --failed','status chronyd','is-enabled platform-api'].map((x,i)=>['14:'+String(32-3*i).padStart(2,'0'),mono('systemctl '+x),row(btn('填入','CornerDownLeft'),icon('Copy'),icon('Trash2'))])),notice('仅记录允许保存的会话命令。密码输入与私密会话不记录。')),{phase:'后续',actions:btn('历史设置','Settings')})
add('B07','终端宏','R07',stack(card('巡检流程',steps(['服务状态','磁盘空间','负载','健康检查'],1),tag('录制中','red')),table(['顺序','步骤','命令','等待条件'],['systemctl is-active platform-api','df -h /','uptime','curl -s localhost:8080/health'].map((x,i)=>[i+1,['服务状态','磁盘空间','负载','健康检查'][i],mono(x),'上一步成功'])),row(toggle('出错后停止',true),toggle('记录延时',false))),{phase:'后续',hint:'web-01 · 排除密码与交互式敏感输入',actions:btn('结束录制','Square',2),bottom:row(btn('保存宏','Save'),btn('预览回放','Play',1))})
add('B08','宏回放','R07',stack(steps(['选择宏','核对目标','逐条执行','结果'],2),card('巡检流程',list(['服务状态','磁盘空间','负载','健康检查'].map((x,i)=>[['Check','Check','Loader','Clock'][i],x,['active','根分区占用 36%','等待输出','等待上一步完成'][i],tag(['成功','成功','执行中','等待'][i],['green','green','blue','gray'][i])]))),code('active\n/dev/vda1       200G   72G   128G   36%  /','终端输出')),{phase:'后续',hint:'业务平台 · 生产环境 · web-01',actions:row(btn('暂停','Pause'),btn('停止回放','Square',2))})
add('B09','终端录制','R36',stack(notice('录制内容可能包含敏感输出，请在导出前检查。','amber'),card('录制中',stack(between(row(dot('red'),strong('web-01 · 00:02:17')),btn('停止录制','Square',2)),progress(38))),card('本地记录',list([['FileVideo','业务平台例行检查','今天 14:12  ·  04:16',btn('回放','Play')],['FileText','服务日志排查','昨天 17:52  ·  02:46',btn('导出 RTF','Download')],['FileVideo','发布前预检','12 月 16 日  ·  03:25',btn('回放','Play')]]))),{phase:'后续',actions:btn('导入 asciinema v2','Upload',1)})
add('B10','录制回放','R36',stack(card('业务平台例行检查',tx(commands.slice(0,12)),tag('只读','blue')),progress(45),between(row(icon('SkipBack'),btn('继续','Play',1),icon('SkipForward'),mono('01:55 / 04:16')),row(btn('1.0×','ChevronDown'),btn('全屏','Maximize'))),notice('回放为本地录制，不会向服务器发送命令。')),{phase:'后续',hint:'web-01 · asciinema v2',actions:btn('导出 RTF','Download')})
add('B11','连接中断','F01 R34',stack(notice('web-01 心跳超时。其他会话不受影响。','amber'),card('会话状态',stack(pairs([['目标',mono('ops@192.0.2.76:22')],['最后响应','14:32:06'],['下一次重试','8 秒后 · 第 2 / 3 次']]),progress(34,'amber'))),code('14:32:06  Last response\n14:33:46  Connection timed out\n14:33:49  Reconnecting…','连接事件'),notice('上次命令结果未知，恢复连接后不会自动重放。')),{phase:'后续',hint:'生产环境 · 麒麟 V10',bottom:row(btn('取消重试'),btn('立即重连','RefreshCw',1))})
add('B12','输出与性能检查','R32 R33',stack(notice('测试配置预览，结果需在当前设备实际运行后记录。','blue'),stats([['每轮负载','864 KB','File'],['重复轮次','3 轮','Repeat'],['渲染模式','批量','Layers']]),card('测试条件',stack(cols(select('输出来源','本地标准样本'),select('标签页','前台与隐藏分别测试')),toggle('记录输入延迟和 CPU 时间',true))),table(['轮次','接收量','丢弃量','帧率','状态'],[1,2,3].map(i=>[i,'—','—','—',tag('未运行','gray')]))),{phase:'预研',actions:btn('开始测试','Play',1)})
add('B13','终端输入与软键盘','F02 R05',el('keyboardPage',head,tx([shell('uptime'),'14:32:06 up 32 days, 3:18, 2 users','load average: 0.32, 0.41, 0.28','',shell('systemctl status '+cur)]),el('keyHints','platform-api    ·    nginx    ·    chronyd'),mobileKeys,el('keyboard',['qwertyuiop','asdfghjkl','⇧zxcvbnm⌫'].map(s=>row(...s.split('').map(c=>'<i>'+c+'</i>'))),row('<i>123</i>','<i>中</i>','<i style="flex:5">空格</i>','<i>↵</i>'))),{custom:true,phoneOnly:true})
add('B14','浅色终端与看板','F02 F05 R35',main(commands),{custom:true,light:true})
add('B15','正在建立连接','F01 F02',stack(steps(['地址解析','主机指纹','身份认证','打开终端'],2),card('连接信息',pairs([['会话','web-01'],['地址',mono('192.0.2.76:22')],['用户',mono('ops')],['环境',tag('生产环境','amber')]])),card('连接事件',list([['Check','已连接到 SSH 服务','14:32:02',tag('通过')],['Fingerprint','主机指纹一致','14:32:03',tag('通过')],['Loader','等待认证结果','已等待 2 秒',tag('进行中','blue')]]))),{hint:'业务平台 · SSH',bottom:btn('取消连接','X')})
add('B16','断开当前会话','F01 F02',stack(notice('断开后，依赖该会话的端口转发将停止。请先确认关联任务。','amber'),card('当前主机',pairs([['主机','web-01'],['连接',mono('ops@192.0.2.76:22')],['环境',tag('生产环境','amber')]])),card('关联资源',list([['Waypoints','SSH 隧道','1 条本地转发',btn('查看')],['Folder','文件传输','无进行中的任务',tag('空闲','gray')]]))),{hint:'仅关闭 web-01，保留其他标签',bottom:row(btn('保持连接'),btn('断开连接','Unplug',2))})
add('B17','同步执行结果','R03',stack(notice('两台服务器已分别执行完成。请检查 api-01 的服务状态。','amber'),code('systemctl is-active platform-api','本次命令'),cols(card('web-01',stack(mono('ops@192.0.2.76'),code('active'),dim('退出码 0 · 耗时 86 ms')),tag('正常')),card('api-01',stack(mono('ops@192.0.2.84'),code('inactive'),dim('退出码 3 · 耗时 91 ms')),tag('已停止','amber'))),between(dim('本次同步已结束'),btn('排查 api-01','Stethoscope',1))),{phase:'后续',hint:'业务平台 · 生产环境 · 2 台主机'})
return pages}
