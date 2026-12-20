const {pages,meta,systems,out}=require('./render.cjs')
const fs=require('fs')
const logo=fs.readFileSync(__dirname + '/../public/bear.png').toString('base64')
const db={},all=new Map()
const req=Object.entries(require('./features.json'))
const counts=[]
for(const os of systems){
 const pp=pages(os)
 db[os]=pp.map(p=>{
 const {id,title}=p
 if(!all.has(id))all.set(id,{...meta(p),os:[]})
 all.get(id).os.push(os)
 const raw=p.body.replace(/<svg[^>]*>[\s\S]*?<\/svg>/g,' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()
 const keywords=[...new Set(['麒麟','192.0.2.76','Telnet','串口','蓝牙','SSHFS','RDP','SFTP','SCP','SHA-256','密码','私钥','部署','发布','离线安装','回滚','上传','下载','采样','证书','断点','录制','冲突','USB','抓包','日志','Ping','DNS','TCP','网络诊断','API','通知','告警','监控'].filter(v=>raw.includes(v)))].join(' ')
 const file=out+'/'+os+'/'+id+'.png'
 if(!fs.existsSync(file))throw Error('missing '+file)
 return {...meta(p),hint:p.hint,keywords}
 })
 counts.push([os,pp.length])
}
const list=[...all.values()].sort((x,y)=>x.id.localeCompare(y.id))
const mapping=req.map(([r,t])=>[r,t,list.filter(p=>p.refs.split(' ').includes(r))])
if(mapping.find(x=>!x[2].length))throw Error(JSON.stringify(mapping.filter(x=>!x[2].length)))
const count=counts.reduce((a,b)=>a+b[1],0)
const grouped=Object.entries(Object.groupBy(list,x=>x.group))
console.log('Unique',list.length,'count',count,'systems',counts,'coverage',mapping.length,'group',grouped.map(([name,x])=>name+' '+x.length))
const tpl=fs.readFileSync(__dirname + '/view.html','utf8')
fs.writeFileSync(out+'/index.html',tpl.replace('LOGODATA',logo).replace('SCREENINDEX',JSON.stringify(db).replace(/</g,'\\u003c')))
const link=(p,os=p.os[0],t=p.id)=>'['+t+']('+os+'/'+p.id+'.png)'
const lines=['# WYL Ops 全页面设计索引','','[打开本地看图目录](index.html) · [终端与看板](macOS/B01.png) · [应用发布](macOS/C13.png) · [Android 连接页](Android/A01.png)','',
 '共 '+grouped.length+' 个模块、'+list.length+' 个页面与状态，三端合计 '+count+' 张静态 PNG。'+counts.map(x=>x.join(' ')).join(' 张、')+' 张。相同编号为同一功能的不同平台排版。','',
 '所有图片只作交互与视觉参考，页面显示的状态、版本号、任务和采样值均为示例。web-01（192.0.2.76）为麒麟 V10，离线安装中的 lab-deb 为独立示例机。页面中的目标地址不能用于自动化验证。','',
 '首版、后续、预研指计划阶段。实际支持的功能请查看项目主页。手机按完整内容导出滚动长图。SSHFS 仅有 macOS，软键盘和手机工具首页仅有 Android。Windows 与 macOS 使用相同的桌面布局，窗口控件、路径与部分快捷键分别适配。','',
 '[桌面操作](macOS/L11.png) · [上传资料](macOS/L21.png) · [发送进度](Windows/L22.png) · [手机上传](Android/L21.png)。画面为静态设计示例。','','## 需求与页面对照','','左列是需求编号。右侧是设计图编号，可点击查看首个适用平台。界面图覆盖业务流程、关键操作和状态，性能和完整性指标仍需实现后实测。','','| 需求 | 功能 | 页面 |','| --- | --- | --- |',...mapping.map(([r,t,p])=>'| '+r+' | '+t+' | '+p.map(x=>link(x)).join(' · ')+' |'),'']
for(const [name,group] of grouped){
 lines.push('## '+name+'（'+group.length+'）','','| 页面 | 视图或状态 | 阶段 | 关联需求 | macOS | Windows | Android |','| --- | --- | --- | --- | --- | --- | --- |')
 for(const p of group)lines.push('| UI-'+p.id+' | '+p.title+' | '+p.phase+' | '+p.refs+' | '+systems.map(os=>p.os.includes(os)?link(p,os,'查看'):'—').join(' | ')+' |')
 lines.push('')
}
fs.writeFileSync(out+'/页面与需求对照.md',lines.join('\n'))
fs.writeFileSync(out+'/manifest.json',JSON.stringify({counts,count,unique:list.length,groups:grouped.map(([name,a])=>[name,a.length]),list},null,2))
