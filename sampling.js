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
export function frameRate(native,counts,last,ms){
  if(Number.isFinite(native) && native>0) return Math.round(native);
  if(!(ms>0) || !last) return null;
  let known=false;
  for(const key of ['decoded','presented','played']){
    if(!Number.isFinite(counts[key]) || !Number.isFinite(last[key])) continue;
    const delta=counts[key]-last[key];
    if(delta>0) return Math.round(1000*delta/ms);
    if(delta===0 && counts[key]>0) known=true;
  }
  return known?0:null;
}

function availability(stats,key){
  const bps=selectedPairs(stats)[0]?.[key];
  return Number.isFinite(bps)?Math.round(bps/1000):null;
}
function outgoing(stats,previous,ms){
  const rows=[...stats.values()].filter(r=>r.type==='outbound-rtp' && (r.kind||r.mediaType)==='video' &&
    !/\/(rtx|red|ulpfec|flexfec)/i.test(stats.get(r.codecId)?.mimeType||''));
  const encoded=new Map(rows.map(r=>[r.id,r.framesEncoded]));
  const measured=rows.map(r=>({r,fps:frameRate(r.framesPerSecond,{decoded:r.framesEncoded},
    {decoded:previous?.get(r.id)},ms)}));
  const live=measured.filter(({r,fps})=>r.active!==false && fps>0);
  const active=(live.length?live:measured.filter(({r})=>r.active!==false))
    .sort((a,b)=>(b.r.frameWidth||0)-(a.r.frameWidth||0))[0];
  const reason=['cpu','bandwidth','other','none'].find(value=>rows.some(r=>r.qualityLimitationReason===value));
  return {encoded,info:{sendingNow:live.length||null,txW:active?.r.frameWidth,txH:active?.r.frameHeight,txFps:active?.fps,reason}};
}
export function receiveDetails(stats){
  const video=[...stats.values()].filter(r=>r.type==='inbound-rtp' && (r.kind||r.mediaType)==='video')
    .sort((a,b)=>(b.framesDecoded||0)-(a.framesDecoded||0))[0];
  if(!video) return {};
  return {decoder:video.decoderImplementation?.slice(0,64),
    frozen:Number.isFinite(video.totalFreezesDuration)?Math.round(video.totalFreezesDuration*10)/10:null,
    dropped:video.framesDropped,pauses:video.pauseCount,decoded:video.framesDecoded,width:video.frameWidth,height:video.frameHeight,fps:video.framesPerSecond,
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
  let callback,presented;
  function countFrame(){
    presented=(presented??0)+1;
    if(!stopped) callback=remote.requestVideoFrameCallback(countFrame);
  }
  if(!call.pc && remote?.requestVideoFrameCallback) callback=remote.requestVideoFrameCallback(countFrame);
  let adapt,source;
  let counters;
  let previous,timer,stopped=false;
  async function poll(){
    try{
      const transports=call.pc?[call.pc]:[call.send,call.recv];
      if(source!==transports[0]){
        source=transports[0];
        previous=counters=undefined;
        adapt=adaptiveVideo(call.policy);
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
      const quality=measure(reports,counters,!call.pc);
      const {rxBytes,rtt,loss}=quality;
      const {codec,protocol,videoBytes}=videoDetails(reports[0]);
      const paths=reports.map(pathLabel);
      const extra=call.routing?{...call.routing.sample(route),protocol}:
        {...receiveDetails(reports[1]),up:paths[0],down:paths[1]};
      let frames,encoded;
      if(!call.pc){
        const playback=remote?.getVideoPlaybackQuality?.();
        frames={decoded:extra.decoded,presented,played:playback?.totalVideoFrames-playback?.droppedVideoFrames};
        delete extra.decoded;
        extra.background=document.hidden;
        extra.paused=remote?.paused;
        extra.fps=frameRate(extra.fps,frames,previous?.frames,ms);
        if(remote?.videoWidth){
          extra.width=remote.videoWidth;
          extra.height=remote.videoHeight;
        }
        const tx=outgoing(reports[0],previous?.encoded,ms);
        encoded=tx.encoded;
        const camera=call.outputs.video?.track?.getSettings()||{};
        Object.assign(extra,tx.info,{upload:availability(reports[0],'availableOutgoingBitrate'),
          download:availability(reports[1],'availableIncomingBitrate'),target:call.policy.target,
          fallback:call.policy.fallback,captureW:camera.width,captureH:camera.height,
          captureFps:camera.frameRate==null?null:Math.round(camera.frameRate)});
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
      previous={now,bytes,route,rxBytes,videoBytes,frames,encoded};
      counters=quality.counters;
      await adapt(call.outputs.video,quality.send);
    }catch{ /* Retry the next sample after a transient stats failure. */ }
    if(!stopped) timer=setTimeout(poll,call.pc?5000:2000);
  }
  poll();
  return ()=>{
    stopped=true;
    clearTimeout(timer);
    if(callback!=null) remote.cancelVideoFrameCallback?.(callback);
    connection?.removeEventListener?.('change',network);
    window.removeEventListener('online',network);
  };
}
