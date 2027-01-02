import {measure,adaptiveVideo} from './quality.js';
// Keep candidate details in the browser. Report only route labels and numeric measurements.
function selectedPairs(stats){
  const rows=[...stats.values()];
  const selected=rows.filter(r=>r.type==='transport' && r.selectedCandidatePairId)
    .map(r=>stats.get(r.selectedCandidatePairId)).filter(Boolean);
  const nominated=rows.filter(r=>r.type==='candidate-pair' && r.nominated && r.state==='succeeded');
  return selected.length?selected:nominated.length===1?nominated:[];
}
export function summarize(stats){
  const rows=[...stats.values()],pairs=selectedPairs(stats);
  const types=pairs.flatMap(p=>[p.localCandidateId,p.remoteCandidateId].map(id=>stats.get(id)?.candidateType));
  const route=types.includes('relay')?'turn':types.length && types.every(t=>['host','srflx','prflx'].includes(t))?'direct':'unknown';
  const bytes=rows.reduce((n,r)=>r.type==='outbound-rtp'?n+(r.bytesSent||0):n,0);
  return {route,bytes};
}

export function videoDetails(stats){
  let protocol=null,codec=null,videoBytes=0;
  for(const pair of selectedPairs(stats)){
    const local=stats.get(pair.localCandidateId);
    if(local?.candidateType==='relay') protocol=local.relayProtocol?.toUpperCase()??null;
  }
  for(const row of stats.values()){
    if(row.type!=='outbound-rtp' || (row.kind||row.mediaType)!=='video') continue;
    const name=stats.get(row.codecId)?.mimeType?.split('/')[1]?.toUpperCase();
    if(['RTX','RED','ULPFEC','FLEXFEC-03'].includes(name)) continue;
    codec=name??codec;
    videoBytes+=row.bytesSent||0;
  }
  return {protocol,codec,videoBytes};
}
function pathLabel(stats){
  const pair=selectedPairs(stats)[0],local=stats.get(pair?.localCandidateId);
  if(!local) return null;
  return local.candidateType==='relay'?('TURN '+(local.relayProtocol||'').toUpperCase()).trim():
    local.protocol?.toUpperCase();
}
export function receiveDetails(stats){
  const video=[...stats.values()].filter(r=>r.type==='inbound-rtp' && (r.kind||r.mediaType)==='video')
    .sort((a,b)=>(b.framesDecoded||0)-(a.framesDecoded||0))[0];
  if(!video) return {};
  return {width:video.frameWidth,height:video.frameHeight,fps:video.framesPerSecond,
    jitter:Number.isFinite(video.jitter)?Math.round(video.jitter*1000):null,freezes:video.freezeCount};
}
export function sampleCall(call,report,restart,remote){
  // Recheck relay/TCP legs after a network change. Failed links have their own recovery timer.
  let changed=0,lastRestart=-Infinity;
  const connection=navigator.connection;
  const network=()=>{changed=performance.now()+2000};
  if(!call.pc){
    connection?.addEventListener?.('change',network);
    window.addEventListener('online',network);
  }
  let adapt=adaptiveVideo(),source;
  let counters;
  let previous,timer,stopped=false;
  async function poll(){
    try{
      const transports=call.pc?[call.pc]:[call.send,call.recv];
      if(source!==transports[0]){
        source=transports[0];
        previous=counters=undefined;
        adapt=adaptiveVideo();
      }
      const reports=await Promise.all(transports.map(t=>t.getStats()));
      if(call.pc && source!==call.pc){
        if(!stopped) timer=setTimeout(poll,0);
        return;
      }
      const samples=reports.map(summarize);
      if(stopped) return;
      const route=samples.some(s=>s.route==='turn')?'turn':samples.every(s=>s.route==='direct')?'direct':'unknown';
      const now=performance.now(),bytes=samples[0].bytes;
      const ms=previous?Math.round(now-previous.now):0;
      const delta=previous?bytes-previous.bytes:0;
      const path=previous && previous.route!==route?'unknown':route;
      const quality=measure(reports,counters,call.outputs.video?.rtpParameters?.encodings?.length>1);
      const {rxBytes,rtt,loss}=quality;
      const {codec,protocol,videoBytes}=videoDetails(reports[0]);
      const paths=reports.map(pathLabel);
      const extra=call.routing?{...call.routing.sample(route),protocol}:
        {...receiveDetails(reports[1]),up:paths[0],down:paths[1]};
      const playback=!call.pc && remote?.getVideoPlaybackQuality?.();
      const frames=playback?playback.totalVideoFrames-playback.droppedVideoFrames:null;
      if(!call.pc && remote?.videoWidth){
        extra.width=remote.videoWidth;
        extra.height=remote.videoHeight;
        if(frames!=null && previous?.frames!=null && ms>0)
          extra.fps=Math.max(0,Math.round(1000*(frames-previous.frames)/ms));
        else if(!ms) extra.fps=null;
      }
      extra.codec=codec;
      extra.videoKbps=ms>0?Math.round(8*(videoBytes-previous.videoBytes)/ms):null;
      if(changed && now>=changed && now-lastRestart>30000){
        changed=0;
        for(const [i,dir] of ['send','recv'].entries()){
          if(paths[i] && paths[i]!=='UDP' && call[dir].connectionState==='connected'){
            lastRestart=now;
            restart(dir).catch(()=>{});
          }
        }
      }
      report({...extra,route,path,ms,bytes:delta,rx:previous?rxBytes-previous.rxBytes:null,rtt,loss});
      previous={now,bytes,route,rxBytes,videoBytes,frames};
      counters=quality.counters;
      await adapt(call.outputs.video,quality.send);
    }catch{ /* Retry the next sample after a transient stats failure. */ }
    if(!stopped) timer=setTimeout(poll,5000);
  }
  poll();
  return ()=>{
    stopped=true;
    clearTimeout(timer);
    connection?.removeEventListener?.('change',network);
    window.removeEventListener('online',network);
  };
}
