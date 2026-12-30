// Score only eligible candidates. Normalize across the preferences in use so
// adding unrelated topics doesn't overwhelm language or country preferences.
export function scoreMatch(a,b,shared,language){
  let points=0,possible=0;
  if(a.topics.length || b.topics.length){
    possible+=50;
    if(shared) points+=25+25*(2*shared/(a.topics.length+b.topics.length));
  }
  if(a.languages.length || b.languages.length){
    possible+=30;
    if(language) points+=30;
  }
  for(const [from,to] of [[a,b],[b,a]]){
    if(!from.destinations.length) continue;
    possible+=10;
    if(from.destinations.includes(to.country)) points+=10;
  }
  return possible?Math.round(100*points/possible):null;
}

// Keep only anonymous pair keys in memory. Never retain socket objects.
export function recentPairs(){
  const pairs=new Map(),ttl=10*60*1000;
  const key=(a,b)=>a<b?a+':'+b:b+':'+a;
  return {
    remember(a,b,now){
      const id=key(a,b);
      pairs.delete(id);
      pairs.set(id,now+ttl);
      if(pairs.size>5000) pairs.delete(pairs.keys().next().value);
    },
    has(a,b,now){return pairs.get(key(a,b))>now;},
    prune(now){
      for(const [id,expiry] of pairs){
        if(expiry>now) break;
        pairs.delete(id);
      }
    }
  };
}

// Count one sample per actual queue visit, excluding arrivals matched instantly.
// Separate restricted searches from open ones. No identities or filter values.
function group(peer){
  if(peer.seeking || (peer.languages.length && !peer.anyLanguage) ||
     (peer.destinations.length && !peer.worldwide)) return 'strict';
  return peer.topics.length || peer.languages.length || peer.destinations.length?'preferred':'open';
}
export function waitHistory(){
  const samples=[];
  return {
    record(peer,now,matched){
      if(!peer.queued) return;
      samples.push({at:now,group:group(peer),duration:now-peer.queuedAt,matched});
      if(samples.length>500) samples.shift();
    },
    estimate(peer,now){
      const elapsed=now-peer.queuedAt,kind=group(peer);
      const pool=samples.filter(s=>now-s.at<30*60*1000 && s.group===kind && s.duration>elapsed);
      if(pool.filter(s=>s.matched).length<5) return null;
      // Conditional median with abandoned searches treated as right-censored.
      pool.sort((a,b)=>a.duration-b.duration || Number(b.matched)-Number(a.matched));
      let survival=1;
      for(const [i,s] of pool.entries()){
        if(s.matched) survival*=1-1/(pool.length-i);
        if(survival<=0.5) return Math.max(5,Math.ceil((s.duration-elapsed)/5000)*5);
      }
      return null;
    }
  };
}
