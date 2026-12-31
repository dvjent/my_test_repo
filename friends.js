import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto';
import {directMessages} from './direct.js';
import {contactKey,guestName} from './guest.js';

const week=7*86400000;
export function friendStore(db,blocked,banned){
  db.exec(`
    CREATE TABLE IF NOT EXISTS snapshot_opt_out(owner TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS friend_options(
      owner TEXT PRIMARY KEY, requests INTEGER NOT NULL, visible INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS friendships(
      pair TEXT PRIMARY KEY, id TEXT UNIQUE NOT NULL, sender TEXT NOT NULL,
      recipient TEXT NOT NULL, state TEXT NOT NULL, changed INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS friend_sender ON friendships(sender);
    CREATE INDEX IF NOT EXISTS friend_recipient ON friendships(recipient);
    CREATE TABLE IF NOT EXISTS friend_limits(owner TEXT PRIMARY KEY, since INTEGER, sent INTEGER);
    INSERT OR IGNORE INTO settings VALUES('friendTicketKey',hex(randomblob(32)));
  `);
  // A viewer-bound invitation lets a saved match request friendship later,
  // without uploading their address book or keeping a server log of matches.
  const secret=Buffer.from(db.prepare("SELECT value FROM settings WHERE name='friendTicketKey'").get().value,'hex');
  function ticket(viewer,partner){
    const iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',secret,iv);
    cipher.setAAD(Buffer.from(viewer));
    const body=cipher.update(JSON.stringify([partner,Date.now()+week]));
    return Buffer.concat([iv,body,cipher.final(),cipher.getAuthTag()]).toString('base64url');
  }
  function resolve(viewer,token){
    try{
      const data=Buffer.from(token,'base64url');
      const decipher=createDecipheriv('aes-256-gcm',secret,data.subarray(0,12));
      decipher.setAAD(Buffer.from(viewer));
      decipher.setAuthTag(data.subarray(-16));
      const [user,expires]=JSON.parse(Buffer.concat([decipher.update(data.subarray(12,-16)),decipher.final()]));
      if(expires>Date.now()) return user;
    }catch{}
  }
  const key=(a,b)=>[a,b].sort().join(':');
  const options=db.prepare('SELECT requests,visible FROM friend_options WHERE owner=?');
  const rows=db.prepare("SELECT * FROM friendships WHERE (sender=? OR recipient=?) AND (state='friends' OR changed>?) ORDER BY changed DESC");
  const lookup=db.prepare('SELECT * FROM friendships WHERE id=? AND (sender=? OR recipient=?)');
  const erase=db.prepare('DELETE FROM friendships WHERE pair=?');
  const partner=(row,user)=>row.sender===user?row.recipient:row.sender;
  const dm=directMessages(db,notify);
  function message(user,data){
    if(typeof data?.id!=='string'||banned(user)) return null;
    const row=lookup.get(data.id,user,user);
    if(row?.state!=='friends') return null;
    const other=partner(row,user);
    if(blocked(user,other)||banned(other)) return null;
    return dm.handle(user,other,data);
  }
  const optedOut=db.prepare('SELECT 1 FROM snapshot_opt_out WHERE owner=?');
  const allowsSnapshot=user=>!optedOut.get(user);
  const preferences=user=>options.get(user)??{requests:1,visible:0};
  const limits=db.prepare('SELECT * FROM friend_limits WHERE owner=?');
  function limitUntil(quota){
    return quota?.sent>=10 ? quota.since+3600000 : 0;
  }
  function snapshot(user,isOnline){
    const prefs=preferences(user);
    const items=[],cooldowns={};
    for(const row of rows.all(user,user,Date.now()-week)){
      const other=partner(row,user);
      if(banned(other)||blocked(user,other)) continue;
      if(row.state==='closed'){
        cooldowns[contactKey(user,other)]=row.changed+week;
        continue;
      }
      const state=row.state==='friends'?'friends':user===row.sender?'sent':'incoming';
      items.push({...(state==='friends'?dm.summary(row.id,other):{}),id:row.id,key:contactKey(user,other),name:guestName(other),state,time:row.changed,
        online:state==='friends' && !!preferences(other).visible && isOnline(other)});
    }
    return {cooldowns,limitUntil:limitUntil(limits.get(user)),snapshots:allowsSnapshot(user),requests:!!prefs.requests,visible:!!prefs.visible,items};
  }
  const listeners=new Map();
  function notify(user){
    for(const fn of listeners.get(user)||[]) fn();
  }
  function notifyFriends(user){
    for(const row of rows.all(user,user,Date.now()-week))
      if(row.state==='friends') notify(partner(row,user));
  }
  function subscribe(user,fn){
    const group=listeners.get(user)||new Set();
    listeners.set(user,group);
    group.add(fn);
    if(group.size===1 && preferences(user).visible) notifyFriends(user);
    return ()=>{
      group.delete(fn);
      if(!group.size){
        listeners.delete(user);
        if(preferences(user).visible) notifyFriends(user);
      }
    };
  }
  function remove(a,b){
    if(erase.run(key(a,b)).changes){notify(a);notify(b)}
  }
  // All checks and transitions run synchronously on the single SQLite writer.
  function change(user,{action,id,ticket:token,value},result={}){
    const reject=reason=>{result.reason=reason;return false};
    const now=Date.now();
    if(banned(user)) return false;
    if(action==='snapshots'){
      if(typeof value!=='boolean') return false;
      db.prepare(value?'DELETE FROM snapshot_opt_out WHERE owner=?':
        'INSERT OR IGNORE INTO snapshot_opt_out(owner) VALUES(?)').run(user);
      notify(user);
      return true;
    }
    if(action==='requests'||action==='visible'){
      if(typeof value!=='boolean') return false;
      const prefs=preferences(user);
      prefs[action]=Number(value);
      db.prepare('INSERT OR REPLACE INTO friend_options VALUES(?,?,?)').run(user,prefs.requests,prefs.visible);
      notify(user);
      if(action==='visible') notifyFriends(user);
      return true;
    }
    let other;
    if(action==='send'){
      if(typeof token!=='string') return reject('match');
      other=resolve(user,token);
      if(!other || other===user) return reject('match');
      if(banned(other) || blocked(user,other)) return reject('unavailable');
      const pair=key(user,other);
      const old=db.prepare('SELECT state,changed FROM friendships WHERE pair=?').get(pair);
      // A duplicate or simultaneous request only refreshes the caller's view.
      if(old && (old.state==='friends'||old.changed>now-week)){
        return reject(old.state==='closed'?'cooldown':'existing');
      }
      if(!preferences(other).requests) return reject('unavailable');
      const quota=limits.get(user);
      const fresh=!quota || quota.since<=now-3600000;
      if(limitUntil(quota)>now) return reject('limit');
      db.prepare('INSERT OR REPLACE INTO friend_limits VALUES(?,?,?)').run(user,fresh?now:quota.since,fresh?1:quota.sent+1);
      db.prepare("INSERT OR REPLACE INTO friendships VALUES(?,?,?,?,'pending',?)").run(pair,randomUUID(),user,other,now);
    }else{
      if(typeof id!=='string') return false;
      const row=lookup.get(id,user,user);
      if(!row) return false;
      other=partner(row,user);
      if(row.state==='friends'){
        if(action!=='remove') return false;
      }else{
        if(row.state!=='pending'||row.changed<=now-week) return false;
        if(user===row.sender?action!=='cancel':!['accept','decline'].includes(action)) return false;
        if(action==='accept' && (blocked(user,other)||banned(other))) return false;
      }
      db.prepare('UPDATE friendships SET state=?,changed=? WHERE id=?').run(action==='accept'?'friends':'closed',now,id);
    }
    notify(user);
    notify(other);
    return true;
  }
  function prune(){
    dm.prune();
    db.prepare("DELETE FROM friendships WHERE state!='friends' AND changed<=?").run(Date.now()-week);
    db.prepare('DELETE FROM friend_limits WHERE since<=?').run(Date.now()-3600000);
  }
  prune();
  return {allowsSnapshot,ticket,message,change,subscribe,remove,prune,read:user=>snapshot(user,id=>listeners.has(id))};
}
