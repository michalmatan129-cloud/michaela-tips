// Copies new deals into the site and re-renders them into index.html (so Google and AI bots see them without JavaScript).
// usage: node tools/sync.js <data.json> <promos-state.json>   (run from the repository root; prints CHANGED or NO CHANGE)
const {chromium}=require('playwright'),fs=require('fs'),http=require('http'),path=require('path');
const root=path.resolve(__dirname,'..'),F=n=>path.join(root,n),fail=m=>{console.error('STOP: '+m);process.exit(1)};
const next=JSON.parse(fs.readFileSync(process.argv[2],'utf8')),cur=JSON.parse(fs.readFileSync(F('data.json'),'utf8'));
const promos=JSON.parse(fs.readFileSync(process.argv[3],'utf8')).updated;
if(!/^\d{4}-\d\d-\d\d$/.test(promos||''))fail('promos date missing');
// safety checks: nothing is published if one of them fails
for(const k of ['deals','nov','guides']){
  if(!Array.isArray(next[k])||!next[k].length)fail(k+' is empty');
  if(next[k].length<cur[k].length*(k==='nov'?0.3:0.8))fail(`${k} dropped from ${cur[k].length} to ${next[k].length}`);
  const ids=next[k].map(x=>x.id);if(ids.some(i=>!i)||new Set(ids).size!==ids.length)fail(k+' has a missing or repeated id');
}
if(next.wa!==cur.wa)fail('the WhatsApp link changed');
for(const x of [...next.deals,...next.nov])if(!/^https:\/\//.test(x.link||''))fail('bad link in '+x.id);
const raw=JSON.stringify(next);
if(/sendgrid|<script|javascript:/i.test(raw))fail('a link or text that must not be on the site');
if(/[\w.+-]+@[\w-]+\.[\w.]+/.test(raw))fail('an email address in the data');
const extra=Object.keys(next).filter(k=>!['deals','nov','guides','wa'].includes(k));if(extra.length)fail('unknown fields: '+extra);
const dataChanged=raw!==JSON.stringify(cur);
const before=fs.readFileSync(F('index.html'),'utf8');let h=before;
const rep=(re,to)=>{const n=(h.match(new RegExp(re.source,re.flags+'g'))||[]).length;if(n!==1)fail(`${re} found ${n} times`);h=h.replace(re,(...a)=>typeof to==='function'?to(...a):to)};
rep(/const PROMO_DATE='[^']*'/,`const PROMO_DATE='${promos}'`);
if(dataChanged){
  const d=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem'}).format(new Date()),[y,m,dd]=d.split('-');
  rep(/<time datetime="[^"]*">[^<]*<\/time>/,`<time datetime="${d}">${+dd}.${+m}.${y}</time>`);
  rep(/"dateModified":"[^"]*"/,`"dateModified":"${d}"`);
}
const clean=h.replace(/<main id="main">[\s\S]*?<\/main>/,'<main id="main"></main>');
const data=dataChanged?fs.readFileSync(process.argv[2]):fs.readFileSync(F('data.json'));
(async()=>{
  const srv=http.createServer((q,r)=>{const p=q.url.split('?')[0];
    if(p==='/'){r.setHeader('content-type','text/html; charset=utf-8');r.end(clean)}
    else if(p==='/data.json'){r.setHeader('content-type','application/json');r.end(data)}
    else{r.statusCode=404;r.end()}}).listen(0);
  await new Promise(r=>srv.on('listening',r));
  const b=await chromium.launch(),p=await b.newPage({viewport:{width:1200,height:900},timezoneId:'Asia/Jerusalem'}),errs=[];
  p.on('pageerror',e=>errs.push(e.message));
  const gif=Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==','base64');
  await p.route(u=>u.hostname!=='localhost',r=>r.request().resourceType()==='image'?r.fulfill({contentType:'image/gif',body:gif}):r.abort());
  await p.goto(`http://localhost:${srv.address().port}/`,{waitUntil:'domcontentloaded'});
  await p.waitForSelector('#main .card',{timeout:20000});
  const r=await p.evaluate(()=>({main:document.querySelector('#main').innerHTML,chips:document.querySelector('#chips').innerHTML,status:document.querySelector('#status').innerHTML,cards:document.querySelectorAll('#main .card').length}));
  await b.close();srv.close();
  if(errs.length)fail('page error: '+errs[0]);
  if(r.cards<20)fail('only '+r.cards+' cards were rendered');
  rep(/<main id="main">[\s\S]*?<\/main>/,`<main id="main">${r.main}</main>`);
  rep(/(<nav class="chips" id="chips"[^>]*>)[\s\S]*?<\/nav>/,(_,a)=>a+r.chips+'</nav>');
  rep(/<div class="status" id="status">[\s\S]*?<\/div>/,`<div class="status" id="status">${r.status}</div>`);
  if(!dataChanged&&h===before)return console.log('NO CHANGE');
  fs.writeFileSync(F('index.html'),h);if(dataChanged)fs.writeFileSync(F('data.json'),data);
  const names=k=>{const old=new Map(cur[k].map(x=>[x.id,JSON.stringify(x)])),nw=new Set(next[k].map(x=>x.id)),n=x=>x.n||x.name||x.id;
    return {added:next[k].filter(x=>!old.has(x.id)).map(n),updated:next[k].filter(x=>old.has(x.id)&&old.get(x.id)!==JSON.stringify(x)).map(n),removed:cur[k].filter(x=>!nw.has(x.id)).map(n)}};
  console.log('CHANGED',JSON.stringify({dataChanged,cards:r.cards,deals:names('deals'),nov:names('nov')},null,1));
})().catch(e=>fail(e.message));
