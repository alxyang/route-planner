const {chromium}=require('playwright'),A=require('assert'),http=require('http'),fs=require('fs');
const [name,w,h,scheme]=process.argv.slice(2);
(async()=>{const srv=http.createServer((q,r)=>{const f=require('path').join(__dirname,'..',q.url=='/'?'index.html':q.url);if(!fs.existsSync(f)){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':{html:'text/html',js:'text/javascript',css:'text/css',json:'application/json',png:'image/png'}[f.split('.').pop()]});r.end(fs.readFileSync(f))}).listen(0);
const b=await chromium.launch(process.env.HTTPS_PROXY?{proxy:{server:process.env.HTTPS_PROXY,bypass:'localhost,127.0.0.1'}}:{});
const p=await b.newPage({viewport:{width:+w,height:+h},colorScheme:scheme});p.setDefaultTimeout(8000);const er=[];p.on('pageerror',e=>er.push(e.message));p.on('console',m=>m.type()=='error'&&er.push(m.text()));
await p.goto(`http://localhost:${srv.address().port}/`);await p.waitForSelector('#list .stop');await p.waitForTimeout(1200);
await p.screenshot({path:require('os').tmpdir()+'/'+name+'-1.png'});
A.equal(await p.locator('#list .stop').count(),25);A.equal(await p.locator('.pin').count(),25);
A(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow');
// tick two, change leaving time
await p.locator('[data-done]').nth(0).click();await p.locator('[data-done]').nth(1).click();A.equal(await p.locator('li.done').count(),2);
await p.fill('#d-at','13:00');await p.locator('#d-at').blur();const t=await p.locator('.tm').nth(2).textContent();A(t>='13:0','replan '+t);
// edit hours so a shop closes early: it must move ahead
await p.locator('#tab-1').click();await p.locator('#list button',{hasText:'FRAGILE'}).click();await p.fill('#e-close','11:00');await p.locator('#e-close').blur();
A.equal(await p.locator('li.late').count(),0);const i=await p.locator('#list .nm').allTextContents();A(i.indexOf('FRAGILE')<8,'early close moved '+i.indexOf('FRAGILE'));
await p.screenshot({path:require('os').tmpdir()+'/'+name+'-2.png'});
await p.locator('[data-act=down]').click();A.equal(await p.locator('#b-opt').count(),1);await p.locator('#btn-undo').click();A.equal(await p.locator('#b-opt').count(),0);
const links=await p.locator('#maps a').evaluateAll(a=>a.map(x=>x.href));A(links.length>=5&&links.every(l=>(l.match(/%7C/g)||[]).length<=2));
// persistence
await p.reload();await p.waitForSelector('#list .stop');A.equal(await p.locator('li.done').count(),2);
// import with an unknown shop, then place it by coordinates; markup must stay text
await p.locator('#btn-import').click();await p.fill('#txt','Day 1\nRue Miche 9B Phung Khac Khoan\n<img src=x onerror=alert(1)> shop, 5 Road closes 7');await p.locator('button[value=replace]').click();
A.equal(await p.locator('#lost .stop').count(),1);A.equal(await p.locator('#side img').count(),0);
await p.locator('#lost [data-open]').click();await p.fill('#e-pos','10.78, 106.69');await p.locator('#e-pos').blur();A.equal(await p.locator('#lost .stop').count(),0);A.equal(await p.locator('#list .stop').count(),2);
A(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow2');
if(process.env.LIVE){await p.waitForFunction(()=>localStorage.getItem('route-planner-v1-roads'),null,{timeout:15000});
await p.locator('#btn-import').click();await p.fill('#txt','Tower, 1 Example\nBen Thanh Market');await p.locator('button[value=add]').click();await p.locator('#b-find').click();
await p.waitForFunction(()=>/Placed|answering/.test(document.querySelector('#msg').textContent),null,{timeout:20000});console.log(await p.locator('#msg').textContent());A(await p.locator('.leaflet-tile-loaded').count()>3,'tiles')}
console.log(name,'passed; errors:',er);await b.close();srv.close()})().catch(e=>{console.error(name,e.message);process.exit(1)});
