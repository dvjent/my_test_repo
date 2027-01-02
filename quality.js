// Separate receive quality from send pressure:
// packet loss on the incoming stream shouldn't throttle the local camera.
function grade(loss,rtt,jitter){
  if(loss>=.1 || rtt>=.8 || jitter>=.1) return 1;
  if(loss>=.05 || rtt>=.45 || jitter>=.06) return 2;
  if(loss>=.02 || rtt>=.25 || jitter>=.03) return 3;
  return 4;
}

export function measure(reports,previous,sfu=false){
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
        if(!index && !sfu && bps>0){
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
        if(sfu && r.id && Number.isFinite(r.timestamp)){
          const key='feedback:'+index+':'+r.id;
          counters.set(key,r.timestamp);
          if(previous?.get(key)===r.timestamp) continue;
        }
        // Jitter alone is a poor reason to disable a layer on a healthy SFU path.
        send=Math.min(send,grade(r.fractionLost,r.roundTripTime,sfu?0:r.jitter));
        level=Math.min(level,send);
      }
    }
  });
  return {rxBytes,rtt,loss:packets?Math.round(1000*drops/packets)/10:null,level:measured?level:0,send:measured?send:0,counters};
}

const limits=[0,180000,400000,800000,1500000];
export function adaptiveVideo(policy){
  let applied=0,healthy=0,pressure=0;
  return async (output,target)=>{
    if(!output || !target) return;
    if(policy){
      if(!policy.adaptive) return;
      // Let native congestion control handle brief changes. Act immediately on severe loss.
      if(target>=3) pressure=0;
      else if(target===2 && ++pressure<2){healthy=0;return}
      if(target===3) target=4;
    }
    if(applied && target>applied){
      if(++healthy<(policy?.recovery/2 || 2)) return;
      if(policy && output.rtpParameters?.encodings?.length>1){
        target=applied<=2 && output.rtpParameters.encodings.length===3?3:4;
      }else target=Math.min(target,applied+1);
    }
    healthy=0;
    if(target===applied) return;
    const maxBitrate=policy?[0,250000,Math.min(600000,policy.cap),Math.min(1200000,policy.cap),policy.cap][target]:limits[target];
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

export function cameraPolicy(settings,mobile,saveData){
  if(settings.profile==='stable'){
    return {...settings,mobile,target:settings[mobile?'mobile':'desktop'],cap:1500000,adaptive:false};
  }
  const profile=saveData?'economy':settings.profile;
  const target=saveData?360:settings[mobile?'mobile':'desktop'];
  const cap={high:mobile?1800000:2500000,balanced:mobile?1050000:1500000,economy:500000}[profile];
  return {...settings,mobile,target,cap,saveData,fps:saveData?15:settings.fps};
}

export async function tuneCamera(track,{target,fps}){
  const {width:w,height:h}=track.getSettings();
  const portrait=h>w;
  const original=track.getConstraints();
  const frameRate={ideal:fps,max:fps};
  // Request both dimensions together. A rejected HD request must still try VGA.
  for(const short of target===720?[720,480]:[target]){
    const long=short===720?1280:640;
    const width=portrait?short:long,height=portrait?long:short;
    try{
      await track.applyConstraints({...original,width:{exact:width},height:{exact:height},frameRate});
      const actual=track.getSettings();
      if(actual.width===width && actual.height===height) return;
    }catch(error){
      if(track.readyState==='ended') return;
    }
  }
  // Keep selected device and facing mode, including cameras with only smaller modes.
  const short=Math.min(target,480);
  try{
    await track.applyConstraints({...original,width:{ideal:portrait?short:640,max:portrait?short:640},
      height:{ideal:portrait?640:short,max:portrait?640:short},frameRate});
  }catch{/* Keep the working track if the device cannot change capture settings. */}
}

export function cameraLayers({width,height},policy,cores){
  const {mobile,cap,fps,saveData}=policy;
  const short=Math.min(width,height);
  if(policy.profile==='stable' || saveData || !(short>=360)) return undefined;
  const three=short>=720 && cap>=1500000 && (!mobile || cores>=6);
  const specs=three?[[4,mobile?200000:250000,20],[2,mobile?600000:900000,30]]:
    [[2,Math.min(Math.round(cap*.4),short>=640?600000:300000),24]];
  return [...specs,[1,cap,fps]].map(([scaleResolutionDownBy,maxBitrate,rate])=>
    ({scaleResolutionDownBy,maxBitrate,maxFramerate:Math.min(rate,fps)}));
}

export async function publishCamera(transport,options,policy){
  const track=options.track;
  // Chromium interprets the VP8 startup hint in kbps. Keep native congestion control.
  options={...options,codecOptions:{videoGoogleStartBitrate:Math.min(1000,Math.round(policy.cap/1000))}};
  await tuneCamera(track,policy);
  if(policy.profile==='stable'){
    policy.fallback='none';
    // One encoding leaves bitrate adaptation to WebRTC. The cap is not a floor.
    return transport.produce({...options,encodings:[{maxBitrate:policy.cap,maxFramerate:policy.fps}]});
  }
  const encodings=cameraLayers(track.getSettings(),policy,navigator.hardwareConcurrency);
  policy.fallback=policy.saveData?'data saver':'camera resolution';
  if(encodings){
    let signaled=false;
    const signal=()=>{signaled=true};
    transport.once('produce',signal);
    try{
      const producer=await transport.produce({...options,encodings});
      policy.fallback=producer.rtpParameters.encodings.length>1?'none':'single encoding negotiated';
      return producer;
    }catch(error){
      if(signaled || track.readyState!=='live' || transport.closed) throw error;
      policy.fallback='browser rejected layers';
    }finally{transport.off('produce',signal)}
  }
  const single=await transport.produce(options);
  await single.setRtpEncodingParameters({maxBitrate:policy.cap,maxFramerate:policy.fps}).catch(()=>{});
  return single;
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
