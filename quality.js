// Separate receive quality from send pressure:
// packet loss on the incoming stream shouldn't throttle the local camera.
function grade(loss,rtt,jitter){
  if(loss>=.1 || rtt>=.8 || jitter>=.1) return 1;
  if(loss>=.05 || rtt>=.45 || jitter>=.06) return 2;
  if(loss>=.02 || rtt>=.25 || jitter>=.03) return 3;
  return 4;
}

export function measure(reports,previous,simulcast=false){
  let level=4,send=4,measured=false;
  let rxBytes=0,packets=0,drops=0,rtt=null;
  const counters=new Map();
  reports.forEach((stats,index)=>{
    const rows=[...stats.values()];
    const selected=rows.filter(r=>r.type==='transport' && r.selectedCandidatePairId).map(r=>r.selectedCandidatePairId);
    for(const r of rows){
      if(r.type==='candidate-pair' && (selected.length?selected.includes(r.id):r.nominated && r.state==='succeeded')){
        if(Number.isFinite(r.currentRoundTripTime)){
          measured=true;
          rtt=Math.max(rtt??0,Math.round(1000*r.currentRoundTripTime));
          const score=grade(0,r.currentRoundTripTime,0);
          level=Math.min(level,score);
          if(!index) send=Math.min(send,score);
        }
        const bps=r.availableOutgoingBitrate;
        // Simulcast BWE can track the active layer's cap. Leave allocation to
        // WebRTC so a low estimate alone cannot permanently suppress higher layers.
        if(!index && !simulcast && bps>0){
          measured=true;
          const score=bps<300000?1:bps<600000?2:bps<1100000?3:4;
          send=Math.min(send,score);
          level=Math.min(level,score);
        }
      }else if(r.type==='inbound-rtp'){
        rxBytes+=r.bytesReceived||0;
        const key=index+':'+r.id;
        counters.set(key,{received:r.packetsReceived,lost:r.packetsLost});
        const last=previous?.get(key);
        const received=r.packetsReceived-last?.received;
        const lost=Math.max(0,(r.packetsLost-last?.lost)||0);
        if(received>=0 && Number.isFinite(r.packetsLost) && Number.isFinite(last?.lost)){
          packets+=received+lost;
          drops+=lost;
        }
        if(received>=0 && received+lost>=10){
          measured=true;
          level=Math.min(level,grade(lost/(received+lost),0,r.jitter));
        }
      }else if(r.type==='remote-inbound-rtp' && (Number.isFinite(r.fractionLost)||Number.isFinite(r.roundTripTime))){
        measured=true;
        if(simulcast && r.id && Number.isFinite(r.timestamp)){
          const key='feedback:'+index+':'+r.id;
          counters.set(key,r.timestamp);
          if(previous?.get(key)===r.timestamp) continue;
        }
        send=Math.min(send,grade(r.fractionLost,r.roundTripTime,r.jitter));
        level=Math.min(level,send);
      }
    }
  });
  return {rxBytes,rtt,loss:packets?Math.round(1000*drops/packets)/10:null,level:measured?level:0,send:measured?send:0,counters};
}

const limits=[0,180000,400000,800000,1500000];
export function adaptiveVideo(){
  let applied=0,healthy=0;
  return async (output,target)=>{
    if(!output || !target) return;
    // Reduce immediately. Require two good samples before each upward step.
    if(applied && target>applied){
      if(++healthy<2) return;
      target=applied+1;
    }
    healthy=0;
    if(target===applied) return;
    const maxBitrate=limits[target];
    try{
      const layers=output.rtpParameters?.encodings?.length;
      if(layers>1){
        // Global bitrate overrides would erase the per-encoding limits.
        const ceiling=target<=2?0:target===3?Math.max(1,layers-2):layers-1;
        if(output.maxSpatialLayer!==ceiling && !(output.maxSpatialLayer==null && ceiling===layers-1))
          await output.setMaxSpatialLayer(ceiling);
      }else if(output.setRtpEncodingParameters){
        await output.setRtpEncodingParameters({maxBitrate});
      }else{
        const params=output.getParameters();
        if(!params.encodings?.length) return;
        for(const encoding of params.encodings) encoding.maxBitrate=maxBitrate;
        await output.setParameters(params);
      }
      applied=target;
    }catch{/* Keep native congestion control when sender parameters are unavailable. */}
  };
}

// One bounded recovery window per interrupted link. Closing the match cancels
// all outstanding work, including a retry waiting for the previous RPC.
export function recovery(restart,show,exhausted){
  const pending=new Map();
  function clear(link){
    const job=pending.get(link);
    if(!job) return;
    clearTimeout(job.timer);
    clearTimeout(job.deadline);
    pending.delete(link);
  }
  return {
    state(link,state){
      if(state==='connected' || state==='completed'){
        if(!pending.has(link)) return;
        clear(link);
        if(!pending.size) show(false);
        return;
      }
      if(!['failed','disconnected'].includes(state) || pending.has(link)) return;
      const job={attempts:0};
      pending.set(link,job);
      if(pending.size===1) show(true);
      async function attempt(){
        if(pending.get(link)!==job) return;
        try{await restart(link)}catch{/* Retry while the original match is active. */}
        if(pending.get(link)===job && ++job.attempts<2) job.timer=setTimeout(attempt,6000);
      }
      job.timer=setTimeout(attempt,state==='failed'?0:2000);
      job.deadline=setTimeout(exhausted,16000);
    },
    close(){for(const link of pending.keys()) clear(link)}
  };
}

// Keep a single VP8 stream on small cameras or severely constrained devices.
export function cameraLayers({width,height},mobile,limited){
  const short=Math.min(width,height);
  if(limited || !(short>=360)) return undefined;
  const specs=mobile?[[2,350000,24],[1,900000,30]]:
    short>=640?[[4,150000,15],[2,500000,30],[1,1500000,30]]:
    [[2,250000,20],[1,1000000,30]];
  return specs.map(([scaleResolutionDownBy,maxBitrate,maxFramerate])=>
    ({scaleResolutionDownBy,maxBitrate,maxFramerate}));
}

export async function publishCamera(transport,options,mobile){
  const track=options.track;
  const limited=navigator.connection?.saveData || navigator.hardwareConcurrency<=2;
  if(!limited && !mobile){
    try{
      await track.applyConstraints({...track.getConstraints(),width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30}});
    }catch{/* Use the original capture when HD is unavailable. */}
  }
  const encodings=cameraLayers(track.getSettings(),mobile,limited);
  if(encodings){
    let signaled=false;
    const signal=()=>{signaled=true};
    transport.once('produce',signal);
    try{
      return await transport.produce({...options,encodings});
    }catch(error){
      // Retry only browser capability failures before producer creation.
      if(signaled) throw error;
      if(track.readyState!=='live' || transport.closed) throw error;
    }finally{transport.off('produce',signal)}
  }
  return transport.produce(options);
}
