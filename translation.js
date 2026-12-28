// Server-only. No endpoint or credential is accepted from a chat or admin client.
const core='en es pt fr ar ru hi zh de tr'.split(' ');
const key=process.env.LIBRETRANSLATE_API_KEY;
delete process.env.LIBRETRANSLATE_API_KEY;
function endpoint(value){
  if(!value) return;
  try{
    const u=new URL(value);
    if(u.username||u.password||u.search||u.hash) return;
    if(u.protocol!=='https:' && !(u.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname))) return;
    return u.href.replace(/\/+$/,'');
  }catch{return;}
}
// Only the existing Omegle18 deployment uses the shared translator by default.
const site=process.env.ANNOUNCED_ADDRESS==='199.19.74.162' &&
  process.env.MODERATION_DB==='/data/moderation.sqlite';
const shared='https://mmtranslate.chattooi.com';
const base=endpoint(process.env.LIBRETRANSLATE_URL || (site && !key ? shared : undefined));
// Only exact, predefined phrases are retained. No free-form message history.
const phrases={
  en:['Hello','Hi','How are you?','Where are you from?','Thank you','Nice to meet you','Goodbye'],
  es:['Hola','¿Cómo estás?','¿De dónde eres?','Gracias','Mucho gusto','Adiós'],
  fr:['Bonjour','Comment ça va?','Tu viens d’où ?','Merci','Enchanté','Au revoir'],
  pt:['Olá','Como você está?','De onde você é?','Obrigado','Obrigada','Tchau'],
  de:['Hallo','Wie geht es dir?','Woher kommst du?','Danke','Auf Wiedersehen'],
  hi:['नमस्ते','आप कैसे हैं?','आप कहाँ से हैं?','धन्यवाद','अलविदा'],
  ru:['Привет','Как дела?','Спасибо','До свидания'],
  tr:['Merhaba','Nasılsın?','Teşekkürler','Güle güle'],
  ar:['مرحبا','كيف حالك؟','شكرا','مع السلامة'],
  zh:['你好','你好吗？','谢谢','再见']
};
const known=new Map();
for(const [code,list] of Object.entries(phrases)){
  for(const phrase of list) for(const variant of [phrase,phrase.toLowerCase(),phrase+'!']){
    known.set(variant,code);
  }
}
const cache=new Map(), jobs=new Map(), queue=[], active=new Set();
const stats={requests:0,failed:0,limited:0,hits:0,bypassed:0,merged:0,expired:0,queued:0,cancelled:0};
const latencies=[];
let settings={enabled:false,targets:core,rpm:60,concurrency:2};
let checkedAt=null,available=[],healthy=null,revision=0,probe,monitor,probeMs=null,lastFailure=null,lastSlow=null;
let recent=[],totalMs=0;
const slowMs=2000;
function schedule(){
  clearInterval(monitor);
  if(settings.enabled){
    monitor=setInterval(()=>testTranslation(),300000);
    monitor.unref();
  }
}
export function initTranslation(db){
  const row=db.prepare("SELECT value FROM settings WHERE name='translation'").get();
  if(row){
    const saved=JSON.parse(row.value);
    settings={...settings,...saved,enabled:Boolean(base && saved.enabled && saved.base===base)};
  }
  schedule();
  if(settings.enabled) void testTranslation();
}
// One-time release for the existing site. Never override an admin save,
// including a disable during a provider check or between retries.
export async function activateSix(db){
  if(!site || base!==shared || revision || db.prepare(
    "SELECT 1 FROM settings WHERE name='translationSixApplied'").get()) return false;
  const config={enabled:true,targets:['en','es','pt','fr','hi','de'],rpm:60,concurrency:2};
  for(const wait of [0,15000,60000]){
    if(wait) await new Promise(resolve=>setTimeout(resolve,wait));
    if(revision) return false;
    if(await saveTranslation(db,config,()=>revision===0)) return true;
    if(revision) return false;
  }
  console.warn('Translation activation deferred. Check LibreTranslate in admin.');
  return false;
}
export function readingLanguages(){
  return settings.enabled?settings.targets:[];
}
function prune(){
  recent=recent.filter(t=>t>Date.now()-60000);
}
export function translationStatus(){
  prune();
  const sorted=[...latencies].sort((a,b)=>a-b);
  return {configured:!!base,enabled:settings.enabled,targets:settings.targets,rpm:settings.rpm,
    concurrency:settings.concurrency,active:active.size,waiting:queue.length,used:recent.length,
    core,available,checkedAt,healthy,probeMs,lastFailure,lastSlow,...stats,
    stale:settings.enabled && checkedAt!==null && Date.now()-Date.parse(checkedAt)>600000,
    p95:sorted[Math.ceil(sorted.length*.95)-1]??null,
    averageMs:stats.requests?Math.round(totalMs/stats.requests):0};
}
async function request(path,options={}){
  const res=await fetch(base+path,{...options,redirect:'error',signal:options.signal||AbortSignal.timeout(5000)});
  if(!res.ok){await res.body?.cancel();throw Error('Translation unavailable')}
  return res.json();
}
function translate(text,target,signal,source='auto'){
  return request('/translate',{method:'POST',signal,headers:{'Content-Type':'application/json'},
    body:JSON.stringify({q:text,source,target,format:'text',...(key?{api_key:key}:{})})});
}
export function testTranslation(){
  if(!base) return Promise.resolve(false);
  if(probe) return probe.promise;
  const controller=new AbortController();
  probe={controller};
  probe.promise=check(controller.signal).finally(()=>{probe=null;drain()});
  return probe.promise;
}
async function check(signal){
  const started=Date.now();
  try{
    const rows=await request('/languages',{signal:AbortSignal.any([signal,AbortSignal.timeout(5000)])});
    available=core.filter(code=>rows.some(r=>r.code===code && Array.isArray(r.targets) &&
      (code==='en'?r.targets.some(c=>c!=='en' && core.includes(c)):
      r.targets.includes('en') && rows.some(e=>e.code==='en' && e.targets?.includes(code)))));
    const target=available.find(c=>c!=='en');
    if(!target) throw Error();
    // Reserve a slot during the probe so it cannot exceed the chat concurrency cap.
    while(active.size>=settings.concurrency){
      if(signal.aborted || Date.now()-started>5500) throw Error();
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    const q='Hello, how are you today?';
    const result=await translate(q,target,AbortSignal.any([signal,AbortSignal.timeout(5000)]));
    healthy=typeof result.translatedText==='string' && !!result.translatedText.trim() && result.translatedText!==q;
  }catch{
    if(signal.aborted) return false;
    healthy=false;
    available=[];
  }
  checkedAt=new Date().toISOString();
  probeMs=Date.now()-started;
  if(!healthy) lastFailure=checkedAt;
  if(probeMs>=slowMs) lastSlow=checkedAt;
  return healthy;
}
export async function saveTranslation(db,data,authorized){
  const {enabled,targets,rpm,concurrency=settings.concurrency}=data;
  if(typeof enabled!=='boolean'||!Array.isArray(targets)||!targets.length||
    targets.length>core.length||targets.some(c=>!core.includes(c))||
    !Number.isInteger(concurrency)||concurrency<1||concurrency>6||
    !Number.isInteger(rpm)||rpm<1||rpm>600) return false;
  const before=revision;
  if(enabled && (!base || !await testTranslation() || targets.some(c=>!available.includes(c)))) return false;
  if(before!==revision || !authorized()) return false;
  const next={enabled,targets:[...new Set(targets)],rpm,base,concurrency};
  db.prepare("INSERT OR REPLACE INTO settings VALUES('translation',?),('translationSixApplied','1')").run(JSON.stringify(next));
  settings=next;
  revision++;
  if(!enabled) probe?.controller.abort();
  cache.clear();
  for(const job of [...jobs.values()]) cancel(job);
  schedule();
  return true;
}

function finish(job,result){
  if(jobs.get(job.id)!==job) return;
  jobs.delete(job.id);
  clearTimeout(job.timer);
  const i=queue.indexOf(job);
  if(i>=0) queue.splice(i,1);
  for(const done of job.listeners) done(result);
  job.listeners.clear();
}
function cancel(job){
  job.control.abort();
  stats.cancelled++;
  finish(job,{error:true});
}
function subscribe(job,signal){
  return new Promise(resolve=>{
    const done=result=>{
      signal.removeEventListener('abort',abort);
      resolve(result);
    };
    const abort=()=>{
      job.listeners.delete(done);
      done(undefined);
      if(!job.listeners.size) cancel(job);
    };
    job.listeners.add(done);
    signal.addEventListener('abort',abort,{once:true});
  });
}
async function run(job){
  active.add(job);
  recent.push(Date.now());
  stats.requests++;
  const started=Date.now();
  const signal=AbortSignal.any([job.control.signal,AbortSignal.timeout(5000)]);
  try{
    const {translatedText,detectedLanguage}=await translate(job.text,job.target,signal,job.source);
    if(signal.aborted) throw Error();
    if(typeof translatedText!=='string'||!translatedText.trim()||translatedText.length>4000) throw Error();
    const skip=detectedLanguage?.language===job.target || translatedText===job.text;
    const result=skip?{skip:true}:{text:translatedText};
    if(job.cacheable && !skip) cache.set(job.id,result);
    finish(job,result);
  }catch{
    if(!job.control.signal.aborted){
      stats.failed++;
      lastFailure=new Date().toISOString();
    }
    finish(job,{error:true});
  }finally{
    const ms=Date.now()-started;
    if(ms>=slowMs) lastSlow=new Date().toISOString();
    totalMs+=ms;
    latencies.push(ms);
    if(latencies.length>100) latencies.shift();
    active.delete(job);
    drain();
  }
}
function drain(){
  prune();
  while(queue.length && active.size+Number(!!probe)<settings.concurrency){
    const job=queue.shift();
    clearTimeout(job.timer);
    if(recent.length>=settings.rpm){
      stats.limited++;
      finish(job,{error:true});
    }else void run(job);
  }
}
export async function translateIncoming(text,target,signal,writing='auto'){
  if(!readingLanguages().includes(target) || signal.aborted) return;
  if(!/\p{L}/u.test(text)||/^https?:\/\/\S+$/i.test(text)) return {skip:true};
  const phrase=known.get(text);
  // Never infer a sender's language from geography or the recipient's settings.
  const source=readingLanguages().includes(writing)?writing:phrase||'auto';
  if(source===target){
    stats.bypassed++;
    return {skip:true};
  }
  const id=JSON.stringify([source,target,text]);
  if(cache.has(id)){
    stats.hits++;
    return cache.get(id);
  }
  const existing=jobs.get(id);
  if(existing && existing.listeners.size<64){
    stats.merged++;
    return subscribe(existing,signal);
  }
  prune();
  if(existing || queue.length>=12 || recent.length>=settings.rpm){
    stats.limited++;
    return {error:true};
  }
  const job={id,text,target,source,cacheable:phrase===source,control:new AbortController(),listeners:new Set()};
  const promise=subscribe(job,signal);
  jobs.set(id,job);
  queue.push(job);
  job.timer=setTimeout(()=>{
    stats.expired++;
    finish(job,{error:true});
  },2000);
  drain();
  if(queue.includes(job)) stats.queued++;
  return promise;
}
