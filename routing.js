import {summarize} from './sampling.js';

// A connected ICE state alone does not prove both media streams are flowing.
export function mediaProgress(stats,previous){
  const now={audio:0,video:0};
  if(summarize(stats).route!=='direct') return null;
  for(const row of stats.values()){
    if(row.type!=='inbound-rtp') continue;
    const kind=row.kind||row.mediaType;
    if(kind==='audio') now.audio+=row.bytesReceived||0;
    if(kind==='video') now.video+=row.framesDecoded??row.bytesReceived??0;
  }
  return {...now,ready:!!previous && now.audio>previous.audio && now.video>previous.video};
}

export function routeManager(match,restart,signal,adopt){
  const {iceServers,offerer,routing={}}=match;
  const stun=iceServers.filter(s=>/^stuns?:/.test(s.urls));
  const delay=routing.delay??4000,retry=routing.retry??10;
  let directOnly=delay>0 && typeof RTCPeerConnection.prototype.setConfiguration==='function';
  let pc=new RTCPeerConnection({iceServers:directOnly?stun:iceServers});
  let fallback,check,due,trial,closed=false,connected=false,lastRoute;
  let attempts=0,successes=0,sequence=0,round=0,result='idle',lastStart=-Infinity;
  let lastNetwork=-Infinity;
  const candidates=new Set(),mapped=new Set();
  function candidate(c){
    if(!c?.candidate || / typ relay\b/.test(c.candidate)) return;
    // Deduplicate repeated candidates across media sections. Never report addresses.
    const key=c.candidate.split(' ').slice(2,8).join(' ');
    if(candidates.size<99) candidates.add(key);
    if((c.type==='srflx' || / typ srflx\b/.test(c.candidate)) && mapped.size<99) mapped.add(key);
  }
  function enableRelay(){
    clearTimeout(fallback);
    if(!directOnly) return;
    pc.setConfiguration({...pc.getConfiguration(),iceServers});
    directOnly=false;
  }
  function answered(){
    if(!directOnly || !offerer || connected || fallback!==undefined) return;
    fallback=setTimeout(()=>{
      if(!closed && !connected && directOnly && !['connected','completed'].includes(pc.iceConnectionState))
        restart();
    },delay);
  }
  function unschedule(){
    clearTimeout(check);
    check=due=undefined;
  }
  function schedule(early=false){
    if(!offerer || !retry || closed || lastRoute!=='turn' || trial) return;
    const now=performance.now();
    const seconds=round===0?retry:Math.max(retry,[0,30,60,120][round]??300);
    const wait=early?Math.max(1500,lastStart+10000-now):seconds*1000;
    if(due!==undefined && due<=now+wait) return;
    unschedule();
    due=now+wait;
    check=setTimeout(()=>{
      unschedule();
      if(closed || lastRoute!=='turn') return;
      if(pc.connectionState!=='connected' || pc.signalingState!=='stable') return schedule();
      lastStart=performance.now();
      round++;
      run(++sequence);
    },wait);
  }
  function network(){
    if(!retry || closed || trial || performance.now()-lastNetwork<10000) return;
    lastNetwork=performance.now();
    if(offerer) schedule(true);
    else if(lastRoute==='turn') signal({type:'network'}).catch(()=>{});
  }
  const connection=globalThis.navigator?.connection;
  if(retry){
    globalThis.addEventListener?.('online',network);
    connection?.addEventListener?.('change',network);
  }
  function dispose(t,keep=false){
    clearTimeout(t.expiry);
    clearTimeout(t.poll);
    t.finishGather?.();
    if(t.sink){
      t.sink.pause();
      t.sink.srcObject=null;
    }
    if(!keep) t.pc.close();
    trial=null;
  }
  function fail(t,reason,notify=true){
    if(trial!==t) return;
    // Once ready has been sent, only the ordered server decision can retire
    // this path. A cancellation can race a commit from the other endpoint.
    if(notify && t.sent) signal({type:'cancel',id:t.id}).catch(()=>{});
    if(t.ready && notify) return;
    dispose(t);
    result=reason;
    schedule();
  }
  async function verify(t){
    if(trial!==t || t.ready) return;
    try{
      const stats=await t.pc.getStats();
      if(trial!==t) return;
      t.progress=mediaProgress(stats,t.progress);
      if(t.progress?.ready && t.pc.connectionState==='connected' &&
         t.stream.getTracks().length===2 && t.stream.getTracks().every(track=>track.readyState==='live')){
        t.ready=true;
        clearTimeout(t.expiry);
        result='waiting';
        await signal({id:t.id,type:'ready'});
        return;
      }
      t.poll=setTimeout(()=>verify(t),400);
    }catch{fail(t,'media',false)}
  }
  async function run(id,sdp){
    attempts++;
    result='checking';
    const t=trial={id,sent:!offerer,outputs:{}};
    try{
      const test=t.pc=new RTCPeerConnection({iceServers:stun});
      t.expiry=setTimeout(()=>fail(t,t.progress?'media':'timeout'),16000);
      t.stream=new MediaStream();
      test.onicecandidate=e=>candidate(e.candidate);
      test.ontrack=({track})=>{
        if(trial!==t) return;
        t.stream.addTrack(track);
        // Some browsers defer decoding until a video has a playback target.
        // Never play the second audio stream through the speakers.
        if(track.kind==='video' && globalThis.document){
          const sink=t.sink=document.createElement('video');
          sink.muted=sink.playsInline=true;
          sink.srcObject=t.stream;
          sink.play().catch(()=>{});
        }
      };
      test.onconnectionstatechange=()=>{
        if(test.connectionState==='failed') fail(t,'failed');
      };
      for(const {track} of pc.getSenders()){
        if(track) t.outputs[track.kind]=test.addTrack(track);
      }
      if(!t.outputs.audio || !t.outputs.video) return fail(t,'media');
      if(!offerer) await test.setRemoteDescription({type:'offer',sdp});
      await test.setLocalDescription(offerer?await test.createOffer():await test.createAnswer());
      if(trial!==t) return;
      // Bound gathering so a slow STUN server cannot hold the offer indefinitely.
      if(test.iceGatheringState!=='complete') await new Promise(resolve=>{
        const timer=setTimeout(resolve,3500);
        t.finishGather=()=>{clearTimeout(timer);resolve()};
        test.onicegatheringstatechange=()=>{
          if(test.iceGatheringState==='complete') t.finishGather();
        };
      });
      if(trial!==t) return;
      const desc=test.localDescription;
      if(!desc.sdp.includes('a=candidate:')) return fail(t,'noCandidates');
      if(/ typ relay\b/i.test(desc.sdp)) return fail(t,'failed');
      t.sent=true;
      await signal({id,type:desc.type,sdp:desc.sdp});
      if(!offerer) verify(t);
    }catch{
      if(trial===t){
        if(t.pc) fail(t,'failed');
        else{trial=null;result='failed';schedule()}
      }
    }
  }
  function probe({id,type,sdp}){
    if(closed || !retry) return;
    if(type==='network' && offerer) return schedule(true);
    if(type==='offer' && !offerer && id>sequence && !trial){
      sequence=id;
      return run(id,sdp);
    }
    const t=trial;
    if(!t || t.id!==id) return;
    if(type==='cancel') return fail(t,'cancelled',false);
    if(type==='answer' && offerer && t.pc.signalingState==='have-local-offer'){
      return t.pc.setRemoteDescription({type,sdp}).then(()=>verify(t)).catch(()=>fail(t,'failed'));
    }
    if(type!=='commit' || !t.ready) return;
    const old=pc;
    dispose(t,true);
    pc=t.pc;
    directOnly=true;
    connected=true;
    successes++;
    round=0;
    result='upgraded';
    lastRoute='direct';
    adopt(t);
    old.close();
  }
  return {
    get pc(){return pc},
    answered,enableRelay,candidate,probe,
    async replace(kind,track){
      const t=trial;
      if(!t?.outputs[kind]) return;
      try{await t.outputs[kind].replaceTrack(track)}
      catch{fail(t,'media')}
    },
    state(){
      if(['connected','completed'].includes(pc.iceConnectionState) || pc.connectionState==='connected'){
        connected=true;
        clearTimeout(fallback);
      }
    },
    sample(route){
      if(route!=='unknown') lastRoute=route;
      if(lastRoute==='turn') schedule();
      else{
        unschedule();
        round=0;
        if(trial && !trial.ready) fail(trial,'cancelled');
      }
      return {attempts,successes,result,mapped:mapped.size>0,srflx:mapped.size,candidates:candidates.size,
        next:due===undefined?null:Math.max(0,Math.ceil((due-performance.now())/1000))};
    },
    close(){
      closed=true;
      clearTimeout(fallback);
      unschedule();
      globalThis.removeEventListener?.('online',network);
      connection?.removeEventListener?.('change',network);
      if(trial) dispose(trial);
    }
  };
}
