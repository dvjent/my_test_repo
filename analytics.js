const routes=['direct','turn','unknown'];
function counters(){
  return {attempts:0,connected:0,direct:0,turn:0,unknown:0,failed:0,dropped:0,endedEarly:0,bytes:0,saved:0,ms:0};
}

export function analytics(db){
  const totals=JSON.parse(db.prepare("SELECT value FROM settings WHERE name='connections'").get()?.value ||
    JSON.stringify({since:Date.now(),p2p:counters(),mediasoup:counters()}));
  // Earlier totals only recorded whether a call ever touched TURN.
  const intervals=()=>({direct:{ms:0,bytes:0},turn:{ms:0,bytes:0},unknown:{ms:0,bytes:0}});
  totals.intervals??={since:Date.now(),...intervals()};
  const save=db.prepare("INSERT OR REPLACE INTO settings(name,value) VALUES('connections',?)");
  const active=new Set();
  function add(target,m,finished){
    const c=target[m.mode];
    if(m.mode==='p2p') for(const key of routes){
      const bucket=target.intervals[key];
      bucket.ms+=m.intervals[key].ms;
      bucket.bytes+=m.intervals[key].bytes;
    }
    c.attempts++;
    if(m.playing.size===2){
      c.connected++;
      if(m.failed) c.dropped++;
      if(m.turn) c.turn++;
      else if(m.direct.size!==2) c.unknown++;
      else if(m.mode==='p2p') c.direct++;
    }else if(m.failed) c.failed++;
    else if(finished) c.endedEarly++;
    c.bytes+=m.bytes;
    c.ms+=m.ms;
    c.saved+=m.saved;
  }
  return {
    start(mode){
      const m={mode,playing:new Set(),direct:new Set(),last:new Map(),turn:false,failed:false,bytes:0,ms:0,saved:0};
      active.add(m);
      const samples=m.samples=[];
      m.intervals=intervals();
      const history=[{changes:0},{changes:0}];
      const started=performance.now();
      const bounded=(n,max)=>Number.isFinite(n) && n>=0 && n<=max?n:null;
      return {
        live(now=performance.now()){
          return {age:Math.floor((now-started)/1000),peers:[0,1].map(side=>{
            const sample=samples[side];
            if(!sample) return {state:m.playing.has(side)?'Playing':'Connecting'};
            if(now-m.last.get(side)>15000) return {state:'Stats delayed'};
            if(sample.next==null) return sample;
            return {...sample,next:Math.max(0,sample.next-Math.floor((now-m.last.get(side))/1000))};
          })};
        },
        report(side,data,now=performance.now()){
          if(!active.has(m)) return;
          if(data==='failed'){m.failed=true;return}
          if(data==='playing'){m.playing.add(side);return}
          if(!m.playing.has(side) || !routes.includes(data?.route)) return;
          const last=m.last.get(side);
          if(last!==undefined && now-last<(mode==='mediasoup'?1500:3500)) return;
          m.last.set(side,now);
          const {route,path,bytes,ms}=data;
          const previous=samples[side]?.route;
          const h=history[side];
          if(route!=='unknown'){
            h.initial??=route;
            if(h.last && h.last!==route) h.changes++;
            h.last=route;
          }
          const sample=samples[side]={initial:h.initial,changes:h.changes,
            mapped:typeof data.mapped==='boolean'?data.mapped:null,attempts:bounded(data.attempts,1000000),candidates:bounded(data.candidates,99),state:'Playing',route,rtt:bounded(data.rtt,60000),loss:bounded(data.loss,100)};
          if(mode==='p2p') Object.assign(sample,{
            successes:bounded(data.successes,1000000),srflx:bounded(data.srflx,99),next:bounded(data.next,300),
            result:['idle','checking','waiting','timeout','failed','media','cancelled','noCandidates','upgraded'].includes(data.result)?data.result:null,
            protocol:['UDP','TCP','TLS'].includes(data.protocol)?data.protocol:null,
            codec:['VP8','VP9','AV1','H264','H265'].includes(data.codec)?data.codec:null,
            videoKbps:bounded(data.videoKbps,40000)
          });
          if(mode==='mediasoup'){
            const pathLabel=value=>['UDP','TCP','TURN','TURN UDP','TURN TCP','TURN TLS'].includes(value)?value:null;
            Object.assign(sample,{up:pathLabel(data.up),down:pathLabel(data.down),
              codec:data.codec==='VP8'?'VP8':null,videoKbps:bounded(data.videoKbps,40000),
              decoder:typeof data.decoder==='string' && /^[a-z0-9 ._()/-]{1,64}$/i.test(data.decoder)?data.decoder:null,
              frozen:bounded(data.frozen,1000000),dropped:bounded(data.dropped,10000000),pauses:bounded(data.pauses,1000000),
              sendingNow:bounded(data.sendingNow,3),background:typeof data.background==='boolean'?data.background:null,
              paused:typeof data.paused==='boolean'?data.paused:null,
              target:[360,480,720].includes(data.target)?data.target:null,
              captureW:bounded(data.captureW,8192),captureH:bounded(data.captureH,8192),captureFps:bounded(data.captureFps,240),
              txW:bounded(data.txW,8192),txH:bounded(data.txH,8192),txFps:bounded(data.txFps,240),
              upload:bounded(data.upload,10000000),download:bounded(data.download,10000000),
              reason:['cpu','bandwidth','other','none'].includes(data.reason)?data.reason:null,
              fallback:['data saver','camera resolution','browser rejected layers','single encoding negotiated','none'].includes(data.fallback)?data.fallback:null,
              width:bounded(data.width,8192),height:bounded(data.height,8192),fps:bounded(data.fps,240),
              jitter:bounded(data.jitter,60000),freezes:bounded(data.freezes,1000000)});
          }
          if(route==='turn') m.turn=true;
          if(route==='direct') m.direct.add(side);
          if(last===undefined || !Number.isSafeInteger(ms) || ms<1000 || ms>Math.min(30000,now-last+1500) ||
             !Number.isSafeInteger(bytes) || bytes<0 || bytes>ms*5000) return;
          sample.tx=Math.round(bytes*8/ms);
          if(bounded(data.rx,ms*5000)!==null) sample.rx=Math.round(data.rx*8/ms);
          m.bytes+=bytes;
          m.ms+=ms;
          if(mode==='mediasoup') return sample;
          if(mode==='p2p'){
            const key=previous===route && path===route?route:'unknown';
            m.intervals[key].bytes+=bytes;
            m.intervals[key].ms+=ms;
            if(key==='direct') m.saved+=bytes;
          }
        },
        finish(){
          if(!active.delete(m)) return;
          add(totals,m,true);
          try{save.run(JSON.stringify(totals))}catch{console.error('Connection totals could not be saved')}
        }
      };
    },
    snapshot(){
      const result=structuredClone(totals);
      const now=performance.now();
      result.relay={calls:0,kbps:0,missing:0};
      for(const match of active){
        add(result,match,false);
        let relayed=false;
        for(const side of match.playing){
          const sample=match.samples[side];
          if(!sample || now-match.last.get(side)>15000 || sample.route==='unknown'){
            result.relay.missing++;
            continue;
          }
          if(sample.route!=='turn') continue;
          relayed=true;
          // One outbound media flow per sender in P2P. A relayed SFU
          // client also receives the downlink through its own allocation.
          if(sample.tx==null || (match.mode==='mediasoup' && sample.rx==null)) result.relay.missing++;
          result.relay.kbps+=(sample.tx??0)+(match.mode==='mediasoup'?(sample.rx??0):0);
        }
        if(relayed) result.relay.calls++;
      }
      return {...result,active:active.size};
    }
  };
}

// Native bandwidth estimation can select a lower layer at any time.
// Limit the ceiling on sustained packet loss, then reopen one layer at a time.
export function layerPolicy(count,steps=2){
  let ceiling=count-1,good=0,slow=0,lastFreezes;
  return (score,loss,sample={})=>{
    // A good transport score can coexist with a decoder stalling at HD.
    // Require repeated new freezes in a visible tab before limiting HD.
    const stalled=sample.background===false && sample.paused===false &&
      Math.min(sample.width,sample.height)>=640 && sample.fps!=null && sample.fps<12 &&
      sample.freezes!=null && lastFreezes!=null && sample.freezes>lastFreezes;
    lastFreezes=sample.freezes;
    slow=stalled?slow+1:0;
    if(score<6 || loss>=5){
      ceiling=Math.max(0,ceiling-1);
      good=0;
    }else if(slow>=2){
      ceiling=Math.min(ceiling,count-2);
      good=0;
    }else if(score>=8 && loss!=null && loss<2 && !stalled){
      if(++good>=steps){
        ceiling=Math.min(count-1,ceiling+1);
        good=0;
      }
    }else good=0;
    return ceiling;
  };
}
