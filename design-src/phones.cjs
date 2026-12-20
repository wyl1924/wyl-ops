const {out}=require('./render.cjs')
const {chromium}=require('playwright')
const {pathToFileURL}=require('url')
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,headless:true})
 try{
 const page=await browser.newPage({viewport:{width:1912,height:1110}})
 await page.goto(pathToFileURL(out+'/index.html').href)
 const pictures=[['A01','会话列表'],['B01','SSH 终端'],['C14','生产发布确认'],['J13','远端抓包']]
 const html='<!doctype html><html><meta charset=utf-8><style>body{margin:0;padding:40px 56px;background:#090f16;color:#eef3fa;font:500 21px -apple-system,"PingFang SC",sans-serif}header{display:flex;align-items:center;justify-content:space-between;font-size:32px;margin:0 0 29px 0}header b{color:#63daba}small{font:500 19px Menlo;color:#9cacc1}main{display:grid;grid-template-columns:repeat(4,1fr);gap:36px}section{display:flex;flex-direction:column;gap:14px}span{color:#67dcbc;font:19px Menlo;margin-right:20px}img{border:1px solid #334354;border-radius:16px;width:100%;box-sizing:border-box}</style><header><div><b>WYL Ops</b>　移动端关键流程</div><small>Android　/　04</small></header><main>'+pictures.map(([id,title])=>'<section><div><span>'+id+'</span>'+title+'</div><img src="Android/'+id+'.png"></section>').join('')+'</main></html>'
 await page.setContent(html);await page.evaluate(()=>Promise.all([...document.images].map(x=>x.decode())))
 await page.screenshot({path:out+'/精选04.png',fullPage:true})
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
