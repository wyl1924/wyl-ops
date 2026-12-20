// Standalone design states, with no network access or live execution.
module.exports = ui => {
  const {
    page, btn, tag, color, mono, dim, strong, row, between, stack, cols,
    grid, card, stats, pairs, field, select, check, notice, table,
    list, steps, progress, code
  } = ui
  const pages = []
  const tabs = '项目概览|软件包|环境配置|部署升级|发布记录'
  const project = (id, title, ref, active, hint, body, actions, bottom) => pages.push(
    page('C' + String(id).padStart(2, '0'), '项目部署', title, ref, '首版',
      { nav: 'project', tabs, active, hint, body, actions, bottom }))
  const offline = (id, title, hint, body, actions, bottom) => pages.push(
    page('H0' + id, '离线安装', title, 'F06', '首版',
      { nav: 'tools', hint, body, actions, bottom }))

  const prod = tag('生产环境', 'amber')
  const test = tag('测试环境', 'blue')
  const dev = tag('开发环境', 'purple')
  const ok = (text = '通过') => tag(text, 'green')
  const bad = (text = '失败') => tag(text, 'red')
  const web = '192.0.2.76'
  const api = '192.0.2.84'
  const stage = '192.0.2.73'
  const lab = '192.0.2.185'
  const primary = (text, icon = '') => btn(text, icon, 1)
  const risk = (text, icon = '') => btn(text, icon, 2)
  const goBack = btn('返回', 'ArrowLeft')
  const cancel = btn('取消')
  const controls = (text, icon = 'Check') => row(cancel, primary(text, icon))
  const blocked = text => '<span aria-disabled="true" style="display:inline-flex;align-items:center;justify-content:center;min-height:34px;padding:0 14px;border-radius:7px;border:1px solid var(--line);background:var(--panel);color:var(--muted);opacity:.72;font-size:13px">' + text + '</span>'
  const service = 'platform-api'
  const jar = 'platform-api-2.8.4.jar'
  const current = mono('v2.8.3')
  const target = mono('v2.8.4')
  const upgrade = row(current, dim('→'), color('v2.8.4', 'green'))
  const restore = row(target, dim('→'), color('v2.8.3', 'green'))
  const base = '/srv/platform-api'
  const backup = 'platform-api-2.8.3.jar'
  const dir = (name = base) => mono(name)
  const digest = '6cb1873af67de33aa0c197f6f06e0bdcaf1e97de5166c819657a21f700b47b52'
  const fingerprint = hash => '<span style="font-family:var(--mono);overflow-wrap:anywhere;word-break:break-all;letter-spacing:.25px">' + hash + '</span>'
  const shortHash = mono('6cb1873a…00b47b52')
  const host = (name, addr) => row(strong(name), mono(addr))
  const rollout = step => steps(['部署配置', '逐台预检', '生产确认', '滚动升级', '结果核对'], step)
  const offlineFlow = step => steps(['目标主机', '选择文件', '离线预检', '确认变更', '安装验证'], step)
  const projectHint = '业务平台 · 生产环境 · 2 台主机'
  const taskLinks = row(btn('查看脱敏日志', 'FileText'), btn('发布记录', 'History'))
  const productionHosts = (a, b) => ui.mobile ? card('生产主机 · 2 台', stack(
    between(host('web-01', web), a), between(dim('麒麟 V10'), upgrade),
    between(host('api-01', api), b), between(dim('系统未知'), upgrade)
  )) : table(['主机', 'IP 地址', '系统', '发布前', '目标版本', '状态'], [
    ['web-01', mono(web), '麒麟 V10', current, target, a],
    ['api-01', mono(api), dim('未知'), current, target, b]
  ])

  project(1, '业务平台', 'F12 F13 F14 F15', 0, '项目概览 · 生产环境 · 2 台目标主机',
    stack(
      stats([['环境', '3 个', 'Layers', 'purple'], ['关联主机', '4 台', 'Server', 'blue'], ['生产版本', 'v2.8.3', 'Box', 'amber'], ['最新软件包', 'v2.8.4', 'Package', 'green']]),
      between(strong('环境与版本'), row(btn('环境配置', 'SlidersHorizontal'), btn('查看软件包', 'Package'))),
      table(['环境', '主机', '当前版本', '最近发布', '服务状态'], [
        [prod, '2 台', current, '2026-12-19 08:30', ok('运行中')],
        [test, '1 台', target, '2026-12-19 09:26', tag('未检测', 'gray')],
        [dev, '1 台', target, '2026-12-19 09:19', tag('未检测', 'gray')]
      ]),
      cols(card('本次升级', stack(row(prod, upgrade), dim(jar + ' · 86.4 MB'), row(ok('测试环境已发布'), dim('09:26')))),
        card('最近活动', list([['CircleCheck', '测试环境发布成功', 'test-01 · v2.8.4', dim('09:26')], ['Package', '导入新版本', jar, dim('09:12')]])))
    ), row(btn('编辑项目', 'Pencil'), primary('部署升级', 'Rocket')))

  project(2, '新建项目', 'F12', 0, '项目管理 · 先保存基本资料，再关联主机',
    stack(
      steps(['项目资料', '配置环境', '关联主机'], 0),
      cols(card('项目资料', stack(field('项目名称', '业务平台'), field('项目标识', mono('platform')), field('说明', '管理业务接口服务的版本与部署'))),
        card('初始环境', stack(
          list([['Code', '开发环境', '开发自测与联调', check('创建', true)], ['FlaskConical', '测试环境', '版本验证与回归', check('创建', true)], ['ShieldCheck', '生产环境', '发布需要再次确认', check('创建', true)]]),
          btn('添加自定义环境', 'Plus')
        ))),
      notice('新建项目不会连接服务器。保存后可从已有会话选择主机。', 'blue')
    ), '', controls('保存并配置环境', 'ArrowRight'))

  project(3, '编辑项目', 'F12', 0, '业务平台 · 项目资料与成员环境',
    stack(
      cols(card('基本信息', stack(
        field('项目名称', '业务平台'), field('项目标识', mono('platform')),
        field('项目说明', '业务接口服务 · 开发、测试与生产发布')
      )), card('环境与主机', stack(list([
        ['Shield', '生产环境', 'web-01、api-01', prod],
        ['FlaskConical', '测试环境', 'test-01', test],
        ['Code', '开发环境', 'dev-01', dev]
      ]), btn('管理关联主机', 'Server')))),
      card('项目检索', stack(field('搜索项目', '业务'), between(row(strong('业务平台'), dim('platform')), dim('3 个环境 · 4 台主机'))))
    ), '', controls('保存项目', 'Save'))

  project(4, '环境管理', 'F12', 2, '业务平台 · 3 个环境 · 4 台主机',
    stack(
      table(['环境名称', '关联主机', '服务名', '部署目录', '操作'], [
        [prod, 'web-01、api-01', mono(service), dir(), btn('编辑', 'Pencil')],
        [test, 'test-01', mono(service), dir(), btn('编辑', 'Pencil')],
        [dev, 'dev-01', mono(service), dir('/opt/platform-api'), btn('编辑', 'Pencil')]
      ]),
      cols(card('生产环境配置', pairs([
        ['版本目录', dir(base + '/releases')], ['服务名', mono(service)],
        ['健康检查', mono('GET /health')], ['启动等待', '30 秒']
      ]), prod),
      card('生产主机', stack(list([
        ['Server', 'web-01', web + ' · 麒麟 V10', ok('已连接')],
        ['Server', 'api-01', api + ' · 系统未知', ok('已连接')]
      ]), btn('调整关联主机', 'Link')))),
      notice('各环境单独保存发布参数。更换环境会清空已选目标和已有预检结果。', 'blue')
    ), primary('新建环境', 'Plus'))

  project(5, '编辑环境', 'F12', 2, projectHint,
    stack(
      cols(card('环境设置', stack(
        field('环境名称', '生产环境'), select('环境类型', '生产'), field('部署目录', dir()), field('服务名', mono(service))
      )), card('健康检查', stack(
        select('检查方式', 'HTTP GET'), field('检查地址', mono('http://127.0.0.1:8080/health')),
        grid([field('超时', '30 秒'), field('重试次数', '3 次')], 2), field('预期结果', mono('HTTP 200 · status = UP'))
      ))),
      between(row(prod, dim('关联主机'), mono('web-01 · api-01')), btn('选择主机', 'Server')),
      notice('保存后需要重新预检。已在执行的任务仍按原配置运行。', 'amber')
    ), '', controls('保存环境', 'Save'))

  project(6, '关联主机', 'F12 F01', 2, '业务平台 · 生产环境 · 复用已有连接',
    stack(
      ui.mobile ? stack(field('搜索连接', dim('主机名或 IP 地址')), row(btn('SSH', 'ChevronDown'), btn('全部分组', 'ChevronDown')))
        : grid([field('搜索连接', dim('主机名或 IP 地址')), select('协议', 'SSH'), select('所属分组', '全部分组')], 3),
      ui.mobile ? card('现有连接', list([
        [check('', true), 'web-01', web + ' · 麒麟 V10', prod],
        [check('', true), 'api-01', api + ' · 系统未知', prod],
        [check(''), 'test-01', stage + ' · 系统未知', test],
        [check(''), 'dev-01', lab + ' · 系统未知', dev]
      ])) : table(['选择', '主机', 'IP 地址', '系统', '所属分组'], [
        [check('已选', true), 'web-01', mono(web), '麒麟 V10', prod],
        [check('已选', true), 'api-01', mono(api), dim('未知'), prod],
        [check('选择', false), 'test-01', mono(stage), dim('未知'), test],
        [check('选择', false), 'dev-01', mono(lab), dim('未知'), dev]
      ]),
      card('生产环境 · 已选 2 台', between(row(host('web-01', web), host('api-01', api)), btn('清空选择', 'X'))),
      notice('仅保存连接引用。移除关联不会删除会话，也不会改动服务器上的文件。', 'blue')
    ), btn('新建连接', 'Plus'), controls('保存关联', 'Link'))

  project(7, '软件包版本', 'F13', 1, '业务平台 · 3 个版本 · 应用软件包',
    stack(
      table(['版本', '文件名', '大小', '导入时间', '摘要状态'], [
        [target, mono(jar), '86.4 MB', '2026-12-19 09:12', ok('已核验')],
        [current, mono(backup), '85.9 MB', '2026-12-19 08:05', ok('已核验')],
        [mono('v2.8.2'), mono('platform-api-2.8.2.jar'), '85.1 MB', '2026-12-19 07:44', tag('已计算', 'blue')]
      ]),
      card('v2.8.4 · 软件包详情', stack(
        between(row(strong(jar), dim('86.4 MB')), ok('与发布方摘要一致')),
        dim('SHA-256'), fingerprint(digest), between(dim('已用于开发环境、测试环境'), row(btn('复制摘要', 'Copy'), primary('选择此版本', 'ArrowRight')))
      )),
      dim('已计算表示取得本机文件摘要。已核验表示与提供的可信摘要比对一致。')
    ), primary('导入软件包', 'Upload'))

  project(8, '导入软件包', 'F13', 1, '业务平台 · 从本机选择文件',
    stack(
      card('待导入文件', list([['Package', jar, 'JAR · 86.4 MB', btn('重新选择', 'FolderOpen')]])),
      cols(card('版本信息', stack(select('所属项目', '业务平台'), field('版本号', mono('2.8.4')), field('更新说明', '修复会话超时后重复请求的问题'))),
        card('文件完整性', stack(row(tag('已计算', 'blue'), dim('本机 SHA-256')), fingerprint(digest),
          field('发布方提供的摘要', dim('粘贴可信来源的 SHA-256 值')), row(btn('比对摘要', 'ShieldCheck'), dim('尚未核验来源'))))),
      notice('导入只会保存软件包和版本信息，部署需要单独选择环境与目标。', 'blue')
    ), '', controls('导入版本', 'Upload'))

  project(9, '版本冲突', 'F13', 1, '业务平台 · 导入 v2.8.4',
    stack(
      notice('同一版本已存在，两个文件的 SHA-256 不一致。原有软件包保持不变。', 'red'),
      cols(card('项目中已有的文件', stack(strong(jar), row(dim('86.4 MB'), ok('已核验')), dim('SHA-256'), fingerprint(digest))),
        card('此次选择的文件', stack(strong(jar), row(dim('86.9 MB'), bad('内容不同')), dim('SHA-256'), fingerprint('ea81f9736f64e3656f74af8242dbf5503f70c1c263c939ee9208db92f2b34e71')))),
      card('处理方式', list([
        ['FolderOpen', '重新选择文件', '核对构建产物和版本号后再导入。', btn('选择文件')],
        ['Tags', '更改导入版本号', '确认为新版本时保留原包和历史记录。', btn('修改版本号')]
      ]))
    ), '', row(cancel, blocked('覆盖原版本')))

  project(10, '部署配置', 'F14', 3, projectHint,
    stack(
      rollout(0),
      grid([select('环境', '生产环境'), select('软件包', jar), select('发布方式', '滚动升级 · 每次 1 台')], 3),
      between(row(prod, upgrade), row(dim('86.4 MB'), ok('SHA-256 已核验'))),
      table(['选择', '主机名称', 'IP 地址', '当前版本', '预检状态'], [
        [check('已选', true), 'web-01', mono(web), current, tag('待预检', 'gray')],
        [check('已选', true), 'api-01', mono(api), current, tag('待预检', 'gray')]
      ]),
      card('发布参数', between(row(dim('部署目录'), dir(), dim('服务'), mono(service)), row(dim('健康检查'), mono('GET /health')))),
      dim('已选 2 台。先更新 web-01，健康检查通过后再处理 api-01。')
    ), btn('导入软件包', 'Upload'), row(primary('开始预检', 'ShieldCheck'), blocked('开始部署')))

  project(11, '切换环境', 'F12 F14', 3, '业务平台 · 测试环境 · 已选 0 台',
    stack(
      rollout(0),
      notice('已从生产环境切换到测试环境。原目标和预检结果已清空。', 'blue'),
      grid([select('环境', '测试环境'), select('软件包', jar), select('发布方式', '单机部署')], 3),
      table(['选择', '主机', 'IP 地址', '系统', '当前版本'], [
        [check('选择', false), 'test-01', mono(stage), dim('未知'), dim('待查询')]
      ]),
      card('发布范围', stack(row(test, strong('尚未选择主机')), dim('只显示当前环境关联的主机。选择目标后重新预检。')))
    ), '', row(goBack, blocked('开始预检'), blocked('开始部署')))

  project(12, '预检未通过', 'F14', 3, projectHint,
    stack(
      rollout(1),
      notice('api-01 无法写入版本目录，已阻止部署。两台主机的应用均未变更。', 'red'),
      table(['目标', '目录', '写入权限', '可用空间', '当前版本', '服务'], [
        ['web-01', ok('存在'), ok('可写'), '128 GB', current, ok('运行中')],
        ['api-01', ok('存在'), bad('无权限'), '64 GB', current, ok('运行中')]
      ]),
      card('api-01 · ' + api, stack(
        pairs([['登录用户', mono('ops')], ['目标目录', dir(base + '/releases')], ['错误', color('EACCES · 拒绝写入', 'red')]]),
        dim('检查环境配置中的部署路径与当前用户权限。修正后对全部目标重新预检。')
      ), btn('环境配置', 'Settings'))
    ), '', row(primary('重新预检', 'RefreshCw'), blocked('开始部署')))

  project(13, '预检通过', 'F14', 3, projectHint,
    stack(
      rollout(1), between(row(prod, strong(jar), upgrade), ok('2 / 2 通过')),
      table(['目标', '部署目录', '权限', '可用空间', '服务', '版本'], [
        ['web-01', ok('存在'), ok('可写'), '128 GB', ok('运行中'), current],
        ['api-01', ok('存在'), ok('可写'), '64 GB', ok('运行中'), current]
      ]),
      cols(card('应用软件包', pairs([['大小', '86.4 MB'], ['SHA-256', shortHash], ['发布方摘要', ok('一致')]])),
        card('发布顺序', pairs([['第 1 台', host('web-01', web)], ['第 2 台', host('api-01', api)], ['健康检查', mono('GET /health')]]))),
      dim('预检时间 2026-12-19 10:11。更换软件包、主机或环境配置后需重新预检。')
    ), '', row(btn('修改配置', 'Pencil'), primary('核对发布清单', 'ArrowRight')))

  project(14, '确认生产发布', 'F14', 3, projectHint,
    stack(
      rollout(2),
      notice('即将逐台重启生产服务。请再次核对环境、软件包和两台目标主机。', 'amber'),
      between(row(prod, strong(jar), dim('86.4 MB')), ok('SHA-256 已核验')),
      productionHosts(ok('预检通过'), ok('预检通过')),
      between(row(dim('服务'), mono(service), dim('部署路径'), dir()), dim('每次 1 台 · 失败后停止')),
      check('我已核对业务平台的生产环境及以上 2 台主机，确认安排服务重启。', true)
    ), '', row(goBack, risk('确认发布到生产环境', 'Rocket')))

  project(15, '正在滚动升级', 'F14 F15', 3, '业务平台 · 生产环境 · 发布 #242 · 2 台目标',
    stack(
      rollout(3), between(row(tag('进行中', 'blue'), strong('第 1 台 / 共 2 台')), dim('开始时间 10:12:00')),
      productionHosts(tag('健康检查中', 'blue'), tag('等待首台通过', 'gray')),
      card('web-01 · 发布进度', stack(
        between(row(ok('已切换版本'), target), dim('正在等待服务就绪')),
        progress(83, 'blue'),
        code('10:12:03  SFTP 传输完成 · 86.4 MB\n10:12:05  SHA-256 一致，已备份 v2.8.3\n10:12:08  切换到 v2.8.4 并重启服务\n10:12:12  健康检查 · 第 1 次请求', '任务日志')
      ))
    ), btn('查看日志', 'FileText'), row(dim('本次目标已锁定'), btn('停止后续批次', 'Pause')))

  project(16, '健康检查失败', 'F14 F15', 3, '业务平台 · 生产环境 · 发布 #242 · 已停止',
    stack(
      rollout(4),
      notice('首台主机健康检查未通过，后续批次已停止。api-01 仍为 v2.8.3。', 'red'),
      table(['目标主机', '发布前', '当前版本', '结果', '备份'], [
        [host('web-01', web), current, target, bad('服务异常'), ok('可用')],
        [host('api-01', api), current, current, tag('未执行', 'gray'), dim('无需恢复')]
      ]),
      code('10:12:38  web-01   GET /health   HTTP 503\n10:12:39  已用尽 3 次重试，未取得健康响应\n10:12:39  api-01   已跳过，未传输或重启', '失败详情'),
      dim('仅 web-01 切换了版本。可检查服务日志或核对备份后恢复上版。')
    ), btn('服务排查', 'Stethoscope'), row(btn('查看发布记录'), primary('核对回滚版本', 'Undo2')))

  project(17, '发布连接中断', 'F14 F15', 3, '业务平台 · 生产环境 · 发布 #244 · 2 台目标',
    stack(
      notice('api-01 在版本切换期间断开。远端操作结果未知，已暂停任务，暂不可重复发布。', 'amber'),
      table(['主机', '原版本', '检测版本', '状态', '最后响应'], [
        [host('web-01', web), current, target, ok('健康'), '10:32:16'],
        [host('api-01', api), current, dim('未知'), tag('待核对', 'amber'), '10:34:01']
      ]),
      cols(card('最近一次响应', pairs([['文件校验', ok('一致')], ['备份', ok('已写入')], ['切换版本', tag('未确认', 'amber')]])),
        card('重新连接后核对', list([
          ['Box', '应用版本', '读取实际生效的文件与摘要。'],
          ['Activity', '服务状态', '核对启动结果和健康检查。']
        ]))),
      dim('任务 #244 已保留当前进度。重新核对只读取主机状态，不重新执行部署。')
    ), '', row(blocked('重复发布'), primary('重新连接并核对', 'RefreshCw')))

  project(18, '升级完成', 'F14 F15', 3, '业务平台 · 生产环境 · 发布 #245 · 1 台目标',
    stack(
      rollout(4), notice('api-01 已升级并通过健康检查。当前生产环境两台主机均为 v2.8.4。', 'green'),
      table(['本次目标', '版本变化', '健康检查', '发布结果'], [
        [host('api-01', api), upgrade, mono('HTTP 200 · UP'), ok('已完成')]
      ]),
      cols(card('任务摘要', pairs([['开始时间', '2026-12-19 10:40:00'], ['结束时间', '2026-12-19 10:41:18'], ['总耗时', '1 分 18 秒'], ['备份版本', current]])),
        card('生产版本分布', list([
          ['Server', 'web-01', '发布 #244 · ' + web, ok('v2.8.4')],
          ['Server', 'api-01', '本次发布 · ' + api, ok('v2.8.4')]
        ])))
    ), '', taskLinks)

  const records = [
        [mono('#245'), '10:40:00', prod, 'api-01', upgrade, ok('成功')],
        [mono('#244'), '10:30:00', prod, '2 台', upgrade, tag('部分成功', 'amber')],
        [mono('#243'), '10:20:00', prod, 'web-01', restore, ok('回滚成功')],
        [mono('#242'), '10:12:00', prod, '2 台', upgrade, bad('失败')],
        [mono('#241'), '09:25:00', test, 'test-01', upgrade, ok('成功')],
        [mono('#240'), '09:18:00', dev, 'dev-01', upgrade, ok('成功')]
  ]
  project(19, '发布记录', 'F15', 4, '业务平台 · 2026-12-19 · 全部环境',
    stack(
      ui.mobile ? row(btn('全部环境', 'ChevronDown'), btn('全部类型', 'ChevronDown'), btn('状态', 'ChevronDown'))
        : grid([select('环境', '全部环境'), select('任务类型', '全部类型'), select('状态', '全部状态')], 3),
      ui.mobile ? stack(records.map(([id, time, env, name, version, status]) => card('', stack(
        between(row(strong(id), dim(time), env), status), between(name, version)
      )))) : table(['任务', '开始时间', '环境', '目标', '变更', '结果'], records),
      between(dim('共 6 条记录'), btn('导出脱敏记录', 'Download'))
    ), btn('刷新', 'RefreshCw'))

  project(20, '发布详情', 'F15', 4, '业务平台 · 生产环境 · 发布 #244 · 2026-12-19 10:30',
    stack(
      between(row(tag('部分成功', 'amber'), strong(jar)), dim('1 台成功 · 1 台未切换')),
      table(['主机', '发布前', '发布后', '核对结果', '时间'], [
        [host('web-01', web), current, target, ok('服务健康'), '10:32:16'],
        [host('api-01', api), current, current, bad('切换失败'), '10:36:10']
      ]),
      code('10:32:16  web-01   已切换至 v2.8.4，健康检查通过\n10:34:01  api-01   SSH 中断，标记为待核对\n10:36:04  api-01   连接已恢复，已核对生效版本\n10:36:10  api-01   仍在运行 v2.8.3，原服务正常', '逐台日志 · 已脱敏'),
      notice('记录已核实。再次部署仅选择 api-01，并对该主机重新预检。', 'blue')
    ), btn('导出日志', 'Download'), row(btn('返回发布记录'), primary('为 api-01 新建部署', 'Plus')))

  project(21, '回滚预检', 'F15', 4, '业务平台 · 生产环境 · 关联发布 #242',
    stack(
      steps(['选择备份', '确认回滚', '恢复与验证'], 0),
      between(row(prod, strong('已选 1 台'), restore), tag('已筛除未变更主机', 'gray')),
      table(['主机', '当前版本', '备份版本', '校验结果'], [
        [host('web-01', web), target, current, ok('摘要一致')],
        [host('api-01', api), current, dim('无需回滚'), tag('未执行', 'gray')]
      ]),
      cols(card('备份文件', pairs([['文件', mono(backup)], ['创建时间', '2026-12-19 10:12:05'], ['大小', '85.9 MB']])),
        card('恢复条件', pairs([['主机与目录', ok('匹配')], ['写入权限', ok('通过')], ['健康检查', mono('GET /health')]])))
    ), '', row(cancel, primary('继续核对', 'ArrowRight')))

  project(22, '无可用备份', 'F15', 4, '业务平台 · 测试环境 · 发布 #241',
    stack(
      notice('test-01 的上版备份不可用，已禁用回滚。没有文件被改动。', 'red'),
      cols(card('发布目标', pairs([
        ['环境', test], ['主机', host('test-01', stage)], ['服务', mono(service)], ['当前版本', target]
      ])), card('备份检查', pairs([
        ['期望版本', current], ['文件', mono(backup)], ['备份文件', bad('未找到')], ['摘要校验', tag('未执行', 'gray')]
      ]))),
      card('恢复建议', dim('核对备份保留策略和目录。若仍有可信的旧版软件包，可另建部署任务并重新执行预检。'))
    ), '', row(btn('返回发布记录'), blocked('确认回滚')))

  project(23, '确认回滚', 'F15', 4, '业务平台 · 生产环境 · 关联发布 #242',
    stack(
      steps(['选择备份', '确认回滚', '恢复与验证'], 1),
      notice('将恢复 web-01 的应用文件并重启服务。数据库迁移与系统软件不在回滚范围内。', 'amber'),
      table(['恢复目标', '当前版本', '恢复版本', '备份状态'], [
        [host('web-01', web), target, current, ok('可恢复')]
      ]),
      card('变更范围', pairs([['环境', prod], ['服务名', mono(service)], ['恢复后检查', mono('GET /health · HTTP 200')]])),
      check('已核对备份版本和唯一目标 web-01，确认恢复应用。', true)
    ), '', row(goBack, risk('确认回滚并重启', 'Undo2')))

  project(24, '回滚完成', 'F15', 4, '业务平台 · 生产环境 · 回滚 #243 · 1 台目标',
    stack(
      steps(['选择备份', '确认回滚', '恢复与验证'], 2),
      notice('web-01 已恢复 v2.8.3，服务健康。api-01 未参与回滚。', 'green'),
      table(['目标', '恢复前', '恢复后', '健康检查', '结果'], [
        [host('web-01', web), target, current, mono('HTTP 200 · UP'), ok('已恢复')]
      ]),
      code('10:20:00  已验证备份文件和摘要\n10:20:02  已恢复 platform-api-2.8.3.jar\n10:20:05  已重启 platform-api\n10:20:19  已核对版本 v2.8.3 与健康状态 UP', '回滚记录 · 2026-12-19')
    ), '', taskLinks)

  // The offline package example runs on an independent lab machine.
  const sandbox = '隔离验证环境 · lab-deb · 禁止在线仓库'
  const pkg = 'ops-agent_1.6.0_amd64.deb'
  const dep = 'libops_1.6.0_amd64.deb'
  const labInfo = () => card('目标主机', pairs([
    ['名称', mono('lab-deb')], ['系统', 'Ubuntu 24.04'], ['包格式', mono('DEB · amd64')], ['可用空间', '18.6 GB']
  ]), tag('隔离验证', 'blue'))

  offline(1, '选择安装目标', '系统软件包 · 离线模式',
    stack(
      offlineFlow(0),
      notice('安装 DEB 或 RPM 系统软件包。业务应用请从项目部署中导入。', 'blue'),
      grid([select('环境', '隔离验证环境'), select('目标主机', 'lab-deb')], 2),
      cols(labInfo(), card('环境检测', pairs([
        ['SSH / SFTP', ok('可用')], ['本地安装工具', mono('apt · dpkg')], ['安装权限', ok('已具备')], ['外部仓库', tag('已禁用', 'gray')]
      ]))),
      dim('按主机实际检测结果匹配包格式和架构。切换主机后重新检测。')
    ), btn('重新检测', 'RefreshCw'), primary('选择安装包', 'FolderOpen'))

  offline(2, '选择离线包', sandbox,
    stack(
      offlineFlow(1),
      card('本地文件', list([
        ['Package', pkg, '主程序 · 12.8 MB', tag('已计算摘要', 'blue')],
        ['Boxes', dep, '依赖库 · 3.2 MB', tag('已计算摘要', 'blue')]
      ]), btn('添加文件', 'Plus')),
      cols(card('文件清单', pairs([['包格式', mono('DEB')], ['架构', mono('amd64')], ['总大小', '16.0 MB']])),
        card('来源核验', stack(row(ok('发布方签名已核验'), dim('共 2 个文件')), dim('传输后还会核对本地与远端文件摘要。'), btn('查看签名', 'ShieldCheck')))),
      dim('仅上传至本次任务的临时目录。预检完成并经确认后才会安装。')
    ), '', row(goBack, primary('上传并预检', 'Upload')))

  offline(3, '缺少离线依赖', sandbox,
    stack(
      offlineFlow(2),
      notice('缺少 libops 1.6.0，安装已阻止。请补充匹配架构的依赖包。', 'red'),
      table(['包名', '所需版本', '架构', '本地文件', '结果'], [
        [mono('ops-agent'), mono('1.6.0'), mono('amd64'), '12.8 MB', ok('已核验')],
        [mono('libops'), mono('1.6.0'), mono('amd64'), dim('未提供'), bad('缺失')]
      ]),
      card('依赖关系', stack(row(strong('ops-agent'), dim('依赖'), mono('libops (= 1.6.0)')), dim('系统已安装的版本为 1.5.0。补充对应的 DEB 文件后重新检查，不会从在线仓库下载。'))),
      between(btn('导出缺失清单', 'Download'), primary('补充依赖包', 'Plus'))
    ), '', row(goBack, blocked('确认安装')))

  offline(4, '传输校验失败', sandbox,
    stack(
      offlineFlow(2),
      notice('主程序的远端文件摘要与本机不一致，未执行安装。', 'red'),
      card(pkg, stack(
        between(strong('本机 SHA-256'), tag('原始文件', 'blue')),
        fingerprint('2e91ca16c2bc2a92c0cd65f53c75fe49d1374d9d263f2ca05216cc9983e5ec03'),
        between(strong('远端 SHA-256'), bad('不一致')),
        fingerprint('77cb6ec7f4e7191711bd4760ea365f49b6d7ed923cc70375e9a8fa34b255fe1d')
      )),
      list([['CircleCheck', dep, '3.2 MB · 已传输', ok('摘要一致')]]),
      dim('重新上传只替换本任务的临时文件。校验完成前保留服务器当前版本。')
    ), '', row(cancel, primary('重新上传并校验', 'RefreshCw')))

  offline(5, '确认离线安装', sandbox,
    stack(
      offlineFlow(3),
      between(row(tag('lab-deb', 'blue'), strong('升级 2 个包 · 移除 0 个')), ok('本地依赖完整')),
      table(['包名', '当前版本', '安装版本', '变更', '摘要比对'], [
        [mono('libops'), mono('1.5.0'), mono('1.6.0'), '升级', ok('一致')],
        [mono('ops-agent'), mono('1.5.0'), mono('1.6.0'), '升级', ok('一致')]
      ]),
      card('安装计划', pairs([['依赖顺序', mono('libops → ops-agent')], ['预计新增占用', '2.1 MB'], ['外部下载', '0 B · 在线仓库已禁用']])),
      notice('安装将变更系统软件，可能触发关联服务重启。请确认已准备恢复方案。', 'amber')
    ), '', row(goBack, risk('确认安装 2 个包', 'Package')))

  offline(6, '正在离线安装', sandbox,
    stack(
      offlineFlow(4),
      between(row(tag('安装中', 'blue'), mono('lab-deb')), dim('已完成 1 / 2 个包')),
      progress(50, 'blue'),
      table(['软件包', '目标版本', '当前步骤', '状态'], [
        ['libops', mono('1.6.0'), '版本核对', ok('完成')],
        ['ops-agent', mono('1.6.0'), '应用配置', tag('进行中', 'blue')]
      ]),
      code('11:03:01  已核对 2 个本地文件。在线仓库保持禁用\n11:03:02  libops 由 1.5.0 升级至 1.6.0\n11:03:05  ops-agent 已解包，正在配置服务', '安装日志 · 已脱敏'),
      dim('请等待系统包管理器完成。切换标签后可从任务列表查看进度。')
    ), btn('查看任务', 'ListChecks'))

  offline(7, '安装完成', sandbox,
    stack(
      offlineFlow(4),
      notice('两个系统软件包均已升级至 1.6.0，版本与服务检查通过。', 'green'),
      table(['软件包', '安装前', '实际版本', '检查结果'], [
        ['libops', mono('1.5.0'), mono('1.6.0'), ok('版本匹配')],
        ['ops-agent', mono('1.5.0'), mono('1.6.0'), ok('运行中')]
      ]),
      cols(card('安装结果', pairs([['任务时间', '2026-12-19 11:03'], ['总耗时', '18 秒'], ['外部下载', '0 B']])),
        card('清理与记录', stack(row(ok('临时目录已清理'), dim('仅限本次任务')), dim('已保留安装清单和脱敏日志。'), btn('导出安装记录', 'Download'))))
    ), '', primary('完成', 'Check'))

  offline(8, '安装未完成', sandbox,
    stack(
      notice('服务配置阶段失败。依赖库已升级，主程序仍待配置。系统未自动回滚。', 'red'),
      table(['软件包', '原版本', '当前版本', '状态'], [
        ['libops', mono('1.5.0'), mono('1.6.0'), ok('已升级')],
        ['ops-agent', mono('1.5.0'), mono('1.6.0'), bad('已解包，未配置')]
      ]),
      code('11:03:06  ops-agent   配置目录不可写\n11:03:06  安装进程退出，返回码 1\n11:03:07  已保存变更记录，未自动重试', '错误日志'),
      card('恢复建议', list([
        ['Folder', '核对目录和权限', '确认服务配置目录可写后检查包状态。'],
        ['History', '核对原版本与依赖', '需要恢复时，先准备兼容的旧版包和备份。']
      ]))
    ), btn('导出日志', 'Download'), row(btn('查看变更'), primary('重新检查环境', 'RefreshCw')))

  return pages
}
