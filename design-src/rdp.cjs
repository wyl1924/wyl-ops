// Static board only. No pixels from a connected host and no remote input.
const fs = require('fs')
const screen = name => {
  const file = __dirname + '/assets/' + name + '.png'
  if (!fs.existsSync(file)) return '<div class="rdp-placeholder">远程桌面预览</div>'
  const viewport = fs.readFileSync(file).toString('base64')
  return '<img class="rdp-guest" alt="远程桌面预览" src="data:image/png;base64,' + viewport + '">'
}
// The two guest bitmaps are local presentation assets, never app resources.
const desktop = screen('rdp-guest')
const explorer = screen('rdp-files')
const panes = '<svg width="18" height="18" viewBox="0 0 18 18" fill="#62b2ff" aria-label="Windows 11"><path d="M0 0h8.4v8.4H0zm9.6 0H18v8.4H9.6zM0 9.6h8.4V18H0zm9.6 0H18V18H9.6z"/></svg>'

function uploadPanel(ui,host,id){
  const {el,between,btn,icon,row,color,dim,tag,strong,mobile,progress,list,stack}=ui
  const head=between(row(color(icon('Upload',18)),strong('上传资料')),dim(icon('X',17)))
  const file=list([['FileArchive','巡检资料.zip','24 MB',id==='22'?color('62.5%'):tag('待粘贴','blue')]])
  const route=between(dim('发送至'),strong(host))
  const body=id==='21'?stack(file,route,
    el('rdp-instruction','请先在远端打开目标文件夹，然后按 <kbd>Ctrl + V</kbd> 或点击下方按钮。'),
    between(btn('取消','X'),btn('在远端粘贴','ClipboardPaste',1)))
    :id==='22'?stack(file,progress(62.5),between(dim('已发送 15 / 24 MB'),dim('3 MB/s')),route,
    between(dim('预计剩余 3 秒'),btn('停止发送','CircleStop')))
    :stack(row(color(icon('ShieldAlert',19),'amber'),strong('文件传输受限')),route,
    el('rdp-instruction','远端未允许通过剪贴板接收文件。请联系管理员确认 Windows 策略。'),
    between(dim('未发送任何文件'),btn('关闭')))
  return el('rdp-upload',head,body)
}

module.exports = (ui, host, gateway, id) => {
  const sharing = id !== '11'
  const guest = sharing ? explorer : desktop
  const popup = sharing ? uploadPanel(ui,host,id) : ''
  const { mobile, row, el, icon, color, mono, dim, strong, btn, dot } = ui
  const split = '<i class="rdp-div"></i>'
  const action = (ic, label) => el('rdp-action',icon(ic,16),label)
  const who = row(panes,mono(host + ':3389'))
  const via = row(icon('Waypoints',15),'SSH 网关',strong(gateway))
  if (!mobile) {
    const controls = el('rdp-actions',action('Keyboard','Ctrl + Alt + Del'),color(action('Upload','上传资料'),sharing?'green':''),
      action('Scaling','适应窗口'),icon('Settings',17),split,action('Maximize','全屏'),btn('断开','Unplug'))
    return el('rdp-desktop',el('rdp-toolbar',el('rdp-identity',who,split,via),controls),guest,popup)
  }
  const tile = (ic,t,on) => el('rdp-tool'+(on?' on':''),icon(ic,20),t)
  return el('rdp-mobile',
    el('rdp-address',who,row(dot(),color('已连接'))),guest,
    el('rdp-mobile-status',via,dim('13 ms')),
    el('rdp-tools',tile('Touchpad','触控板',!sharing),tile('Keyboard','键盘'),tile('Upload','上传资料',sharing),tile('Maximize','全屏'),tile('Unplug','断开')),
    sharing ? popup : [el('rdp-keyrow',['Ctrl','Alt','Shift',panes,'Esc','Del'].map(key=>el('rdp-key',key))),
    el('rdp-pad',el('rdp-pad-area',icon('Pointer',25),'单指移动指针，双指滚动'),
      el('rdp-pad-buttons',el('rdp-action',icon('MousePointer2',16),'左键'),icon('ChevronsUpDown',16),el('rdp-action','右键')))])
}
