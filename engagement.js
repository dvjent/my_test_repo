import {createHash} from 'node:crypto';

const DAY=86400000;
const dayNumber=()=>Math.floor(Date.now()/DAY);
const tag=(day,user)=>createHash('sha256').update(day+':'+user).digest('hex');
function empty(day){
  return {day,visitors:0,started:0,connected:0,returned:0,peak:0,hourly:Array(24).fill(0),
    matched:0,waitMs:0,abandoned:0,finished:0,chats:0,chatMs:0,
    skips:0,quick:0,country:{},device:{}};
}

export function engagement(db){
  db.exec(`CREATE TABLE IF NOT EXISTS engagement_days(day INTEGER PRIMARY KEY, totals TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS engagement_visits(day INTEGER, tag TEXT, stage INTEGER NOT NULL,
      PRIMARY KEY(day,tag)) WITHOUT ROWID`);
  const saveDay=db.prepare('INSERT OR REPLACE INTO engagement_days VALUES(?,?)');
  const saveVisit=db.prepare('INSERT OR REPLACE INTO engagement_visits VALUES(?,?,?)');
  const getVisit=db.prepare('SELECT stage FROM engagement_visits WHERE day=? AND tag=?');
  const history=db.prepare('SELECT totals FROM engagement_days WHERE day>=? ORDER BY day');
  const pending=new Map(), dirty=new Map(), browsers=new Map(), searching=new Map(), pairs=new Map();
  let today=dayNumber(), totals=JSON.parse(db.prepare('SELECT totals FROM engagement_days WHERE day=?').get(today)?.totals||'null')||empty(today);
  let cleanup=true;
  // Batch writes so an arrival burst doesn't sync the disk for every tab.
  function flush(){
    if(!dirty.size && !cleanup) return;
    try{
      db.exec('BEGIN IMMEDIATE');
      for(const row of dirty.values()) saveDay.run(row.day,JSON.stringify(row));
      for(const [key,{day,stage}] of pending) saveVisit.run(day,key,stage);
      if(cleanup){
        db.prepare('DELETE FROM engagement_visits WHERE day<?').run(today-1);
        db.prepare('DELETE FROM engagement_days WHERE day<?').run(today-29);
      }
      db.exec('COMMIT');
      pending.clear();dirty.clear();cleanup=false;
    }catch{
      if(db.isTransaction) db.exec('ROLLBACK');
      console.error('Could not save engagement totals');
    }
  }
  function count(user,stage){
    const key=tag(today,user);
    const previous=pending.get(key)?.stage ?? getVisit.get(today,key)?.stage ?? 0;
    if(stage<=previous) return;
    if(!previous){
      totals.visitors++;
      const yesterday=tag(today-1,user);
      if(pending.has(yesterday) || getVisit.get(today-1,yesterday)) totals.returned++;
    }
    if(previous<2 && stage>=2) totals.started++;
    if(stage===3) totals.connected++;
    pending.set(key,{day:today,stage});
    dirty.set(today,totals);
  }
  function recordPeak(){
    const hour=new Date().getUTCHours();
    if(browsers.size>totals.hourly[hour]){
      totals.hourly[hour]=browsers.size;
      totals.peak=Math.max(totals.peak,browsers.size);
      dirty.set(today,totals);
    }
  }
  function roll(){
    const day=dayNumber();
    if(today===day) return recordPeak();
    today=day;totals=empty(day);cleanup=true;
    for(const user of browsers.keys()) count(user,1);
    recordPeak();
    for(const peer of searching.keys()) count(peer.user,2);
    for(const [match,state] of pairs)
      for(const peer of match.peers) count(peer.user,state.start===null?2:3);
  }
  setInterval(()=>{roll();flush()},5000).unref();
  function enter(user){
    roll();
    browsers.set(user,(browsers.get(user)||0)+1);
    count(user,1);
    recordPeak();
    return ()=>{
      roll();
      const n=browsers.get(user);
      if(n>1) browsers.set(user,n-1);
      else browsers.delete(user);
    };
  }
  return {
    enter,
    get online(){return browsers.size},
    search(peer){
      roll();
      count(peer.user,2);
      searching.set(peer,Date.now());
    },
    searchAge(peer){
      return Math.max(0,Math.floor((Date.now()-searching.get(peer))/1000));
    },
    abandon(peer){
      roll();
      if(!searching.delete(peer)) return;
      totals.abandoned++;
      dirty.set(today,totals);
    },
    pair(match){
      roll();
      for(const peer of match.peers){
        const since=searching.get(peer);
        if(since===undefined) continue;
        totals.matched++;
        totals.waitMs+=Math.max(0,Date.now()-since);
        searching.delete(peer);
      }
      pairs.set(match,{start:null,playing:new Set(),failed:false});
      dirty.set(today,totals);
    },
    report(match,peer,data){
      const state=pairs.get(match);
      if(!state) return;
      if(data==='failed') state.failed=true;
      if(data!=='playing' || state.start!==null) return;
      state.playing.add(peer);
      if(state.playing.size!==2) return;
      roll();
      state.start=Date.now();
      for(const member of match.peers) count(member.user,3);
    },
    finish(match,next){
      roll();
      const state=pairs.get(match);
      if(!state) return;
      pairs.delete(match);
      totals.finished++;
      dirty.set(today,totals);
      if(next && !state.failed) totals.skips++;
      if(state.start===null) return;
      const ms=Math.max(0,Date.now()-state.start);
      totals.chats++;
      totals.chatMs+=ms;
      if(next && !state.failed && ms<10000) totals.quick++;
      for(const peer of match.peers){
        for(const key of ['country','device']){
          const group=totals[key][peer[key]||'Unknown']??={chats:0,ms:0};
          group.chats++;
          group.ms+=ms;
        }
      }
    },
    snapshot(){
      roll();flush();
      const days=history.all(today-29).map(row=>JSON.parse(row.totals)).filter(row=>row.day<today);
      days.push(structuredClone(totals));
      const active=[...pairs.values()].filter(state=>state.start!==null).length;
      return {at:Date.now(),online:browsers.size,waiting:searching.size,active,connecting:pairs.size-active,days};
    }
  };
}
