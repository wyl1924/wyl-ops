// Static preference and workspace screens. The labels, queues, keys and hosts are illustrative.
module.exports = ui => {
  const { os, mobile, page, icon, btn, tag, color, mono, dim, strong, row, between, stack, cols, grid,
    card, stats, pairs, field, select, check, toggle, notice, list, steps, progress, code, chart } = ui
  const pages = []
  const prefs = (num, title, refs, hint, body, options = {}) =>
    pages.push(page('M' + String(num).padStart(2, '0'), '偏好设置', title, refs, options.phase || '首版',
      { nav: 'settings', hint, body, ...options }))
  const hub = (num, title, refs, hint, body, options = {}) =>
    pages.push(page('N' + String(num).padStart(2, '0'), '工作台', title, refs, options.phase || '首版',
      { nav: 'tools', hint, body, ...options }))
  const mac = os === 'macOS'
  const font = mobile ? '系统等宽字体' : mac ? 'Menlo' : 'Consolas'
  const client = mobile ? '内置 SSH 客户端' : '系统 OpenSSH'
  const dlPath = mobile ? '系统文件选择器' : mac ? '~/Downloads/发布' : 'D:\\发布'
  const prod = tag('生产环境', 'amber')
  const active = t => tag(t, 'green')
  const more = dim(icon('ChevronRight', 17))
  const live = t => tag(t, 'blue')
  const later = tag('后续', 'gray')
  const back = btn('返回', 'ArrowLeft')
  const save = row(btn('取消'), btn('保存设置', 'Check', 1))
  const fine = (i, title, hint, on) => [i, title, hint, toggle('', on)]
  const link = (i, title, hint, tail = more) => [i, title, hint, tail]
  const nav = (title, rows) => card(title, list(rows))
  const opt = (label, text) => between(dim(label), strong(text))
  const key = s => '<kbd style="display:inline-block;padding:3px 8px;line-height:1.45;white-space:nowrap;font-size:12px;background:var(--input);border:1px solid var(--line);border-radius:6px;color:var(--soft)">' + s + '</kbd>'
  const binding = (m, w, a) => key(mobile ? a : mac ? m : w)
  const sample = () => {
    const prompt = color('ops@web-01', 'green') + ':' + color('~', 'blue') + '$ '
    const values = [
      prompt + (mobile ? 'uptime' : 'systemctl is-active platform-api'),
      mobile ? '14:32:06 up 32 days, 3:18' : color('active', 'green'),
      '',
      prompt + 'df -h /',
      'Mounted on  Size   Used   Use%',
      '/           200G    72G    ' + color('36%', 'amber'),
      '',
      prompt + color('▍', 'green')
    ]
    return '<div style="white-space:pre-wrap;background:var(--input);border:1px solid var(--line);border-radius:9px;padding:16px;color:var(--text);font-family:var(--mono);font-size:'+(mobile?12:14)+'px;line-height:1.85">' +
      values.join('<br>') + '</div>'
  }
  const appearances = (theme, selected, c1, c2, c3) => card(
    theme,
    '<div style="height:88px;display:grid;grid-template-columns:23% 1fr;overflow:hidden;border:1px solid var(--line);border-radius:7px;background:'+c1+'">' +
      '<div style="padding:14px 8px;background:'+c2+'">' + [70,90,58,80].map(x=>'<div style="height:4px;border-radius:2px;margin:0 0 10px;width:'+x+'%;background:'+c3+';opacity:.32"></div>').join('') + '</div>' +
      '<div style="padding:16px 14px">' + [62,83,72,44].map((x,j)=>'<div style="height:4px;border-radius:2px;margin:0 0 9px;width:'+x+'%;background:'+(j===0?'#31b08a':c3)+';opacity:'+(j===0?1:.45)+'"></div>').join('') + '</div></div>',
    selected ? active('已选') : dim(icon('Circle', 16))
  )

  prefs(1, '偏好设置', 'F01 F02 F05 R35', 'WYL Ops · ' + os + ' · 仅在本机生效',
    stack(
      field('查找设置', row(icon('Search', 16), dim('搜索主题、连接、通知等选项'))),
      cols(nav('使用体验', [
        link('Palette', '外观与主题', '深色 · 薄荷绿'),
        link('SquareTerminal', '终端', font + ' · 14 px'),
        link('Keyboard', mobile ? '快捷键与辅助键' : '键盘快捷键', mobile ? '软键盘上方快捷栏' : '应用与终端按键'),
        link('Activity', '监测与通知', '每 5 秒刷新 · 应用内提醒')
      ]), nav('连接与数据', [
        link('Cable', '连接与心跳', client),
        link('ShieldCheck', '安全与凭据', '主机指纹与认证方式'),
        link('FolderSync', '文件传输', 'SFTP · 同名文件先询问'),
        link('EyeOff', '隐私与本地数据', '日志脱敏与清理')
      ])),
      between(row(icon('MonitorSmartphone',16), dim('本地配置 · 无云端同步')), btn('恢复默认设置', 'RotateCcw'))
    ))

  prefs(2, '外观与主题', 'R35', '调整工作区、终端与状态颜色',
    stack(
      grid([appearances('深色', true, '#0e131b', '#202d39', '#bfd0e1'),
        appearances('浅色', false, '#f8f9fb', '#dfe6ed', '#213749'),
        appearances('跟随系统', false, '#fafbfd', '#233447', '#7f94a6')]),
      cols(card('界面偏好', stack(
        grid([select('显示密度', '标准'), select('文字大小', '默认')], 2),
        between(dim('强调色'), row(...['green','blue','purple','amber'].map((c,i) =>
          '<span style="display:grid;place-items:center;border-radius:50%;background:var(--'+c+');width:23px;height:23px;color:var(--bg)">'+(i?'':icon('Check',15))+'</span>'))),
        toggle('增强文字与背景对比度', true), toggle('减少动态效果', false)
      )), card('状态预览', stack(
        between(row(prod, strong('web-01')), active('已连接')),
        pairs([['当前焦点', color('项目部署', 'green')], ['未连接', dim('等待连接')], ['需要关注', color('预检未通过', 'red')]]),
        dim('生产环境同时显示文字和颜色。')
      ))),
      dim('切换主题会同步调整控件、终端选区与提示文字。')
    ), { bottom: save })

  prefs(3, '浅色终端预览', 'F02 R35', '浅色主题 · ' + font + ' · 14 px',
    stack(
      between(row(tag('浅色', 'green'), dim('工作区和终端同步')), btn('深色预览', 'Moon')),
      card('web-01 · 预览', sample(), row(prod, dim('SSH'))),
      cols(card('ANSI 颜色', stack(
        between(color('正常', 'green'), color('路径', 'blue'), color('警告', 'amber'), color('错误', 'red')),
        between(dim('低亮度文本'), '<span style="color:#173e63;background:#d1eaff;padding:2px 6px">选中的文字</span>')
      )), card('对比度', stack(toggle('提高低亮度文字的可读性', true), toggle('使用独立的光标颜色', false))))
    ), { light: true, bottom: row(back, btn('应用浅色主题', 'Sun', 1)) })

  prefs(4, '终端偏好', 'F02 R32 R35', '默认编码 UTF-8 · 当前会话即时预览',
    stack(
      cols(card('文字与光标', stack(
        select('字体', font), grid([field('字号', '14 px'), select('行高', '1.5 倍')], 2),
        select('光标形状', '实心方块'), toggle('光标闪烁', true)
      )), card('输出预览', stack(sample(), row(dim('生产环境'), mono('ops@192.0.2.76'))))),
      grid([field('滚动缓冲区', '5,000 行'), select('字符编码', 'UTF-8'), select('粘贴多行命令时', '先预览并确认')], 3),
      row(toggle('输出按批刷新', true), toggle('有新输出时自动滚到底部', false))
    ), { bottom: save })

  const shortKeys = [
    ['Search', '全局搜索', '搜索项目、连接和工具', binding('⌘ K','Ctrl + K','搜索图标')],
    ['Plus', '新建连接', '选择协议和目标主机', binding('⌘ N','Ctrl + N','新建连接')],
    ['PanelsTopLeft', '下一个会话', '切换已打开的会话', binding('⌃ Tab','Ctrl + Tab','会话列表')],
    ['Copy', '复制选区', '仅复制选中的文本', binding('⌘ C','Ctrl + Shift + C','长按选择')],
    ['ClipboardPaste', '粘贴', '多行内容先预览', binding('⌘ V','Ctrl + Shift + V','长按粘贴')]
  ]
  prefs(5, mobile ? '终端辅助键' : '键盘快捷键', 'F01 F02', os + ' · ' + (mobile ? '触屏与外接键盘' : '应用与终端'),
    stack(
      mobile ? card('键盘上方快捷栏', stack(
        row(...['Esc','Ctrl','Alt','Tab','/'].map(k=>btn(k))), row(btn('↑'),btn('↓'),btn('←'),btn('→')),
        toggle('软键盘展开时显示', true), dim('按住 Ctrl 再输入 C，可将中断信号发送至当前终端。')
      )) : field('搜索操作', row(icon('Search', 16), dim('输入操作名或组合键'))),
      nav(mobile ? '触屏操作' : '常用操作', shortKeys),
      notice('终端保留 Ctrl + C 用于中断前台命令。自定义快捷键前请核对作用范围。', 'blue')
    ), { actions: btn('恢复默认', 'RotateCcw'), bottom: btn(mobile ? '外接键盘设置' : '编辑快捷键', 'Keyboard', 1) })

  const conflictKey = mac ? '⌘ K' : 'Ctrl + K'
  prefs(6, '快捷键冲突', 'F01 F02', mobile ? '外接键盘 · 自定义组合键' : '应用快捷键 · 修改绑定',
    stack(
      notice('此组合键已用于全局搜索。请重新输入，或先修改现有绑定。', 'amber'),
      cols(card('正在编辑', stack(
        select('操作', '新建连接'), field('新组合键', key(conflictKey)), row(dim('原组合键'), key(mac ? '⌘ N' : 'Ctrl + N'))
      )), card('已有绑定', stack(
        row(icon('Search', 18), strong('全局搜索')), pairs([['当前按键', key(conflictKey)], ['作用范围', '应用窗口']]),
        btn('查看现有绑定', 'ArrowUpRight')
      ))),
      dim('本次修改暂未保存，原有快捷键继续生效。')
    ), { bottom: row(btn('取消'), btn('重新录入', 'Keyboard', 1)) })

  prefs(7, '安全与凭据', 'F02 F10', '本机认证策略 · ' + client,
    stack(
      cols(nav('连接安全', [
        link('Fingerprint', '已知主机', '查看和复核本机保存的 SSH 主机指纹'),
        link('LockKeyhole', '首次连接', '核对指纹后再进行身份认证', active('需核对')),
        link('ShieldAlert', '主机密钥发生变化', '阻止连接并提示复核', active('已启用'))
      ]), nav('认证方式', [
        link('KeyRound', 'SSH 密码', '仅保留在当前连接中', tag('不保存', 'gray')),
        link('FileKey', '私钥文件', mobile ? '通过系统文件选择器授权' : '按需选择本机私钥文件'),
        link('EyeOff', '私钥口令', '会话结束后清除', tag('不保存', 'gray'))
      ])),
      card('风险提示', stack(check('生产部署与回滚前再次确认目标', true),check('使用 Telnet 前提示明文风险', true))),
      notice('连接资料导出不含密码、私钥内容和口令。', 'blue')
    ))

  const keyOld = 'SHA256:3lEOE7uxH2FxNWcAfK5YHud0LXcxLfDxFotaRZwXkns'
  const keyNew = 'SHA256:C/dA0S7aNyJHviArkZtnqR0CJZSHIBje7U1uvQns3EU'
  const hash = text => '<div style="font:13px/1.8 var(--mono);word-break:break-all;overflow-wrap:anywhere;padding:13px;background:var(--input);border:1px solid var(--line);border-radius:8px">' + text + '</div>'

  prefs(8, '已知主机', 'F02', '本机信任记录 · 仅保存主机公钥指纹',
    stack(
      field('查找记录', between(row(icon('Search', 16), mono('web-01')), icon('X', 15))),
      card('web-01', stack(
        between(row(prod, mono('192.0.2.76:22')), tag('ED25519', 'blue')),
        dim('已保存的 SHA-256 指纹'), hash(keyOld),
        between(dim('保存于 2026-12-19 08:02'), row(btn('复制', 'Copy'), btn('复核指纹', 'Fingerprint')))
      ), dim('业务平台')),
      notice('删除信任记录不会删除会话。下次连接时需重新核对主机身份。', 'amber')
    ), { bottom: btn('移除信任记录', 'Trash2', 2) })

  prefs(9, '复核主机指纹', 'F02', 'web-01 · 192.0.2.76:22 · ED25519',
    stack(
      notice('新旧指纹不一致。认证已中止，请通过管理员或受信任的控制台核实变更。', 'red'),
      card('当前保存的指纹', hash(keyOld), btn('复制', 'Copy')),
      card('本次收到的指纹', hash(keyNew), btn('复制', 'Copy')),
      between(row(prod, mono('ops@192.0.2.76')), dim('2026-12-19 14:32:06')),
      check('已通过独立渠道逐字符核实新指纹', false)
    ), { bottom: row(btn('保留原记录'), tag('等待核实后才能更新', 'amber')) })

  prefs(10, '隐私与本地数据', 'F01 F02 F15 R40', '仅管理本设备上的记录',
    stack(
      cols(nav('隐私保护', [
        fine('EyeOff', '隐藏通知正文', '系统通知中不显示主机和路径', true),
        fine('FileLock', '导出日志时脱敏', '排除认证凭据和敏感字段', true),
        fine('History', '显示最近使用', '关闭后不再追加本机访问记录', true)
      ]), nav('本地存储', [
        link('Search', '搜索历史', '本机保存的搜索词', btn('清除', 'Trash2')),
        link('Database', '预览缓存', '仅清理已关闭的文件预览', btn('清理', 'Eraser')),
        link('FolderKey', '主机信任记录', '单独复核与移除')
      ])),
      card('清理范围', stack(row(check('搜索历史', true), check('最近使用', false), check('临时缓存', true)),
        dim('不会删除项目、主机配置、软件包、信任记录和发布日志。'))),
      notice('远端文件及正在传输的任务不受本地清理影响。', 'blue')
    ), { bottom: row(btn('取消'), btn('清理所选记录', 'Trash2', 2)) })

  prefs(11, '监测采样', 'F05 R18 R20', '默认应用于新打开的 SSH 会话',
    stack(
      cols(card('采样策略', stack(
        select('采样间隔', '5 秒'), select('采样范围', '当前打开看板的主机'),
        toggle('建立 SSH 会话时显示看板', !mobile), toggle('断开连接后停止采集', true)
      )), card('趋势预览', stack(
        between(row(strong('CPU'), dim('最近 60 秒')), color('18%', 'green')),
        chart([9,12,15,16,12,17,14,18,22,14,12,17,18],'green',80),
        between(dim('内存占用'), color('42%', 'blue')), progress(42,'blue'),
        dim('web-01 · 14:32:06')
      ))),
      nav('指标显示', [
        fine('Clock3', '保留最后成功时间', '采集失败时标记旧数据，缺失值显示不可用', true),
        fine('Network', '合计非回环网卡', '包含虚拟网卡，流量可能重复统计', true)
      ])
    ), { bottom: save })

  prefs(12, '通知偏好', 'F02 F05 F15 R19', '任务与服务提醒 · 仅在客户端运行期间生效',
    stack(
      cols(nav('通知内容', [
        fine('Unplug', '连接意外中断', '保留最后响应时间', true),
        fine('FolderSync', '文件传输结果', '完成、冲突与失败', true),
        fine('Rocket', '发布与回滚结果', '失败、中断和部分成功', true),
        link('BellRing', '指标阈值告警', '按主机和指标配置', later)
      ]), card('显示方式', stack(
        select('通知渠道', '应用内通知中心'), toggle('同时发送系统通知', false),
        toggle('通知正文隐藏主机信息', true),
        notice('部署预检失败和连接安全警告仍会显示在操作页。', 'amber')
      ))),
      between(dim('未授予系统通知权限时仍可在应用内查看事件。'), btn('打开系统设置', 'ExternalLink'))
    ), { bottom: save })

  prefs(13, '连接与心跳', 'F02 R34', os + ' · ' + client,
    stack(
      cols(card('连接超时', stack(
        field('建立连接超时', '10 秒'), field('心跳间隔', '20 秒'), field('连续未响应次数', '5 次')
      )), card('失联处理', stack(
        between(dim('预计判定窗口'), color('约 100 秒', 'amber')),
        progress(60, 'amber'), dim('示例 · 已连续 3 次未收到响应'),
        select('重连策略', '有限自动重试'), row(dim('最多重试'), strong('3 次'), dim('间隔逐次增加'))
      ))),
      card('恢复保护', stack(
        row(check('保留其他会话', true), check('不重复发送上次命令', true)),
        dim(mobile ? '设备进入后台时，系统可能暂停连接。回到前台先核对状态。' : '指纹变更或认证失败时停止自动重试，等待人工复核。')
      )),
      notice('实际超时时间以平台测试为准。应用设置只对后续新连接生效。', 'blue')
    ), { phase:'后续', bottom: save })

  prefs(14, '文件传输偏好', 'F02 R08 R12 R39', 'SFTP · 本地文件与远端文件',
    stack(
      card('本地文件', stack(
        field('默认保存位置', between(mono(dlPath), icon('FolderOpen', 16))),
        dim(mobile ? '每次传输通过系统文件选择器授权所选文件或目录。' : '只有你明确授权的目录可用于文件传输。')
      )),
      cols(nav('冲突与删除', [
        link('Files', '遇到同名文件', '逐项显示源文件与目标路径', tag('先询问', 'blue')),
        fine('Trash2', '删除远端文件前确认', '核对主机与完整路径', true),
        link('ShieldCheck', '校验后安全覆盖', '校验失败时保留原文件', later)
      ]), nav('传输反馈', [
        fine('Bell', '传输结束后提醒', '在本机通知中心显示结果', true),
        fine('FolderOpen', '完成后打开保存位置', '只对成功下载的文件生效', false),
        fine('FileWarning', '显示错误详情', '区分权限不足和空间不足', true)
      ]))
    ), { bottom: save })

  prefs(15, '命令历史与录制', 'R05 R06 R07 R36', '按会话独立管理 · 默认不记录',
    stack(
      cols(nav('命令历史', [
        fine('History', '保存本机会话历史', '仅限明确允许记录的会话', false),
        fine('TextCursorInput', '按历史提供补全', '接受候选后才写入输入区', false),
        link('Trash2', '清除某个会话的历史', '先选择记录范围', btn('选择'))
      ]), nav('录制选项', [
        link('Video', '终端录制', '需要在会话中手动启动', tag('已关闭', 'gray')),
        link('FileText', '保留样式', '导出 RTF 文本'),
        link('Play', '录制回放', '导入 asciinema v2 记录')
      ])),
      card('记录范围', stack(
        row(check('排除凭据输入', true), check('排除私密会话', true)),
        notice('终端输出仍可能包含业务数据。导出历史或分享录制前请检查内容。','amber')
      ))
    ), { phase:'后续', bottom: save })

  const current = row(prod, mono('ops@192.0.2.76'))
  const pending = tag('待处理', 'amber')
  const shortcut = binding('⌘ K', 'Ctrl + K', '搜索')
  const search = str => between(row(icon('Search', 18), strong(str)), row(btn('清空', 'X'), shortcut))

  hub(1, '更多工具', 'F02 F06 F07 F08 F09 F10 F11 R21 R27 R40', '业务平台 · 选择工具后再确认目标',
    stack(
      between(current, dim('web-01 · 麒麟 V10')),
      cols(nav('网络与连接', [
        link('Network', '网络诊断', 'Ping、TCP、DNS 与远端抓包'),
        link('Waypoints', 'SSH 隧道', '本地、远端与动态转发'),
        link('Terminal', 'Telnet', '连接兼容设备', tag('明文', 'amber'))
      ]), nav('服务器维护', [
        link('Stethoscope', '服务排查', '状态、日志、端口和资源'),
        link('Package', '离线安装', '检查系统软件包及依赖'),
        link('FolderSync', '文件传输', '打开当前会话的 SFTP 目录')
      ])),
      cols(nav('会话资料', [
        link('FileInput', '批量导入与导出', '预览、字段校验和去重', later),
        link('ClipboardList', 'XTerminal 导入', '从剪贴板预览会话', tag('预研', 'purple'))
      ]), nav('远程访问', [
        link('Monitor', '远程桌面', 'RDP 直连与 SSH 网关', tag('预研', 'purple')),
        link('HardDrive', 'SSHFS 目录挂载', mac ? '双向挂载与只读访问' : '仅适用于 macOS', tag('预研', 'purple'))
      ]))
    ), {actions: btn('查找工具','Search')})

  hub(2, '全局搜索', 'F01 F03 F07 F12', '仅搜索本机项目、主机、命令和功能入口',
    stack(
      card('', search('服务')),
      between(row(tag('全部 · 5', 'green'), dim('工具 1'), dim('命令 3'), dim('主机 1')), dim('本机索引')),
      nav('工具与主机', [
        link('Stethoscope', '服务排查', '工具 / 服务器维护', btn('打开')),
        link('Server', 'api-01', '业务平台 / 生产环境 · 接口服务', btn('定位'))
      ]),
      nav('命令笔记', [
        link('BookOpen', '列出失败的服务', 'systemctl --failed', btn('查看')),
        link('BookOpen', '查看服务状态', 'systemctl status …', btn('查看')),
        link('BookOpen', '查看服务日志', 'journalctl -u …', btn('查看'))
      ])
    ), {bottom: between(dim('打开搜索结果不会自动执行命令。'), mobile ? btn('关闭') : row(key('↑ ↓'), dim('选择'), key('Enter'), dim('打开'), key('Esc'), dim('关闭'))) })

  hub(3, '任务中心', 'F02 F07 F14 F15', '2026-12-19 · 所有会话',
    stack(
      stats([['执行中','1','Loader','blue'],['待处理','1','CircleAlert','amber'],['已完成','2','Check','green']]),
      card('上传 platform.jar', stack(
        between(row(prod, mono('web-01')), color('62.5%', 'blue')), progress(62.5, 'blue'),
        between(dim('本机 → /srv/app/backup'), mono('30 MiB / 48 MiB'))
      ), btn('查看详情', 'ArrowUpRight')),
      nav('需要处理', [link('FileWarning', '同名文件冲突', 'web-01 · /srv/app/release.txt', btn('处理','Files'))]),
      nav('最近完成', [
        link('Stethoscope', '服务排查 · platform-api', 'web-01 · 14:24', active('已完成')),
        link('Rocket', '应用发布 #245', 'api-01 · 10:41', active('已完成'))
      ])
    ), {actions: btn('筛选', 'ListFilter')})

  hub(4, '传输任务详情', 'F02 R08', '任务 #318 · SFTP 上传 · 2026-12-19',
    stack(
      card('platform.jar', stack(
        between(row(live('上传中'), mono('30 MiB / 48 MiB')), color(strong('62.5%'), 'blue')),
        progress(62.5,'blue'), between(dim('已用 12 秒'), dim('开始于 14:31:54'))
      ), prod),
      cols(card('文件来源', pairs([['设备', os], ['本地位置', mono(dlPath)], ['文件名', mono('platform.jar')]])),
        card('远端位置', pairs([['目标', mono('web-01 · 192.0.2.76')], ['用户名', 'ops'], ['保存目录', mono('/srv/app/backup')]]))),
      code('14:31:54  打开本地文件，已确认目标目录\n14:31:55  开始 SFTP 上传\n14:32:06  已传输 30 MiB', '任务事件'),
      dim('本次仅上传文件，不会启动部署或重启服务。')
    ), {bottom:row(btn('返回任务中心','ArrowLeft'),btn('取消上传','Square',2))})

  hub(5, '通知中心', 'F01 F02 F05 F07 F15', '2026-12-19 · 2 条未读',
    stack(
      nav('未读', [
        link('FileWarning', '目标目录有同名文件', '14:31 · web-01 · release.txt', pending),
        link('Activity', '采样已恢复', '14:29 · web-01 · 已收到最新指标', active('已恢复'))
      ]),
      nav('已读', [
        link('Clock', '监测采样超时', '14:28 · web-01 · 已保留最后成功时间'),
        link('Stethoscope', '服务排查完成', '14:24 · platform-api · 查看检查结果'),
        link('CircleCheck', '发布 #245 已完成', '10:41 · api-01 · v2.8.4'),
        link('RotateCcw', '回滚 #243 已完成', '10:20 · web-01 · 已核对健康状态')
      ]),
      between(dim('标记已读不影响任务状态。'),btn('通知偏好', 'Settings'))
    ), {actions:btn('全部已读','CheckCheck')})

  hub(6, '切换项目', 'F01 F12 F14', '当前项目 · 业务平台',
    stack(
      field('查找项目', row(icon('Search',16), dim('名称或项目标识'))),
      card('业务平台', stack(
        between(row(mono('platform'), dim('3 个环境 · 4 台主机')), btn('项目概览', 'Layers')),
        list([
          link('Server', '生产环境', 'web-01、api-01', prod),
          link('FlaskConical', '测试环境', 'test-01', tag('1 台', 'blue')),
          link('Code', '开发环境', 'dev-01', tag('1 台', 'purple'))
        ])
      ), active('当前项目')),
      nav('其他项目', [link('Folder', '工单服务', '尚未关联主机', btn('切换', 'ArrowRight'))]),
      notice('切换项目会清空未提交部署的目标与预检结果。已运行的任务继续使用原目标。', 'amber')
    ), {actions:btn('新建项目','Plus',1)})

  hub(7, '没有匹配结果', 'F01 F11 F12', '全局搜索 · 本机项目与工具',
    stack(
      card('', search('归档网关')),
      '<div style="padding:39px 15px;text-align:center">' + dim(icon('SearchX', 38)) +
        '<div style="font-size:19px;font-weight:600;margin:13px 0 7px">未找到「归档网关」</div>' +
        dim('检查名称、IP 地址或标签，或换一个更短的关键词。') + '</div>',
      cols(nav('快速入口', [
        link('Plus', '新建连接', '输入主机资料并保存'),
        link('FolderPlus', '新建项目', '先配置环境，再关联主机')
      ]), nav('最近使用', [
        link('Server', 'web-01', '业务平台 · 生产环境'),
        link('Network', '网络诊断', '选择测试位置与目标')
      ]))
    ))

  hub(8, '工具首页', 'F01 F02 F05 F07 F08 F09 F11 F12', '业务平台 · 当前会话 web-01',
    stack(
      card('web-01', stack(between(mono('ops@192.0.2.76'), prod), between(dim('麒麟 V10'), active('SSH 已连接'))), icon('Server',18)),
      between(strong('常用入口'), btn('更多工具','ChevronRight')),
      '<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px">' +
        [['Folder','SFTP'],['Layers','项目部署'],['Activity','设备看板'],['Network','网络诊断'],['Waypoints','SSH 隧道'],['Stethoscope','服务排查']].map(([i,t])=>
          '<div style="padding:14px 0;text-align:center;border:1px solid var(--line);border-radius:11px;background:var(--panel);font-size:13px">' + color(icon(i,22),'green') +
          '<div style="margin-top:7px">'+t+'</div></div>').join('') + '</div>',
      nav('最近使用',[
        link('Radio', 'Ping', '从本机或服务器发起'),
        link('ScanLine', '远端抓包', '选择网卡并确认采集范围'),
        link('ListChecks', '任务中心', '1 项进行中 · 1 项需要处理')
      ])
    ), {phoneOnly:true})

  return pages
}
