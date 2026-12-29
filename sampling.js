import {measure,adaptiveVideo} from './quality.js';
// Keep candidate details in the browser. Only report selected paths and RTP deltas.
export function summarize(stats){
  const rows=[...stats.values()];
  const selected=rows.filter(r=>r.type==='transport' && r.selectedCandidatePairId)
    .map(r=>stats.get(r.selectedCandidatePairId)).filter(Boolean);
  const nominated=rows.filter(r=>r.type==='candidate-pair' && r.nominated && r.state==='succeeded');
  const pairs=selected.length?selected:nominated.length===1?nominated:[];
  const types=pairs.flatMap(p=>[p.localCandidateId,p.remoteCandidateId].map(id=>stats.get(id)?.candidateType));
  const route=types.includes('relay')?'turn':types.length && types.every(t=>['host','srflx','prflx'].includes(t))?'direct':'unknown';
  const bytes=rows.reduce((n,r)=>r.type==='outbound-rtp'?n+(r.bytesSent||0):n,0);
  return {route,bytes};
}

export function sampleCall(call,report,show){
  const adapt=adaptiveVideo();
  let counters;
  let previous,timer,stopped=false;
  async function poll(){
    try{
      const transports=call.pc?[call.pc]:[call.send,call.recv];
      const reports=await Promise.all(transports.map(t=>t.getStats()));
      const samples=reports.map(summarize);
      if(stopped) return;
      const route=samples.some(s=>s.route==='turn')?'turn':samples.every(s=>s.route==='direct')?'direct':'unknown';
      const now=performance.now(),bytes=samples[0].bytes;
      const ms=previous?Math.round(now-previous.now):0;
      const delta=previous?bytes-previous.bytes:0;
      const path=previous && previous.route!==route?'unknown':route;
      report({route,path,ms,bytes:delta});
      previous={now,bytes,route};
      const quality=measure(reports,counters);
      counters=quality.counters;
      show(quality.level);
      await adapt(call.outputs.video,quality.send);
    }catch{if(!stopped) show(0)}
    if(!stopped) timer=setTimeout(poll,5000);
  }
  poll();
  return ()=>{stopped=true;clearTimeout(timer)};
}
