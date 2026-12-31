// Copies new deals into the site and re-renders them into index.html (so Google and AI bots see them without JavaScript).
// usage: node tools/sync.js <data.json> <promos-state.json>   (run from the repository root; prints NO CHANGE, or CHANGED and a ready Hebrew MESSAGE)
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
  // what the site gained and lost since the last publish: compares every deal that was active then with every deal active now
  const last=(before.match(/<!--synced:(\d{4}-\d\d-\d\d)-->/)||[])[1];if(!last)fail('the last sync date is missing from index.html');
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem'}).format(new Date());
  const all=d=>new Map([...d.deals.map(x=>['id:'+x.id,x]),...d.nov.map(x=>['nov:'+x.id,x])]);
  const live=(m,day)=>new Set([...m.keys()].filter(k=>!m.get(k).until||m.get(k).until>=day));
  const o=all(cur),n=all(next),was=live(o,last),now=live(n,today),dm=s=>s.split('-').reverse().slice(0,2).map(Number).join('.');
  const line=x=>`• ${x.n||x.name}${x.until?` (עד ${dm(x.until)})`:''}`,full=x=>[line(x),x.note||x.cartNote,x.link].filter(Boolean).join('\n')+'\n',L={added:[],updated:[],expired:[],removed:[]};
  for(const k of now){if(!was.has(k))L.added.push(full(n.get(k)));else if(JSON.stringify(o.get(k))!==JSON.stringify(n.get(k)))L.updated.push(full(n.get(k)))}
  for(const k of was)if(!now.has(k)){const x=o.get(k);L[n.has(k)?'expired':'removed'].push(line(n.get(k)||x))}
  const T={added:'➕ עלו לאתר',updated:'✏️ עודכנו',expired:'⌛ ירדו כי פג התוקף',removed:'➖ ירדו כי הוסרו מהרשימה'},keys=Object.keys(T).filter(k=>L[k].length);
  if(!dataChanged&&h===before&&!keys.length)return console.log('NO CHANGE');
  h=h.replace(/<!--synced:[^>]*-->/,`<!--synced:${today}-->`);
  fs.writeFileSync(F('index.html'),h);if(dataChanged)fs.writeFileSync(F('data.json'),data);
  console.log('CHANGED',JSON.stringify({dataChanged,cards:r.cards,...Object.fromEntries(Object.keys(T).map(k=>[k,L[k].length]))}));
  if(keys.length)console.log('MESSAGE\n🌐 עדכון האתר\n\n'+keys.map(k=>`${T[k]} (${L[k].length})\n${L[k].join('\n').trimEnd()}`).join('\n\n')+`\n\nבאתר עכשיו: ${now.size} דילים ומבצעים\nhttps://tips-by-michaela.com/\nEND MESSAGE`);
})().catch(e=>fail(e.message));
