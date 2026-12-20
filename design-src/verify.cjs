const {out,systems,pages}=require('./render.cjs')
const {chromium}=require('playwright')
const {pathToFileURL}=require('url')
const fs=require('fs')
const assert=require('assert/strict')
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,headless:true,args:['--disable-background-networking']})
 try{
 const page=await b.newPage({viewport:{width:1430,height:920}})
 const errors=[]
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
 page.on('console',e=>{if(e.type()==='error'){errors.push(e.text());console.error(e.text())}})
 await page.route(/^https?:/,r=>r.abort())
 await page.goto(pathToFileURL(out+'/index.html').href)
 await page.waitForSelector('#screen[src]',{timeout:4500})
 await page.evaluate(()=>document.querySelector('#screen').decode())
 console.log('Home',await page.locator('#name').textContent(),await page.locator('#screen').boundingBox())
 await page.screenshot({path:out+'/gallery-check.png'})
 await page.getByRole('button',{name:'Windows'}).click()
 await page.fill('#q','抓包')
 await page.click('#pJ13',{timeout:2500})
 assert.equal(await page.locator('#screen').getAttribute('src'),'Windows/J13.png')
 await page.fill('#q','')
 await page.getByRole('button',{name:'Android'}).click()
 await page.keyboard.press('ArrowRight')
 await page.evaluate(()=>document.querySelector('#screen').decode())
 assert.equal(await page.locator('#screen').getAttribute('src'),'Android/J14.png')
 await page.click('#size')
 await page.click('#size')
 await page.selectOption('#phase',{label:'预研'})
 await page.evaluate(()=>document.querySelector('#screen').decode())
 console.log('Research',await page.locator('#total').textContent())
 assert.equal(await page.locator('#badge').textContent(),'预研')
 await page.setViewportSize({width:390,height:844})
 await page.goto(pathToFileURL(out+'/index.html').href+'?view=phone#Android/B13')
 await page.waitForSelector('#screen[src]',{timeout:5000})
 await page.evaluate(()=>document.querySelector('#screen').decode())
 console.log('phone',await page.locator('#screen').boundingBox())
 const overflow=await page.evaluate(()=>document.body.scrollWidth-innerWidth)
 console.log({overflow})
 await page.screenshot({path:out+'/phone-check.png'})
 const sizes={}
 for (const os of systems) {
  const list=pages(os).map(x=>os+'/'+x.id+'.png')
  const dims=await page.evaluate(async links=>{
    const arr=[]
    for(let i=0;i<links.length;i+=5){
     arr.push(...await Promise.all(links.slice(i,i+5).map(async a=>{
       const im=new Image();im.src=a;await im.decode();return [im.naturalWidth,im.naturalHeight]
     })))
    }
    return arr
  },list)
  sizes[os]=[list.length,Math.min(...dims.map(v=>v[1])),Math.max(...dims.map(v=>v[1]))]
  assert(dims.every(v=>v[0]===(os==='Android'?824:1560)))
 }
 console.log('Verified PNG dimensions',sizes,'Errors',errors.length)
 assert.equal(errors.length,0)
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
