const fs=require('fs'),path=require('path')
const {chromium}=require('playwright')
const kit=require('./ui.cjs')
const css=fs.readFileSync(__dirname+'/style.css','utf8')
const out=path.resolve(__dirname,'dist')
const sources=(process.env.MODULES||'terminal,sessions,projects,network,operate,settings').split(',').filter(n=>fs.existsSync(__dirname+'/'+n+'.cjs'))
const systems=['macOS','Windows','Android']
function pages(os){
 const mobile=os==='Android'
 const obj=kit.ui(mobile,os)
 const items=sources.flatMap(n=>require('./'+n+'.cjs')(obj)).filter(p=>(!p.macOnly||os==='macOS')&&(!p.phoneOnly||mobile)&&(!p.desktopOnly||!mobile))
 if(new Set(items.map(x=>x.id)).size!==items.length)throw Error('duplicate')
 return items.sort((a,b)=>a.id.localeCompare(b.id))
}
const meta=({id,group,title,refs,phase,macOnly,phoneOnly,desktopOnly})=>({id,group,title,refs,phase,macOnly,phoneOnly,desktopOnly})
async function render(){
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,headless:true,args:['--disable-background-networking','--disable-sync','--no-first-run']})
 try{
 const start=Date.now(), jobs=[],errors=[],summary=[]
 const match=new RegExp(process.argv[2]||'.')
 const system=new RegExp(process.argv[3]||'.')
 for(const os of systems.filter(x=>system.test(x))){
  fs.mkdirSync(out+'/'+os,{recursive:true})
  for(const p of pages(os))if(match.test(p.id))jobs.push({p,os})
 }
 console.log(jobs.length,'screens;',kit.missing)
 const todo=jobs.slice()
 let finished=0
 async function worker(){
  let tab,previous
  while(todo.length){
   const {p,os}=todo.shift()
   const mobile=os==='Android'
   if(!tab||previous!==mobile){
    if(tab)await tab.close()
    tab=await browser.newPage({viewport:{width:mobile?412:1560,height:mobile?892:980},deviceScaleFactor:mobile?2:1})
    await tab.route(/^https?:/,r=>r.abort())
    previous=mobile
   }
   if(!mobile)await tab.setViewportSize({width:1560,height:p.desktopSession?920:980})
   const raw=kit.frame(p,os,css)
   if(/\[object Object\]|undefined|NaN%/.test(raw))errors.push([os,p.id,'contents'])
   await tab.setContent(raw)
   const stats=await tab.evaluate(async()=>{
    await document.fonts.ready
    const W=window.innerWidth
    const bad=[]
    for (const e of [...document.querySelectorAll('body *:not(svg):not(path)')]) {
       if(e.closest('svg,.bear'))continue
       const z=e.getBoundingClientRect()
       if(z.width && (z.right>W+1||z.left< -1||(e.clientWidth&&e.scrollWidth>e.clientWidth+2&&!['inline','contents'].includes(getComputedStyle(e).display))))bad.push([e.tagName,String(e.className).slice(0,20),e.scrollWidth-e.clientWidth,e.textContent.substring(0,20)])
    }
    const t=document.body.innerText
    return {w:document.documentElement.scrollWidth,h:document.documentElement.scrollHeight,issues:bad.slice(0,8),wrong:/undefined|\[object Object\]|麒麟\s?V(?!10)/i.test(t) || (/\bUbuntu\b/i.test(t) && !t.includes("lab-deb"))}
   })
   if(stats.issues.length||stats.wrong)errors.push([os,p.id,stats])
   summary.push([os,p.id,stats.h])
   if(!process.env.DRY)await tab.screenshot({path:out+'/'+os+'/'+p.id+'.png',fullPage:true,animations:'disabled'})
   if(++finished%40===0)console.log(finished,'/',jobs.length,Math.round((Date.now()-start)/1000)+' s')
  }
  if(tab)await tab.close()
 }
 await Promise.all(Array.from({length:Math.min(5,jobs.length)},worker))
 fs.writeFileSync(out+'/validation.json',JSON.stringify({errors,summary}))
 console.log('done',finished,'warnings',errors.length,JSON.stringify(errors.slice(0,8)).slice(0,2300))
 console.log('Tallest',systems.map(os=>[os,summary.filter(r=>r[0]===os).sort((a,b)=>b[2]-a[2]).slice(0,4)]).flat(2))
 }finally{await browser.close()}
}
if(require.main===module)render().catch(e=>{console.error(e);process.exitCode=1})
module.exports={systems,out,pages,meta}
