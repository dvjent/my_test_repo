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
const base=endpoint(process.env.LIBRETRANSLATE_URL);
const pending=new Set();
const stats={requests:0,failed:0,limited:0,totalMs:0};
let checkedAt=null,available=[],healthy=null,revision=0;
let settings={enabled:false,targets:core,rpm:60};
let recent=[];
export function initTranslation(db){
  const row=db.prepare("SELECT value FROM settings WHERE name='translation'").get();
  if(row){
    const saved=JSON.parse(row.value);
    settings={...saved,enabled:Boolean(base && saved.enabled && saved.base===base)};
  }
}
export function readingLanguages(){
  return settings.enabled?settings.targets:[];
}
export function translationStatus(){
  return {configured:!!base,enabled:settings.enabled,targets:settings.targets,rpm:settings.rpm,
    core,available,checkedAt,healthy,requests:stats.requests,failed:stats.failed,limited:stats.limited,
    averageMs:stats.requests?Math.round(stats.totalMs/stats.requests):0};
}
async function request(path,options={}){
  const res=await fetch(base+path,{...options,redirect:'error',signal:options.signal||AbortSignal.timeout(5000)});
  if(!res.ok){await res.body?.cancel();throw Error('Translation unavailable')}
  return res.json();
}
function translate(text,target,signal){
  return request('/translate',{method:'POST',signal,headers:{'Content-Type':'application/json'},
    body:JSON.stringify({q:text,source:'auto',target,format:'text',...(key?{api_key:key}:{})})});
}
export async function testTranslation(){
  if(!base) return false;
  try{
    const rows=await request('/languages');
    available=core.filter(code=>rows.some(r=>r.code===code && Array.isArray(r.targets) &&
      (code==='en'?r.targets.some(c=>c!=='en' && core.includes(c)):
      r.targets.includes('en') && rows.some(e=>e.code==='en' && e.targets?.includes(code)))));
    const target=available.find(c=>c!=='en');
    if(!target) throw Error();
    const result=await translate('Hello, how are you today?',target);
    healthy=typeof result.translatedText==='string' && !!result.translatedText.trim();
  }catch{healthy=false;available=[]}
  checkedAt=new Date().toISOString();
  return healthy;
}
export async function saveTranslation(db,data,authorized){
  const {enabled,targets,rpm}=data;
  if(typeof enabled!=='boolean'||!Array.isArray(targets)||!targets.length||
    targets.length>core.length||targets.some(c=>!core.includes(c))||
    !Number.isInteger(rpm)||rpm<1||rpm>600) return false;
  const before=revision;
  if(enabled && (!base || !await testTranslation() || targets.some(c=>!available.includes(c)))) return false;
  if(before!==revision || !authorized()) return false;
  const next={enabled,targets:[...new Set(targets)],rpm,base};
  db.prepare("INSERT OR REPLACE INTO settings VALUES('translation',?)").run(JSON.stringify(next));
  settings=next;
  revision++;
  for(const controller of pending) controller.abort();
  return true;
}
export async function translateIncoming(text,target,matchSignal){
  if(!readingLanguages().includes(target) || matchSignal.aborted) return;
  if(!/\p{L}/u.test(text)||/^https?:\/\/\S+$/i.test(text)) return {skip:true};
  const started=Date.now();
  recent=recent.filter(t=>t>started-60000);
  if(recent.length>=settings.rpm || pending.size>=6){
    stats.limited++;
    return {error:true};
  }
  const control=new AbortController();
  const signal=AbortSignal.any([control.signal,matchSignal,AbortSignal.timeout(5000)]);
  recent.push(started);
  pending.add(control);
  try{
    const {translatedText,detectedLanguage}=await translate(text,target,signal);
    if(typeof translatedText!=='string'||!translatedText.trim()||translatedText.length>4000) throw Error();
    if(detectedLanguage?.language===target || translatedText===text) return {skip:true};
    return {text:translatedText};
  }catch{
    if(!control.signal.aborted && !matchSignal.aborted) stats.failed++;
    return {error:true};
  }finally{
    pending.delete(control);
    stats.requests++;
    stats.totalMs+=Date.now()-started;
  }
}
