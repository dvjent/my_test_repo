// Explicit opt-in only. Uses synthetic text and in-memory settings, never the live chat database.
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import {initTranslation,saveTranslation,translationStatus,translateIncoming} from '../translation.js';
if(process.argv[2]!=='--run' || !process.env.LIBRETRANSLATE_URL) throw Error('Set LIBRETRANSLATE_URL and pass --run');
const db=new DatabaseSync(':memory:');
db.exec('CREATE TABLE settings(name TEXT PRIMARY KEY,value TEXT)');
const targets=['en','es','fr','pt','de','hi'];
const phrases=['What time do you usually get home on Fridays?', '¿Qué te gusta hacer cuando tienes tiempo libre?', 'Tu préfères aller au cinéma ou regarder un film chez toi ?', 'Você costuma ouvir música enquanto trabalha?', 'Welche Stadt würdest du gerne einmal besuchen?', 'आपको किस तरह का संगीत सुनना पसंद है?'];
const greetings=['Hello','Hola','Bonjour','Olá','Hallo','नमस्ते'];
initTranslation(db);
if(!await saveTranslation(db,{enabled:true,targets,concurrency:2,rpm:60},()=>true)) throw Error('Check provider and models');
const enabled=translationStatus();
console.log('Provider test passed, RPM',enabled.rpm,'concurrency',enabled.concurrency);
async function stage(rate,mixed){
  const initial=translationStatus(),times=[],tasks=[];
  let errors=0,slow=0,peak=0,skips=0,changed=0;
  const start=performance.now();
  const total=rate*2;
  for(let i=0;i<total;i++){
    // Small margin for clock jitter at the rolling RPM boundary.
    await sleep(Math.max(0,start+i*(60000/rate+2)-performance.now()));
    if(errors || slow>=2 || translationStatus().waiting>=2) break;
    const kind=mixed?i%4:0;
    const j=mixed?Math.floor(i/4)*2+kind:i;
    const src=j%6;
    let target=targets[(src+1+Math.floor(j/6)%5)%6];
    let text=phrases[src]+' '+(j+1+1000*(rate-60)), writing='auto';
    if(kind===2){
      const k=Math.floor(i/4)%6;
      text=greetings[k];
      target=targets[(k+1)%6];
    }
    if(kind===3){
      const k=Math.floor(i/4)%6;
      text=phrases[k]+' '+i;
      target=writing=targets[k];
    }
    const t=performance.now();
    tasks.push(translateIncoming(text,target,new AbortController().signal,writing).then(r=>{
      const ms=Math.round(performance.now()-t);
      times.push(ms);
      if(ms>2000) slow++;
      if(r?.error || !r) errors++;
      else if(r.skip) skips++;
      else changed++;
    }));
    peak=Math.max(peak,translationStatus().active);
  }
  await Promise.all(tasks);
  const status=translationStatus();
  const diff=k=>status[k]-initial[k];
  times.sort((a,b)=>a-b);
  const p=f=>times[Math.ceil(times.length*f)-1];
  console.log(JSON.stringify({rate,mixed,seconds:Math.round((performance.now()-start)/1000),count:times.length,
    changed,skips,errors,slow,p50:p(.5),p95:p(.95),max:p(1),peak,requests:diff('requests'),hits:diff('hits'),
    bypassed:diff('bypassed'),merged:diff('merged'),queued:diff('queued'),limited:diff('limited'),failed:diff('failed')}));
  return times.length===total && !errors && slow<2;
}
for(const rate of [60,90,120]){
  if(rate!==60) await sleep(15000);
  if(!await stage(rate,rate!==60)){console.log('Stage stopped at safety threshold');process.exitCode=1;break}
}
