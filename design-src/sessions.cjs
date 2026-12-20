// Static examples only. No file access, device discovery, or network requests.
module.exports = ui => {
  const { page, icon, btn, tag, color, mono, dim, strong, dot, row, between, stack,
    cols, grid, card, pairs, field, select, check, toggle, notice, table,
    list, steps, progress, code, mobile } = ui
  const pages = []
  const add = (id, title, refs, phase, hint, options) => {
    const file = id[0] === 'D'
    pages.push(page(id, file ? '文件与传输' : '会话管理', title, refs, phase,
      { nav: file ? 'files' : 'terminal', hint, host: id === 'A08' ? 'dev-01' : ['A09','A10','A11'].includes(id) ? 'test-01' : 'web-01', ...options }))
  }
  const line = (text, style = '') => '<div style="min-width:0;overflow-wrap:anywhere;' + style + '">' + text + '</div>'
  const hash = text => line(text, 'font:13px/1.8 var(--mono);word-break:break-all')
  const small = text => line(text, 'font-size:12px;color:var(--muted)')
  const head = (a, b) => line(strong(a) + small(b))
  const wrap = (content, style = '') => line(content, 'border:1px solid var(--line);background:var(--bg);border-radius:8px;padding:16px;' + style)
  const pair = (a,b) => mobile ? line(a+b,'display:grid;grid-template-columns:1fr 1fr;gap:12px') : grid([a,b], 2)
  const address = (host,port) => {
    const a = field('主机地址',mono(host)), b = field('端口',mono(port))
    return mobile ? line(a+b,'display:grid;grid-template-columns:2fr 1fr;gap:12px') : cols(a,b,'2fr 1fr')
  }
  const primary = (name, symbol) => btn(name, symbol || '', 1)
  const action = (name, symbol, secondary = '取消') => row(btn(secondary), primary(name, symbol))
  const online = () => tag('已连接', 'green')
  const prod = () => tag('生产环境', 'amber')
  const sshTabs = 'SSH|Telnet|USB 串口|蓝牙 Console'
  const web = 'web-01 · ops@192.0.2.76'
  const dev = 'dev-01 · ops@192.0.2.185'
  const fingerprint = 'SHA256:C/dA0S7aNyJHviArkZtnqR0CJZSHIBje7U1uvQns3EU'
  const previous = 'SHA256:3lEOE7uxH2FxNWcAfK5YHud0LXcxLfDxFotaRZwXkns'
  const target = () => row(prod(), mono(web), dim('麒麟 V10'))
  const protocol = () => mobile ? '内置 SSH 客户端' : '系统 OpenSSH'
  const top = () => card('连接信息', stack(
    pair(field('会话名称', 'web-01'), select('所在分组', mobile ? '生产环境' : '业务平台 / 生产环境')),
    address('192.0.2.76','22'),
    pair(field('用户名', mono('ops')), field('标签', row(tag('网关', 'blue'), tag('核心服务', 'gray'))))
  ), prod())
  const login = byKey => card('身份认证', stack(
    select('认证方式', byKey ? '私钥' : '密码'),
    ...(byKey ? [
      field('私钥文件', between(mono('id_ed25519'), color('选择文件', 'green'))),
      field('私钥口令', '••••••••••', '未加密的私钥可留空。')
    ] : [field('登录密码', between(mono('••••••••••'), icon('EyeOff', 16)))]),
    row(icon('LockKeyhole', 15), dim(byKey ? '会话资料不包含私钥内容和口令。' : '仅用于本次连接，关闭会话后清除。')),
    toggle('连接后打开终端', true)
  ), tag(protocol(), 'gray'))
  const sessions = [
    ['web-01','192.0.2.76','生产环境','14:32','网关'],
    ['api-01','192.0.2.84','生产环境','14:18','业务接口'],
    ['test-01','192.0.2.73','测试环境','11:42','联调'],
    ['dev-01','192.0.2.185','开发环境','09:15','开发']
  ]

  add('A01', '会话列表', 'F01 R02', '首版', '业务平台 · 3 个分组 · 4 台主机', {
    tabs: '全部会话|最近使用|收藏', actions: row(btn('管理分组','FolderTree'), primary('新建连接','Plus')),
    body: stack(
      between(row(icon('Search',17), dim('搜索名称、地址或标签')), row(btn('所有协议','ChevronDown'), btn('连接状态','ListFilter'))),
      mobile ? card('',list(sessions.map(([name,address,group,time,label],i)=>[
        'Server',row(strong(name),i<2 ? prod() : dim(group)),
        line('SSH · '+address)+line(label+' · '+time),
        line(i<2 ? color('已连接','green') : dim('未连接'))+btn(i<2?'切换':'连接')
      ]))) : table(['会话','地址','分组','协议','状态','上次使用','操作'], sessions.map(([name,address,group,time,label],i) => [
        row(icon('Server',16),head(name,label)), mono(address), i < 2 ? prod() : group, 'SSH',
        i < 2 ? online() : tag('未连接','gray'), mono(time), btn(i < 2 ? '切换' : '连接',i < 2 ? 'CornerDownLeft' : 'Plug')
      ])),
      card('当前会话', cols(
        stack(target(), pairs([['主机端口','22'],['响应时间',mono('12 ms')]])),
        stack(row(btn('终端','Terminal'), btn('SFTP','Folder'), btn('设备看板','Activity')), row(btn('编辑资料','Pencil'),btn('断开连接','Unplug')))
      ), online())
    )
  })

  add('A02', '添加第一台主机', 'F01 F02', '首版', '新分组 · 尚未添加会话', {
    body: stack(
      line(stack(line(icon('MonitorUp',42),'color:var(--green)'),line('从一个 SSH 会话开始','font-size:21px;font-weight:600'),
        dim('填写服务器地址和用户名，登录时再提供密码或私钥。'),
        line(primary('新建连接','Plus'),'padding-top:8px')), 'padding:72px 8px 48px;text-align:center'),
      grid([
        card('连接设备',stack(dim('通过 Telnet 打开内网设备的交互终端。'), row(btn('选择协议','Cable')))),
        card('整理主机',stack(dim('按项目、运行环境或团队创建分组。'),row(btn('新建分组','FolderPlus')))),
        card('先试用工具',stack(dim('在本机检查网络或翻阅离线命令笔记。'), row(btn('查看工具','Wrench'))))
      ])
    )
  })

  add('A03', '管理会话分组', 'F01 R02', '首版', '业务平台 · 按环境组织', {
    actions: primary('新建分组', 'FolderPlus'),
    body: cols(
      stack(card('全部分组', list([
        ['FolderOpen','生产环境','2 台主机', tag('当前','green')],
        ['Folder','测试环境','1 台主机',icon('ChevronRight',16)],
        ['Folder','开发环境','1 台主机',icon('ChevronRight',16)]
      ])), card('最近使用', list([
        ['Clock3','web-01','生产环境',mono('14:32')],['Clock3','api-01','生产环境',mono('14:18')]
      ]))),
      stack(card('编辑分组', stack(
        pair(field('分组名称','生产环境'),select('归属项目','业务平台')),
        pair(select('分组方式','运行环境'),select('环境标识','生产 · 琥珀色')),
        field('说明','对外网关与业务接口'), between(btn('移除分组','Trash2'), primary('保存修改','Check'))
      ),prod()),card('组内主机',list([
        ['Server','web-01','192.0.2.76',btn('移出')],['Server','api-01','192.0.2.84',btn('移出')]
      ]),btn('添加主机','Plus'))), '0.82fr 1.4fr'
    )
  })

  for (const key of [false, true]) {
    add(key ? 'A05' : 'A04', key ? 'SSH 私钥登录' : 'SSH 密码登录', 'F02 R01', '首版',
      '新建连接 · 业务平台', {
        tabs: sshTabs, active: 0,
        body: stack(cols(top(),login(key),'1.15fr 1fr'),
          notice(key ? '确认私钥与目标账号匹配。首次连接时请向管理员核实主机指纹。' : '保存连接仅保留主机资料。首次登录需要核对主机指纹。','blue')),
        bottom: between(check('保存连接资料',true),action('连接','ArrowRight'))
      })
  }

  add('A06', '首次连接确认', 'F02', '首版', '核实主机身份 · SSH', {
    body: stack(
      steps(['连接主机','核对指纹','用户认证','打开会话'],1),
      cols(card('主机密钥',stack(
        target(),pairs([['目标端口',mono('22')],['密钥类型',mono('ED25519')],['本机记录',tag('首次连接','blue')]]),
        wrap(stack(between(strong('SHA-256 指纹'),btn('复制','Copy')),hash(fingerprint)))
      )),card('核实方式',stack(
        row(icon('ShieldQuestion',24),strong('请通过独立渠道确认')),
        dim('向管理员索取该主机的公钥指纹，逐字符对照。也可在受信任的控制台查看主机密钥。'),
        notice('指纹不一致或暂时无法核实时，请取消连接。','amber'),
        check('已确认主机地址和指纹一致',true)
      )), '1.27fr 1fr')
    ),bottom: action('信任并连接','ShieldCheck')
  })

  add('A07', '主机指纹变更', 'F02', '首版', 'SSH · 已中止连接', {
    actions: tag('连接已阻止','red'),
    body: stack(
      notice('主机密钥与本机记录不一致。已停止认证，未发送密码。','red'),
      card('身份比对',stack(target(),
        cols(wrap(stack(color('已保存 · ED25519','green'),hash(previous))),
          wrap(stack(color('当前收到 · ED25519','red'),hash(fingerprint)))),
        between(dim('端口 22 · 2026-12-19 14:32:06'),btn('复制差异','Copy'))
      )),
      card('下一步',list([
        ['MessageSquare','向管理员核实','确认服务器是否重装、换机或轮换了密钥。',tag('先核实','amber')],
        ['Shield','在受信主机中复核','确认新指纹后再更新记录并重新连接。',btn('查看记录','ArrowUpRight')]
      ]))
    ),bottom:btn('返回会话列表','ArrowLeft')
  })

  add('A08', '连接失败诊断', 'F01 F02', '首版', dev + ' · SSH', {
    actions: tag('认证失败','red'),
    body:stack(
      steps(['解析地址','建立连接','核对指纹','用户认证'],3),
      cols(card('认证未通过',stack(
        pairs([['地址',mono('192.0.2.185:22')],['账号',mono('ops')],['认证方式','私钥'],['主机指纹',tag('匹配','green')]]),
        code('Permission denied (publickey).','14:32:06 · SSH'),
        notice('服务器已响应，请确认账号和公钥授权。','amber')
      )),card('近期尝试',list([
        ['KeyRound','14:32 · 认证失败','请更换密钥或核对用户名。',tag('当前','red')],
        ['Clock3','14:31 · 连接中','已完成身份核对，等待认证。',dim('2 s')],
        ['Ban','14:28 · 端口拒绝','请核对 SSH 服务与端口。',dim('22')],
        ['TimerOff','14:26 · 连接超时','请检查客户端到目标的路由。',dim('10 s')],
        ['Unplug','14:23 · 连接失联','上次会话已断开。',dim('SSH')]
      ]))),
      between(row(dot('green'),dim(protocol() + ' 可用')),dim('重连后不会重放历史命令。'))
    ),bottom:action('重新连接','RotateCw','修改连接')
  })

  add('A09','Telnet 连接','F10 R01','首版','新建连接 · 测试环境',{
    tabs:sshTabs,active:1,
    body:stack(
      notice('Telnet 以明文发送输入和回显。请仅在可信网络内连接，不要使用 SSH 凭据。','amber'),
      cols(card('设备地址', stack(
        pair(field('会话名称','test-01'),select('分组','测试环境')),
        address('192.0.2.73','23'),
        field('标签','隔离测试')
      )),card('交互选项',stack(
        pair(select('字符编码','UTF-8'),select('换行','CR LF')),
        pair(select('终端类型','xterm'),select('回显','自动协商')),
        toggle('启用窗口大小协商',true),toggle('保存连接资料',false)
      ))),
      check('我已了解明文传输风险',true)
    ),bottom:action('连接设备','Cable')
  })

  add('A10','Telnet 交互终端','F10','首版','test-01 · 192.0.2.73:23',{
    actions:row(tag('明文连接','amber'),btn('断开','Unplug')),
    body:stack(
      between(row(online(),mono('Telnet'),dim('测试环境')),row(btn('换行设置','CornerDownLeft'),btn('清屏','Eraser'))),
      cols(code('test-01 console ready\n\nlogin: ops\nPassword:\n\nWelcome to test-01\n\nops@test-01:~$ hostname\ntest-01\nops@test-01:~$ date +%T\n14:32:06\n\nops@test-01:~$ ▋\n\n','test-01 · 交互会话'),
        card('协商结果',stack(pairs([['回显','由对端处理'],['终端类型',mono('xterm')],['换行',mono('CR LF')],['字符编码','UTF-8'],['窗口大小',mobile ? '42 × 26' : '96 × 30']]),
          notice('密码输入与交互内容不会自动写入命令历史。','amber'))),'1.9fr 1fr'),
      between(row(btn('Esc'),btn('Tab'),btn('Ctrl+C'),btn('↑'),btn('↓')),dim('已连接 00:02:18'))
    )
  })

  add('A11','Telnet 会话中断','F10','首版','test-01 · 192.0.2.73:23',{
    actions:tag('已断开','gray'),
    body:stack(
      code('ops@test-01:~$ uptime\n14:33:10 up 2 days, 02:14, 1 user\n\nConnection closed by foreign host.\n\n[14:33:14] 对端已关闭连接','交互记录 · 只读'),
      cols(card('对端关闭',stack(dim('连接曾建立并完成协商。重新连接后需要再次登录。'),pairs([['上次连接','14:29:48'],['会话时长','00:03:26']]))),
        card('重连选项',stack(pair(select('回显模式','自动协商'),select('换行','CR LF')),check('保留上次屏幕输出',true),dim('不会重新发送之前输入的内容。')))),
      notice('重连仍使用明文 Telnet。若只是检查端口，可改用 TCP 单端口测试。','amber')
    ),bottom:action('重新连接','RotateCw','关闭标签')
  })

  add('A12','USB 串口连接','R01','预研','新建连接 · 本机直连',{
    tabs:sshTabs,active:2,actions:btn('刷新设备','RefreshCw'),
    body:stack(
      cols(card('串口设备',stack(
        field('会话名称','机柜 A · 维护口'),
        select('设备',mobile ? 'USB Serial · CP2102' : 'CP2102 · USB Serial'),
        pairs([['厂商','Silicon Labs'],['端口',mono(mobile ? 'USB 1' : ui.os==='Windows' ? 'COM3' : '/dev/cu.usbserial-01')],['访问权限',tag('已授权','green')]])
      )),card('通信参数', stack(
        pair(select('波特率','115200'),select('数据位','8')),
        pair(select('停止位','1'),select('校验位','无')),
        pair(select('流控','无'),select('换行','CR LF')),
        toggle('本地回显',false)
      ))),
      notice(mobile ? '需要设备支持 USB Host。重新插入转换器后请重新授权。' : '如未列出设备，请检查驱动、数据线以及串口是否正被其他程序占用。','blue')
    ),bottom:action('打开串口','Cable')
  })

  add('A13','蓝牙 Console','R01','预研','新建连接 · 经典蓝牙 SPP',{
    tabs:sshTabs,active:3,actions:btn('刷新设备','RefreshCw'),
    body:stack(
      cols(card('已配对设备',stack(list([
        ['Bluetooth','Console-A','SPP 串行端口',tag('已选择','green')],
        ['Bluetooth','Console-B','设备不在附近',tag('离线','gray')],
        ['Bluetooth','Sensor-03','仅支持 BLE',tag('不兼容','amber')]
      ]),row(btn('系统蓝牙设置','ArrowUpRight')))),
      card('连接参数',stack(field('名称','机柜 A · 蓝牙维护口'),pair(select('编码','UTF-8'),select('换行','CR LF')),
        pairs([['设备','Console-A'],['服务','SPP'],['传输方式','RFCOMM']]),toggle('本地回显',false)))),
      notice('仅显示系统已配对的设备。连接前请核对机柜标签，避免误连同名设备。','blue')
    ),bottom:action('连接设备','Bluetooth')
  })

  add('A14','会话设置','R31 R01','后续','切换协议 · 草稿保留在当前窗口',{
    tabs:sshTabs,active:0,
    body:cols(stack(top(),row(toggle('自动打开终端',true),check('显示登录提示',true))),
      card('本窗口内的草稿',stack(list([
        ['Terminal','SSH','web-01 · 192.0.2.76',tag('编辑中','green')],
        ['Cable','Telnet','test-01 · 192.0.2.73',btn('切换')],
        ['Usb','USB 串口','CP2102 · 115200',btn('切换')],
        ['Bluetooth','蓝牙 Console','没有草稿',btn('新建')]
      ]),notice('切换后回到该协议的首个字段。关闭窗口将清除草稿和临时口令。','blue')))),
    bottom:action('保存 SSH 资料','Save','放弃修改')
  })

  const miniature = () => line(
    wrap(stack(row(icon('Terminal',16),strong('web-01')),color('ops@web-01:~$','green'),dim('终端 · 左侧 60%')),'display:flex;align-items:center;') +
    line(wrap(stack(row(icon('Terminal',16),strong('api-01')),color('ops@api-01:~$','green'))) +
      wrap(stack(row(icon('Folder',16),strong('SFTP')),mono('/srv/app'))),'display:grid;gap:8px'),
    'display:grid;grid-template-columns:3fr 2fr;gap:8px;font-size:' + (mobile ? '11' : '13') + 'px')
  add('A15','保存混合工作区','R02 R41','后续','业务平台 · 当前布局',{
    body:stack(target(),
      cols(card('布局预览',stack(miniature(),between(dim('2 个终端 · 1 个文件面板'),tag('自定义','gray')))),
        card('保存选项',stack(field('工作区名称','生产巡检'),select('归属分组','业务平台 / 生产环境'),
          pair(select('左右分栏','60% / 40%'),select('右侧上下分栏','50% / 50%')),
          check('记住标签顺序和远端目录',true),check('记住当前焦点面板',true)))),
      notice('只保存布局和会话引用。密码、终端内容和正在运行的进程不会写入工作区。','blue')
    ),bottom:action('保存工作区','Save')
  })

  add('A16','恢复工作区','R02 R41','后续','业务平台 / 生产环境 · 生产巡检',{
    body:stack(
      steps(['选择工作区','核对会话','重新认证','恢复布局'],1),
      cols(card('已保存的布局',stack(miniature(),dim('2026-12-19 14:32 保存'))),
        card('检查结果',list([
          ['Terminal','web-01 · 终端','ops@192.0.2.76',tag('待认证','amber')],
          ['Terminal','api-01 · 终端','ops@192.0.2.84',tag('待认证','amber')],
          ['Folder','web-01 · SFTP','/srv/app',tag('随会话恢复','blue')]
        ]),prod())),
      notice(mobile ? '手机将各面板恢复为独立标签，保留桌面分屏布局。' : '请重新认证两台主机。无法恢复的面板将标明原因，其余面板仍可使用。','blue'),
      check('只恢复面板，不重放命令',true)
    ),bottom:action('开始认证','KeyRound')
  })

  const importTabs = '文件导入|XTerminal|批量导出'
  const importTable = rows => mobile ? card('',list(rows.map(([name,host,protocol,status,choice]) =>
    ['',row(name,status),line(host)+line(protocol),choice])))
    : table(['名称','目标','协议','检查结果','处理方式'],rows)
  add('A17','批量导入会话','R40','后续','本机文件 · sessions.json',{
    nav:'tools',tabs:importTabs,actions:btn('更换文件','FolderOpen'),
    body:stack(
      steps(['选择文件','预览并去重','导入本机'],1),
      importTable([
        [check('web-01',false),mono('ops@192.0.2.76:22'),'SSH',tag('重复记录','gray'),'跳过'],
        [check('api-01',true),mono('ops@192.0.2.84:22'),'SSH',tag('标签冲突','amber'),btn('合并标签','ChevronDown')],
        [check('test-01',true),mono('192.0.2.73:23'),'Telnet',tag('可导入','green'),'新增'],
        [check('dev-01',false),mono('192.0.2.185'),'SSH',tag('缺少用户名','red'),btn('补充字段','Pencil')]
      ]),
      between(row(icon('ListFilter',16),dim('按协议、地址、端口和用户名去重')),btn('仅看冲突','Filter')),
      notice('已忽略密码、私钥和历史记录。导入后不会自动建立连接。','blue')
    ),bottom:between(dim('选中 2 / 4 条'),action('确认导入','Import'))
  })

  add('A18','从 XTerminal 导入','R30 R40','预研','剪贴板 · 仅在本机解析',{
    nav:'tools',tabs:importTabs,active:1,actions:btn('粘贴文本','ClipboardPaste'),
    body:stack(
      cols(card('剪贴板内容',stack(row(icon('Clipboard',16),strong('XTerminal'),dim('1 条会话')),
        code('name     test-01\nhost     192.0.2.73\nport     22\nuser     ops\nprotocol SSH\ncolor    Cyan','脱敏预览'),row(btn('清空文本','X')))),
        card('字段映射',stack(pair(field('名称','test-01'),select('协议','SSH')),pair(field('用户名','ops'),field('端口',mono('22'))),select('目标分组','业务平台 / 测试环境'),dim('导入时为目标会话保留独立的凭据设置。')))),
      notice('未识别字段 color 已忽略。请确认映射后再导入，导入不会触发连接。','amber')
    ),bottom:action('导入 1 条','Import')
  })

  add('A19','导出会话资料','R40','后续','业务平台 · 仅导出已选主机',{
    nav:'tools',tabs:importTabs,active:2,
    body:stack(
      cols(card('选择会话',stack(between(check('仅生产环境',true),dim('已选 2 / 4')),
        ...sessions.map(([name,address,group],i) => between(check(name,i < 2),mono(address),dim(group))))),
        card('导出设置', stack(field('文件名','业务平台-生产环境.json'),select('格式','WYL Ops · JSON'),check('包含分组与标签',true),check('包含登录用户名',true),check('包含会话备注',false)))),
      notice('导出不含密码、私钥和命令历史。文件中包含内网地址，请妥善保管。','amber')
    ),bottom:action('导出 2 条','Download')
  })

  // Local sheet, remote browser and file operations.
  const local = mobile ? '下载 / 发布' : ui.os === 'Windows' ? 'D:\\发布' : '~/Downloads/发布'
  const remote = '/srv/app'
  const localItems = [
    ['备份','','14:22'],['配置','','14:15'],['platform.jar','48 MiB','14:12'],['app.yml','1.8 KiB','14:07'],
    ['交接清单.pdf','256 KiB','13:57'],['checksums.txt','192 B','13:52']
  ]
  const serverItems = [
    ['backup','','14:20'],['config','','14:06'],['logs','','13:58'],['platform.jar','46 MiB','13:44'],
    ['app.yml','1.7 KiB','13:38'],['release.txt','386 B','13:35']
  ]
  const pane = (title,dir,entries,selection,compact = false) => {
    const fileLine = ([name,size,time]) => {
      const styled = name === selection ? 'background:color-mix(in srgb,var(--green) 9%,transparent);color:var(--green);' : ''
      const meta = compact || mobile ? '' : small(time)
      const glyph = !size ? 'Folder' : name.endsWith('.jar') ? 'FileArchive' : 'FileText'
      return line(row(color(icon(glyph,16), size ? 'gray' : 'blue'), name) + small(size || '目录') + meta,
        'display:grid;align-items:center;gap:8px;padding:0 10px;grid-template-columns:1fr auto ' + (meta ? '70px' : '') + ';min-height:' + (compact ? 32 : 43) + 'px;border-top:1px solid var(--line);' + styled)
    }
    return wrap(
      line(between(row(icon(dir.startsWith('/') ? 'Server' : 'Monitor',16),strong(title)),row(icon('ChevronUp',15),icon('RefreshCw',15))), 'padding:12px') +
      line(row(icon('FolderOpen',15),mono(dir)), 'padding:7px 12px;color:var(--muted);font-size:13px;background:var(--panel)') +
      entries.map(fileLine).join(''), 'padding:0;overflow:hidden')
  }
  const localPane = () => pane('本地',local,localItems,'platform.jar')
  const serverPane = () => pane('远端 · web-01',remote,serverItems,'app.yml')
  const remoteFile = (name) => mono(remote + '/' + name)
  const commandStrip = () => row(btn('新建目录','FolderPlus'),btn('重命名','Pencil'),btn('删除','Trash2'))

  add('D01','SFTP 文件管理','F02 R08','首版',web,{
    actions:row(btn('下载','Download'),primary('上传','Upload')),
    body:stack(
      between(row(prod(),online(),dim('SFTP')),commandStrip()),
      mobile ? serverPane() : cols(localPane(),serverPane()),
      between(row(dim('已选 1 项'),mono('app.yml'),dim('0640 · 1.7 KiB')),btn('刷新','RefreshCw')),
      mobile ? notice('上传和下载时通过系统文件选择器授权本地文件或目录。','blue') : dim('双击进入目录，选中远端文件后可下载至左侧目录。')
    )
  })

  for (const upload of [true,false]) {
    const file = upload ? 'platform.jar' : 'release.txt'
    add(upload ? 'D02' : 'D03', upload ? '上传文件' : '下载文件', 'F02', '首版', web, {
      body:stack(
        between(target(),tag('SFTP','green')),
        steps(['选择文件','确认路径','传输文件'],1),
        cols(card(upload ? '本地来源' : '远端来源',stack(
          row(icon(upload ? 'Monitor' : 'Server',16),mono(upload ? local : remote)),
          list([['File',file,upload ? '48 MiB · 14:12' : '386 B · 13:35',tag('已选','green')]]),
          btn(mobile && upload ? '打开系统文件选择器' : '重新选择','FolderOpen')
        )),card(upload ? '远端目标' : '本地目标', stack(
          field('保存目录',between(mono(upload ? '/srv/app/backup' : local),icon('FolderSearch',16))),
          field('保存为',mono(file)),dim(mobile && !upload ? '下一步通过系统文件选择器确认本地路径。' : '遇到同名文件时暂停并提示。')
        ))),
        notice(upload ? '上传到 web-01 的备份目录，不会启动部署。' : '文件保存到本机后，服务器上的原件仍会保留。','blue')
      ),bottom:action(upload ? '开始上传' : '选择位置并下载', upload ? 'Upload' : 'Download')
    })
  }

  add('D04','新建远端目录','F02','首版',web,{
    body:stack(target(),cols(serverPane(),card('在当前目录新建',stack(
      field('目录名称','reports'),
      pairs([['所属主机','web-01'],['当前目录',mono('/srv/app')],['完整路径',mono('/srv/app/reports')]]),
      notice('名称中不能包含路径分隔符。目录已存在时将保留原目录。','blue')
    )))),bottom:action('创建目录','FolderPlus')
  })

  add('D05','重命名文件','F02','首版',web,{
    body:stack(target(),cols(serverPane(),card('修改文件名',stack(
      pairs([['原文件',remoteFile('app.yml')],['文件大小','1.7 KiB'],['权限',mono('0640')]]),
      field('新名称','app-backup.yml'),
      field('完整路径',remoteFile('app-backup.yml')),
      notice('该操作会改变原文件路径，请确认服务是否引用此配置。','amber')
    )))),bottom:action('确认重命名','Pencil')
  })

  add('D06','确认删除远端文件','F02','首版',web,{
    body:stack(target(),notice('删除后无法从本地回收站恢复。请先核对主机、路径和备份。','red'),
      cols(card('即将删除',stack(row(icon('FileText',20),strong('release.txt')),
        pairs([['完整路径',remoteFile('release.txt')],['文件大小','386 B'],['修改时间','2026-12-19 13:35'],['权限',mono('0640')]]))),
        card('操作范围',stack(pairs([['会话用户','ops'],['所在主机',mono('192.0.2.76')],['选中对象','1 个普通文件']]),
          dim('不会删除本地副本或同目录中的其他文件。'),check('已核对生产主机和文件路径',true))))),
    bottom:row(btn('取消'),btn('永久删除','Trash2',2))
  })

  add('D07','文件访问受限','F02','首版',web,{
    actions:btn('刷新','RefreshCw'),
    body:stack(target(),notice('无法打开 /srv/app/backup/private，SSH 连接仍然有效。','amber'),
      cols(card('目录访问失败',stack(
        pairs([['协议','SFTP'],['操作','列出目录内容'],['远端账号',mono('ops')]]),
        code('SSH_FX_PERMISSION_DENIED\nPermission denied','14:35:08 · SFTP')
      )),card('可用路径',list([
        ['FolderUp','返回上级','/srv/app/backup',btn('返回')],
        ['Home','打开用户目录','/home/ops',btn('打开')],
        ['Clipboard','复制受限路径','请向管理员核实目录权限。',btn('复制')]
      ])))),bottom:action('重新尝试','RotateCw','关闭')
  })

  add('D08','多面板工作区','R08 R09','后续',mobile ? '4 个面板 · 按顺序浏览' : '2 × 2 布局 · 本机与生产环境',{
    actions:row(btn('双栏','Columns2'),primary('四面板','LayoutGrid')),
    body:stack(
      between(row(prod(),btn('SFTP','ChevronDown'),btn('SCP','ArrowLeftRight')),btn('传输队列','ListChecks')),
      cols(pane('本地 · 发布',local,localItems.slice(0,4),'platform.jar',true),
        pane('远端 · web-01','/srv/app',serverItems.slice(0,4),'',true)),
      cols(pane('本地 · 归档',local + (ui.os === 'Windows' ? '\\备份' : '/备份'),[['2026-12-19','',''],['archive.zip','18 MiB',''],['release.txt','386 B',''],['app.yml','1.7 KiB','']],'',true),
        pane('远端 · api-01','/srv/app/backup',serverItems.slice(2),'',true)),
      dim(mobile ? '选中文件后选择目标面板。' : '将文件拖到另一面板以复制，按 Esc 取消。')
    )
  })

  const transferPath = (label,dir,file) => {
    const isLocal = label.startsWith('本地')
    const sep = isLocal && ui.os === 'Windows' ? '\\' : '/'
    return stack(row(icon(isLocal ? 'Monitor' : 'Server',16),strong(label)),line(mono(dir + sep + file)))
  }
  add('D09','跨面板复制','R09','后续','web-01 → api-01 · 生产环境',{
    actions:tag('SFTP 中转','blue'),
    body:stack(
      between(prod(),dim(mobile ? '目标面板已选定' : '拖拽完成 · 等待确认')),
      cols(wrap(stack(dim('来源'),transferPath('web-01','/srv/app','platform.jar'),dim('46 MiB · 原件保留'))),
        wrap(stack(color('放入目标目录','green'),transferPath('api-01','/srv/app/backup','platform.jar'),dim('可用空间 64 GiB')),
          'border:1px dashed var(--green)')),
      notice('数据会经过本机，预计接收和发送各 46 MiB。请保持两条会话在线。','amber'),
      card('最近的复制路径',list([
        ['Upload','本地 → web-01','发布 / 配置 → /srv/app/config',tag('上传','blue')],
        ['Download','api-01 → 本地','/srv/app/logs → 下载',tag('下载','green')],
        ['Copy','本地 → 本地','发布 → 备份',tag('本地复制','gray')]
      ]))
    ),bottom:action('加入队列','ListPlus')
  })

  const percent = (v,c='green') => line(row(line(progress(v,c),'flex:1;min-width:72px'),mono(v+'%')),'min-width:128px')
  const queue = rows => mobile
    ? stack(...rows.map(([file,protocol,size,progressCell,speed,remaining,buttons]) => card('',line(
      between(file,dim(protocol)) + between(dim(size),progressCell) +
      between(dim([speed, remaining==='—' ? '' : remaining==='完成' ? remaining : '剩余 '+remaining].filter(x=>x && x!=='—').join(' · ')),buttons),
      'display:grid;gap:10px'))))
    : table(['文件 / 方向','协议','已传 / 总量','进度','速率','剩余时间','操作'],rows)
  add('D10','传输队列','R10 R11 R38','后续','2 项传输中 · 1 项已暂停 · 1 项等待',{
    actions:row(btn('全部暂停','Pause'),btn('并发上限 2','SlidersHorizontal')),
    tabs:'全部 5|进行中 2|已暂停 1|等待中 1|完成 1',
    body:stack(
      queue([
        [head('assets.zip','本地 → web-01'),'SFTP','192 / 320 MiB',percent(60),'4 MiB/s','32 秒',row(btn('暂停','Pause'),btn('取消','X'))],
        [head('logs.tar','api-01 → 本地'),'SCP','64 / 256 MiB',percent(25,'blue'),'3 MiB/s','64 秒',row(btn('暂停','Pause'),btn('取消','X'))],
        [head('platform.jar','本地 → web-01'),'SFTP','24 / 48 MiB',percent(50,'amber'),'已暂停','—',row(btn('恢复','Play'),btn('取消','X'))],
        [head('config.zip','web-01 → api-01'),'SFTP','0 / 10 MiB',tag('等待中','gray'),'—','—',btn('取消','X')],
        [head('release.txt','本地 → 本地'),'复制','386 / 386 B',tag('已校验','green'),'—','完成',btn('详情','Info')]
      ]),
      between(row(dot('green'),strong('合计 7 MiB/s'),dim('仅计入本轮实际传输的字节和用时。')),btn('清除完成项','ListX')),
      notice('网络异常时最多自动重试 3 次。认证、权限和内容校验失败时会停止传输。','blue')
    )
  })

  add('D11','恢复中断传输','R10 R11 R37 R38','后续','platform.jar · 本地 → web-01',{
    actions:tag('等待恢复','amber'),
    body:stack(
      steps(['定位断点','比对已传内容','续传剩余部分','完整校验'],2),
      card('已传 24 MiB / 48 MiB',stack(progress(50,'amber'),between(dim('上次传输 · SCP'),dim('剩余 24 MiB'))),mono('50%')),
      cols(card('断点信息',pairs([['目标目录',mono('/srv/app/backup')],['更新时间','14:33:30'],['源文件',tag('未变更','green')],['已传部分',tag('校验一致','green')],['断点记录','已原子写入']])),
        card('恢复方式',stack(select('继续使用','SFTP · 从 24 MiB 处继续'),dim('SCP 传输已中断。已确认目标支持 SFTP 续传。'),
          toggle('暂时断网时自动重试',true),dim('已重试 1 / 3 次，暂停期间不计入速率。')))),
      notice('若断点记录写入失败，将回到上次有效断点并重新核验文件。','blue')
    ),bottom:action('继续传输','Play','保留断点')
  })

  add('D12','同名文件冲突','F02 R12','首版','web-01 · /srv/app/platform.jar',{
    actions:prod(),
    body:stack(
      notice('目标位置已有同名文件，当前上传已暂停，原文件未修改。','amber'),
      cols(card('上传文件',stack(transferPath('本地',local,'platform.jar'),pairs([['大小','48 MiB'],['修改时间','2026-12-19 14:12']]))),
        card('现有文件',stack(transferPath('web-01','/srv/app','platform.jar'),pairs([['大小','46 MiB'],['修改时间','2026-12-19 13:44']])))),
      field('改用其他名称','platform-20261219.jar'),
      dim('新文件将保存在 /srv/app，现有 platform.jar 保持原样。')
    ),bottom:action('使用新名称上传','Upload','取消上传')
  })

  add('D13','处理批量冲突','R12 R39','后续','web-01 · /srv/app · 3 项重名',{
    actions:prod(),
    body:stack(
      table(['文件','上传文件','目标文件','处理方式','保存名称'],[
        [mono('platform.jar'),'48 MiB','46 MiB',btn('保留两者','ChevronDown'),mono('platform (1).jar')],
        [mono('app.yml'),'1.8 KiB','1.7 KiB',btn('跳过','ChevronDown'),dim('保持原文件')],
        [mono('release.txt'),'412 B','386 B',btn('替换','ChevronDown'),mono('release.txt')]
      ]),
      card('将替换 1 个文件',stack(transferPath('web-01','/srv/app','release.txt'),
        notice('先写入临时文件并核对完整性，再确认原文件未被其他人修改。任一条件不满足时停止替换。','amber'),
        check('已核对生产环境和目标路径',true))),
      between(dim('保留两者 1 项 · 跳过 1 项 · 替换 1 项'),btn('全部跳过','SkipForward'))
    ),bottom:action('应用处理方式','Check')
  })

  const checksum = 'f5863f1e9c6b9ba1111d9d0128f355784b8bf4515b187803d6ca5daf653b7f44'
  const mismatched = '4c2b870b48fa0db53180d53f1c3072d8d0da6a9b4e2f8bf200bcd26c3681a14b'
  add('D14','完整性校验失败','R11 R39','后续','web-01 · /srv/app/release.txt',{
    actions:tag('替换已阻止','red'),
    body:stack(
      notice('临时文件与本地文件摘要不一致。已终止替换，原文件保留。','red'),
      cols(card('本地文件',stack(dim('SHA-256 · 412 B'),hash(checksum))),
        card('远端临时文件',stack(dim('SHA-256 · 412 B'),hash(mismatched)))),
      card('处理记录',list([
        ['FileCheck2','临时写入完成','14:34:18 · 412 B',tag('已写入','green')],
        ['ShieldAlert','读取并比对临时文件','14:34:19 · 摘要不一致',tag('失败','red')],
        ['LockKeyhole','替换原文件','/srv/app/release.txt · 386 B',tag('未执行','gray')]
      ])),
      dim('已停用本次自动重试。请先检查本地文件和远端存储。')
    ),bottom:action('检查源文件','FileSearch','返回队列')
  })

  const yaml = (port,timeout) => {
    const rows = [
      dim('# 业务平台 · 网关'),
      color('server:','blue'),
      '  ' + color('port:','blue') + '  ' + color(port,'amber'),
      '  ' + color('timeout:','blue') + '  ' + color(timeout,'green'),
      '',
      color('logging:','blue'),
      '  ' + color('level:','blue') + '  ' + color('info','green'),
      '  ' + color('format:','blue') + '  ' + color('json','green'),
      '',
      color('health:','blue'),
      '  ' + color('enabled:','blue') + '  ' + color('true','purple'),
      '  ' + color('path:','blue') + '  ' + color('/health','green')
    ]
    return line(rows.map((text,i) => line('<span style="display:inline-block;width:35px;color:var(--muted)">' + (i+1) + '</span>' + text,
      'padding:1px 12px;white-space:pre-wrap;' + (i===3 ? 'background:var(--hover)' : ''))).join(''),
      'font:13px/1.65 var(--mono);background:var(--input);padding:14px 0;border-radius:8px;border:1px solid var(--line)')
  }
  add('D15','远程文件编辑器','R13','后续','web-01 · /srv/app/app.yml',{
    actions:row(tag('未保存','amber'),primary('保存','Save')),
    body:stack(
      between(target(),row(btn('YAML','CodeXml'),btn('UTF-8','ChevronDown'),btn('LF','ChevronDown'))),
      cols(yaml('8080','30s'),stack(
        card('查找与替换',stack(
          field('查找',between('30s',dim('1 / 1'))),field('替换为','45s'),
          check('区分大小写',false),row(btn('替换'),btn('全部替换')))),
        card('编码',stack(select('文件编码','UTF-8'),dim('可切换 GB18030、UTF-16 或 Big5。')))),'1.65fr 1fr'),
      between(dim('第 4 行 · 第 14 列 · 空格 2'),dim('保存前检查远端版本与编码兼容性。'))
    )
  })

  add('D16','保存时发生冲突','R13 R39','后续','web-01 · /srv/app/app.yml',{
    actions:tag('保存已停止','red'),
    body:stack(
      notice('文件打开后，服务器上的内容有变化。两份内容均已保留。','amber'),
      cols(stack(between(strong('编辑中的副本'),tag('超时 45s','blue')),yaml('8080','45s')),
        stack(between(strong('远端 · 14:36:22'),tag('超时 60s','amber')),yaml('8080','60s'))),
      field('另存为',remoteFile('app-local.yml'))
    ),bottom:action('另存副本','Save','返回编辑')
  })

  const previewTabs = '图片|视频|音频|PDF|十六进制'
  const playback = (pos,current,end) => stack(progress(pos,'green'),
    between(row(icon('SkipBack',16),icon('Play',19),icon('SkipForward',16),mono(current + ' / ' + end)),row(icon('Volume2',16),dim('1.0×'),icon('Maximize',16))))
  const topology = () => {
    const node = (title,ip) => line(stack(line(icon('Server',23),'color:var(--green)'),strong(title),mono(ip)),
      'padding:17px 8px;border-radius:10px;background:var(--panel);border:1px solid var(--line);text-align:center;flex:1')
    return line(stack(
      between(strong('业务平台 · 请求路径'),dim('2026-12-19')),
      line(node('web-01','192.0.2.76') + line(stack(dim('HTTP'),icon('ArrowRight',20)),'text-align:center;font-size:11px') + node('api-01','192.0.2.84'),
        'display:flex;align-items:center;gap:10px;margin:28px 0;'),
      between(dim('入口网关'),dim('业务服务'))
    ),'max-width:560px;margin:0 auto;padding:18px 0;')
  }
  const wave = () => line(Array.from({length:mobile?44:100},(_,i) => '<i style="width:4px;flex:1;max-width:5px;border-radius:4px;background:var(--' +
    (i < (mobile?16:36) ? 'green' : 'muted') + ');height:' + (8 + Math.round(Math.abs(72 * Math.sin(i * .237) * Math.cos(i * 4.1)) + Math.abs(34 * Math.cos(i * .5)))) + 'px"></i>').join(''),
    'display:flex;gap:3px;align-items:center;justify-content:center;height:148px;')
  const pdf = () => line(stack(
    line('值班交接清单','font-size:19px;font-weight:700;border-bottom:2px solid #274c49;padding-bottom:12px'),
    '业务平台　　2026-12-19',
    '01　核对网关与接口服务状态','02　确认主机负载与磁盘余量','03　归档发布日志和校验记录','04　核实待跟进事项',
    line('WYL OPS　/　01','font:11px var(--mono);color:#45616b;border-top:1px solid #c6ced3;padding-top:14px;margin-top:22px')
  ),'max-width:315px;padding:28px 22px;margin:auto;background:#eef3f6;color:#1b2b36;border-radius:3px;font-size:13px')
  const previews = [
    ['请求路径.png','PNG · 126 KiB','1440 × 900',topology()],
    ['巡检录像.mp4','MP4 · 12 MiB','1920 × 1080',stack(code('ops@web-01:~$ hostname\nweb-01\n\nops@web-01:~$ uptime\n 14:32:06 up 32 days, 3:18\n\nops@web-01:~$ ▋','巡检录像 · 画面已暂停'),playback(25,'00:18','01:12'))],
    ['交班录音.mp3','MP3 · 2.1 MiB','双声道',stack(wave(),playback(36,'00:45','02:05'))],
    ['交接清单.pdf','PDF · 256 KiB','第 1 / 3 页',pdf()],
    ['release.bin','二进制 · 2 MiB','前 4 KiB',code('00000000  57 59 4C 20 4F 50 53 00\n00000008  01 00 00 00 04 00 00 00\n00000010  77 65 62 2D 30 31 00 00\n00000018  61 70 69 2D 30 31 00 00\n00000020  74 65 73 74 2D 30 31 00\n00000028  64 65 76 2D 30 31 00 00\n00000030  02 08 03 00 00 00 00 00\n00000038  00 00 00 00 00 00 00 00','偏移量 · 8 字节 / 行')]
  ]
  previews.forEach(([name,type,meta,content],i) => {
    const controls = i === 3 ? row(btn('上一页','ChevronLeft'),dim('1 / 3'),btn('下一页','ChevronRight')) :
      i === 0 ? row(icon('ZoomOut',18),mono('100%'),icon('ZoomIn',18)) :
      i === 4 ? btn('跳转偏移量','MoveRight') : dim('已暂停')
    add('D' + (17+i), previewTabs.split('|')[i] + '快速预览','R14','后续','web-01 · /srv/app/reports/' + name,{
      tabs:previewTabs, active:i, actions:row(btn('下载','Download'),btn('关闭','X')),
      body:stack(between(row(prod(),dim(type),mono(meta)),controls),
        wrap(content,'background:var(--surface);'),
        between(dim('隔离预览 · 只读'),dim(mobile ? '返回文件列表' : '← → 切换文件　空格关闭预览')))
    })
  })
  return pages
}
