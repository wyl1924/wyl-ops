const {out}=require('./render.cjs')
const {chromium}=require('playwright')
const {pathToFileURL}=require('url')
const fs=require('fs')
;(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,headless:true,args:['--disable-background-networking']})
try{
const p=await browser.newPage({viewport:{width:2240,height:1560}})
const sheets=[
 ['终端与应用发布',[['B01','终端与看板'],['C13','部署预检'],['D01','文件管理'],['F01','设备监控']]],
 ['运维与诊断',[['G02','服务排查'],['H03','离线安装'],['J13','远端抓包'],['K01','SSH 隧道']]],
 ['工作区与设备接入',[['A05','私钥登录'],['E01','命令笔记'],['L11','Windows 远程桌面'],['M03','浅色主题']]]
]
let i=1
for(const [title,pics] of sheets){
const os=i===2?'Windows':'macOS'
const html='<!doctype html><html><meta charset=utf-8><style>body{margin:0;padding:40px 56px 46px;background:#090f16;color:#eef3fa;font:500 22px -apple-system,"PingFang SC",sans-serif}header{display:flex;align-items:center;justify-content:space-between;font-size:32px;margin:0 0 23px 0}header b{color:#63daba}small{font:500 19px Menlo;color:#9cacc1}main{display:grid;grid-template-columns:1fr 1fr;gap:28px 34px}section{display:grid;gap:12px}span{color:#67dcbc;font:19px Menlo;margin-right:20px}img{border:1px solid #334354;border-radius:12px;width:100%;box-sizing:border-box}</style><header><div><b>WYL Ops</b>　'+title+'</div><small>'+os+'　/　0'+i+'</small></header><main>'+pics.map(([id,label])=>'<section><div><span>'+id+'</span>'+label+'</div><img src="'+os+'/'+id+'.png"></section>').join('')+'</main></html>'
await p.goto(pathToFileURL(out+'/index.html').href)
await p.setContent(html)
await p.evaluate(()=>Promise.all([...document.images].map(x=>x.decode())))
await p.screenshot({path:out+'/精选0'+i+'.png',fullPage:true})
i++
}
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
