const lucide=require("lucide")
const fs=require('fs')
const logo=fs.readFileSync(__dirname + '/../public/bear.png').toString('base64')
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const missing=new Set()
function icon(name='Circle',size=17){
 if(!name)return ''
 const nodes=lucide[name]
 if(!Array.isArray(nodes))missing.add(name)
 return '<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="ico">'+(Array.isArray(nodes)?nodes:lucide.Circle).map(([type,a])=>'<'+type+' '+Object.entries(a).filter(([k])=>k!=='key').map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('')+'</svg>'
}
const flat=a=>a.flat(Infinity).filter(x=>x!==undefined&&x!==null&&x!==false&&x!=='').join('')
const el=(cls,...a)=>'<div class="'+cls+'">'+flat(a)+'</div>'
const row=(...x)=>el('row',x),between=(...x)=>el('between',x),stack=(...x)=>el('stack',x)
const cols=(a,b,r='1fr 1fr')=>'<div class="grid" style="--cols:'+r+'"><div>'+a+'</div><div>'+b+'</div></div>'
const grid=(a,n=3)=>'<div class="grid" style="--cols:repeat('+n+', minmax(0,1fr))">'+flat(a)+'</div>'
const btn=(t,ic='',p=0)=>'<span class="btn b'+p+'">'+icon(ic,16)+t+'</span>'
const tag=(t,c='green')=>'<span class="tag '+c+'">'+t+'</span>'
const color=(t,c='green')=>'<span class="'+c+'">'+t+'</span>'
const mono=t=>'<span class="mono">'+t+'</span>', dim=t=>'<span class="dim">'+t+'</span>',strong=t=>'<b>'+t+'</b>', dot=(c='green')=>'<i class="dot '+c+'"></i>'
const card=(title,body,extra='')=>el('card',(title||extra)?el('cardhead',el('cardtitle',title),extra):'',body)
const stats=xs=>el('stats',xs.map(([label,v,ic,c],i)=>el('stat',el('statIcon '+(c||['green','blue','purple','amber'][i%4]),icon(ic||'Activity',21)),el('statText',el('statLabel',label),el('statVal',v)))))
const pairs=xs=>el('pairs',xs.map(([l,v])=>el('pair',dim(l),el('pairVal',v))))
const field=(l,v,n)=>el('field',el('label',l),el('input',v||'&nbsp;'),n?el('micro',n):'')
const select=(l,v)=>field(l,between('<span>'+v+'</span>',dim(icon('ChevronDown',15))))
const check=(t,on=false)=>'<span class="check"><i class="cb '+(on?'on':'')+'">'+(on?icon('Check',13):'')+'</i>'+t+'</span>'
const toggle=(t,on=false)=>'<span class="check"><i class="switch '+(on?'on':'')+'"></i>'+t+'</span>'
const notice=(t,c='blue')=>el('notice '+c,icon(({blue:'Info',red:'CircleAlert',amber:'TriangleAlert',green:'CircleCheck'})[c]||'Info',17),el('notetext',t))
const list=xs=>el('list',xs.map(([ic,t,n,right])=>el('listRow',ic?el('listIcon',String(ic).includes('<')?ic:icon(ic,18)):'',el('listMeta',el('listTitle',t),n?el('micro',n):''),right?el('listRight',right):'')))
const steps=(st,i)=>el('steps',st.map((s,j)=>el('step '+(j<i?'done':i===j?'current':''),'<i>'+(j<i?icon('Check',14):j+1)+'</i>',s)))
const progress=(v,c='green')=>'<div class="progress"><div class="'+c+'" style="width:'+parseFloat(v)+'%"></div></div>'
const code=(v,title='')=>el('codewrap',title?el('codeTitle',icon('SquareTerminal',15),title):'','<pre>'+esc(v)+'</pre>')
let gradientIndex=0
function chart(a,c='green',h=100){
 const id='graph'+gradientIndex++,max=Math.max(...a,1),min=Math.min(...a,0)
 const path=a.map((v,i)=>(i?'L':'M')+(1000*i/(a.length-1)).toFixed(2)+' '+(h-4-(v-min)/(max-min)*(h-11)).toFixed(2)).join(' ')
 return '<svg class="graph '+c+'" height="'+h+'" width="100%" viewBox="0 0 1000 '+h+'" preserveAspectRatio="none"><defs><linearGradient id="'+id+'" x1="0%" y1="0%" x2="0%" y2="100%"><stop stop-color="currentColor" stop-opacity=".22"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>'+[.15,.5,.85].map(y=>'<path d="M0 '+y*h+'H1000" stroke="currentColor" stroke-opacity=".11" vector-effect="non-scaling-stroke" stroke-dasharray="4 4"/>').join('')+'<path d="'+path+' L1000 '+h+' L0 '+h+' Z" fill="url(#'+id+')"/><path d="'+path+'" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>'
}
function ui(mobile,os='macOS'){
 const page=(id,group,title,refs,phase,opts)=>({id,group,title,refs,phase,...opts})
 const table=(headers,rows)=>mobile?el('stack tabmob',rows.map(r=>el('card',el('mobLead',r[0]),pairs(r.slice(1).map((v,i)=>[headers[i+1],v]))))):el('table','<table><thead><tr>'+headers.map(t=>'<th>'+t+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table>')
 return {mobile,os,page,el,icon,btn,tag,color,mono,dim,strong,dot,row,between,stack,cols,grid,card,stats,pairs,field,select,check,toggle,notice,table,list,steps,progress,code,chart,esc}
}
const tree=[['生产环境',[['web-01','76'],['api-01','84']]],['测试环境',[['test-01','73']]],['开发环境',[['dev-01','185']]]]
const navs=[['terminal','SquareTerminal','终端'],['project','Layers','项目'],['files','FolderClosed','文件'],['book','BookOpen','命令'],['monitor','Activity','监控'],['tools','Wrench','工具']]
const groups={A:['Server','连接管理'],B:['SquareTerminal','终端'],C:['Layers','项目部署'],D:['FolderClosed','文件传输'],E:['BookOpen','命令库'],F:['Activity','设备监控'],G:['Stethoscope','服务排查'],H:['Package','离线安装'],J:['Network','网络诊断'],K:['Waypoints','SSH 隧道'],L:['Monitor','远程访问'],M:['Settings','偏好设置'],N:['Menu','工作台']}
const brand=()=>'<div class="brand"><div class="bear"><img src="data:image/png;base64,'+logo+'"></div>WYL Ops</div>'
const treeMenu=(focus='web-01',paused=false)=>el('tree',tree.map(([group,items])=>el('treegroup',el('treeheader',icon('ChevronDown',14),icon('FolderOpen',16),group,el('treecount',items.length)),items.map(([n,ip])=>el('hostrow '+(n===focus?'selected':''),icon('Server',16),el('hostinfo',el('hostname',n),el('ip','192.0.2.'+ip)),dot(n==='web-01'&&paused?'amber':group==='生产环境'?'green':'gray'))))))
function side(p){
 if(p.focus)return ''
 if(p.id==='A02')return el('aside',el('sideHead','我的工作区'),el('searchbar',icon('Search'),'搜索主机'),el('shortcuts',dim('尚未添加主机')),el('sideBottom',btn('新建连接','Plus',1)))
 const key=p.id[0]
 const open=el('sideHead',row('业务平台',icon('ChevronDown',16)),icon('Plus',19))
 const base=open+el('searchbar',icon('Search',15),'搜索项目与主机')
 const menu=[['C','Layers','项目部署'],['J','Network','网络诊断'],['K','Waypoints','SSH 隧道'],['G','Stethoscope','服务排查']]
 const remote=p.desktopSession
 const desktops=remote?el('treegroup',el('treeheader',icon('ChevronDown',14),icon('FolderOpen',16),'远程桌面',el('treecount','1')),
     el('hostrow selected',icon('Monitor',17),el('hostinfo',el('hostname',remote.name),el('ip',remote.hostname)),dot())):''
 const treeSide=desktops+treeMenu(p.host||(['B','D','E','F','G'].includes(key)?'web-01':''),['B11','B15'].includes(p.id))+el('shortcuts',el('caption','快捷入口'),menu.map(([k,ic,t])=>el('short '+(key===k?'active':''),icon(ic,16),t)))
 const extras=el('sideBottom',btn('新建连接','Plus',1))
 return el('aside',base,treeSide,extras)
}
function tab(t,ic,active,online=false){
 return el('sessionTab '+(active?'active':''),ic?icon(ic,16):'',online?dot('green'):'',t,icon('X',13))
}
function header(p,win){
 const k=p.id[0],current=['B01','B02','B14'].includes(p.id),name=p.desktopSession?['Monitor',p.desktopSession.name]:groups[k]||['Layout','工作区']
 const labels=p.id==='A02'?tab('欢迎使用','House',true):tab('web-01','',current,!['B11','B15'].includes(p.id))+tab('api-01','',false,true)+(current?tab('项目部署','Layers',false):tab(name[1],name[0],true))
 return el('top',el('titlebar',win?'':el('lights','<i></i><i></i><i></i>'),brand()),el('tabstrip',labels,icon('Plus',17)),el('windowTools',icon('Search',17),icon('Columns2',17),icon('PanelRight',17)),win?el('winControls',icon('Minus',15),icon('Square',13),icon('X',16)):'')
}
function rail(p){
 return el('rail',navs.map(([key,ic,t])=>el('nav '+(p.nav===key?'active':''),icon(ic,21),t)),el('railBottom',el('nav '+(p.nav==='settings'?'active':''),icon('Settings',21),'设置')))
}
function content(p,mobile){
 if(p.custom)return p.body
 const t=Array.isArray(p.tabs)?p.tabs:(p.tabs||'').split('|')
 return el('work',el('pageHead',el('pageH',el('h1',p.title),p.hint?el('hint',p.hint):''),p.actions?el('row act',p.actions):''),p.tabs?el('subtabs',t.map((v,j)=>el('stab '+((p.active||0)===j?'active':''),v))):'',el('body',p.body),p.bottom?el('pageBottom',p.bottom):'')
}
function mobileShell(p){
 const curr=navs.find(([k])=>k===p.nav)||navs[5]
 const bottoms=[['Server','连接','A'],['Terminal','终端','B'],['Layers','项目','C'],['Wrench','工具','DEFGHJKLN'],['Settings','设置','M']]
 return el('phone',el('androidtop',p.desktopSession?'14:52':'14:32',row(icon('Signal',15),icon('Wifi',15),icon('BatteryFull',18))),el('mobileBar',row(icon('ChevronLeft',21),p.desktopSession?p.desktopSession.name:p.custom?'web-01':p.group),row(icon('Search',19),icon('EllipsisVertical',19))),el('mobbody',content(p,true)),p.custom?'':el('mobileNav',bottoms.map(([ic,t,keys])=>el('nav '+(keys.includes(p.id[0])?'active':''),icon(ic,21),t))),el('gesture','<i></i>'))
}
function frame(p,os,css){
 const mobile=os==='Android',win=os==='Windows'
 const foot=p.desktopSession?el('foot',
    row(dot(),'已连接',dim('RDP'),mono('EXAMPLE\\ops'),dim('Windows 11 专业版')),
    row(icon('Signal',15),mono('13 ms'),icon('LockKeyhole',14),'连接已加密',icon('Bell',15))):el('foot',p.id==='A02'?row(dot('gray'),'尚未连接'):['B11','B15'].includes(p.id)?row(dot('amber'),p.id==='B15'?'正在连接':'重新连接中',mono('web-01')):['B01','B02','B14'].includes(p.id)?row(dot(),'已连接',dim('SSH'),mono('ops@192.0.2.76:22'),dim('12 ms')):row(icon('PanelsTopLeft',15),'业务平台',dim('／'),p.group),row(icon('ListChecks',15),'任务',dim('UTF-8'),icon('Bell',15)))
 const html=mobile?mobileShell(p):el('window',header(p,win),el('workspace'+(p.focus?' focus':''),rail(p),side(p),el('main',content(p,false))),foot)
 return '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>'+css+'</style></head><body class="'+(mobile?'mobile':'desktop')+(p.desktopSession?' rdp-shell':'')+(p.light?' light':'')+'">'+html+'</body></html>'
}
module.exports={ui,frame,groups,treeMenu,brand,missing}
