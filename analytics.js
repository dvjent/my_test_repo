const routes=['direct','turn','unknown'];
function counters(){
  return {attempts:0,connected:0,direct:0,turn:0,unknown:0,failed:0,dropped:0,endedEarly:0,bytes:0,saved:0,ms:0};
}

export function analytics(db){
  const totals=JSON.parse(db.prepare("SELECT value FROM settings WHERE name='connections'").get()?.value ||
    JSON.stringify({since:Date.now(),p2p:counters(),mediasoup:counters()}));
  const save=db.prepare("INSERT OR REPLACE INTO settings(name,value) VALUES('connections',?)");
  const active=new Set();
  function add(target,m,finished){
    const c=target[m.mode];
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
      return {
        report(side,data,now=performance.now()){
          if(!active.has(m)) return;
          if(data==='failed'){m.failed=true;return}
          if(data==='playing'){m.playing.add(side);return}
          if(!m.playing.has(side) || !routes.includes(data?.route)) return;
          const last=m.last.get(side);
          if(last!==undefined && now-last<3500) return;
          m.last.set(side,now);
          const {route,path,bytes,ms}=data;
          if(route==='turn') m.turn=true;
          if(route==='direct') m.direct.add(side);
          if(last===undefined || !Number.isSafeInteger(ms) || ms<1000 || ms>Math.min(30000,now-last+1500) ||
             !Number.isSafeInteger(bytes) || bytes<0 || bytes>ms*5000) return;
          m.bytes+=bytes;
          m.ms+=ms;
          if(mode==='p2p' && path==='direct' && route==='direct') m.saved+=bytes;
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
      for(const match of active) add(result,match,false);
      return {...result,active:active.size};
    }
  };
}
