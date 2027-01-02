// Match-scoped rendezvous. A single decision is sent on both ordered sockets.
// After voting ready, a browser retains both paths until commit or cancellation.
export function upgrades(send){
  let pending,last=0,lastOffer=-Infinity,lastHint=-Infinity;
  function decide(type){
    if(!pending) return;
    const {id,timer}=pending;
    clearTimeout(timer);
    pending=null;
    for(const side of [0,1]) send(side,{id,type});
  }
  return {
    close(){clearTimeout(pending?.timer);pending=null},
    cancel(){decide('cancel')},
    receive(side,{type,id,sdp},now=performance.now()){
      if(type==='network' && side===1){
        if(now-lastHint>=10000){lastHint=now;send(0,{type})}
        return true;
      }
      if(!Number.isSafeInteger(id) || id<1) return false;
      if(type==='offer' || type==='answer'){
        if(typeof sdp!=='string' || sdp.length>48000 || / typ relay\b/i.test(sdp) ||
           !/^m=audio /m.test(sdp) || !/^m=video /m.test(sdp) ||
           (sdp.match(/^m=/gm)||[]).length!==2) return false;
        if(type==='offer'){
          if(side!==0 || pending || id<=last || now-lastOffer<5000) return false;
          last=id;
          lastOffer=now;
          pending={id,ready:new Set(),timer:setTimeout(()=>decide('cancel'),18000)};
        }else{
          if(side!==1 || pending?.id!==id || pending.answered) return false;
          pending.answered=true;
        }
        send(1-side,{type,id,sdp});
        return true;
      }
      if(pending?.id!==id) return false;
      if(type==='cancel') decide('cancel');
      else if(type==='ready' && pending.answered){
        pending.ready.add(side);
        if(pending.ready.size===2) decide('commit');
      }else return false;
      return true;
    }
  };
}
