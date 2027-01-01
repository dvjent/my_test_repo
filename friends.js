import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto';
import {directMessages} from './direct.js';
import {contactKey,guestName} from './guest.js';

const week=7*86400000;
export function friendStore(db,blocked,banned,accounts){
  db.exec(`
    CREATE TABLE IF NOT EXISTS video_opt_out(owner TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS photo_permission(owner TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS snapshot_opt_out(owner TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS availability(owner TEXT PRIMARY KEY,status TEXT NOT NULL);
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
  function resolve(viewer,token,proofOnly=false){
    try{
      const data=Buffer.from(token,'base64url');
      const decipher=createDecipheriv('aes-256-gcm',secret,data.subarray(0,12));
      decipher.setAAD(Buffer.from(viewer));
      decipher.setAuthTag(data.subarray(-16));
      const [user,expires]=JSON.parse(Buffer.concat([decipher.update(data.subarray(12,-16)),decipher.final()]));
      if(proofOnly||expires>Date.now()) return user;
    }catch{}
  }
  const key=(a,b)=>[a,b].sort().join(':');
  const options=db.prepare('SELECT requests,visible FROM friend_options WHERE owner=?');
  const rows=db.prepare("SELECT * FROM friendships WHERE (sender=? OR recipient=?) AND (state='friends' OR (state='pending' AND changed>?)) ORDER BY changed DESC");
  const lookup=db.prepare('SELECT * FROM friendships WHERE id=? AND (sender=? OR recipient=?)');
  const erase=db.prepare('DELETE FROM friendships WHERE pair=?');
  const partner=(row,user)=>row.sender===user?row.recipient:row.sender;
  const dm=directMessages(db,notify);
  function mutual(user,id){
    if(typeof id!=='string' || banned(user)) return;
    const row=lookup.get(id,user,user);
    if(row?.state!=='friends') return;
    const other=partner(row,user);
    if(!blocked(user,other) && !banned(other)) return other;
  }
  const calls=callHistory(db,mutual,notify);
  const video=videoInvites(db,mutual,notify,calls);
  function message(user,data){
    if(data?.op==='lookup'){
      const ids=rows.all(user,user,Date.now()-week).filter(row=>row.state==='friends'&&mutual(user,row.id)).map(row=>row.id);
      return dm.lookup(ids,data.query);
    }
    const other=mutual(user,data?.id);
    if(!other) return null;
    return dm.handle(user,other,data);
  }
  const optedOut=db.prepare('SELECT 1 FROM snapshot_opt_out WHERE owner=?');
  const allowsSnapshot=user=>!optedOut.get(user);
  // Acknowledgment on entry covers the current identity, including older matches.
  // Never replace a recorded snapshot opt-out.
  function acknowledgeHistory(user){
    if(allowsSnapshot(user)&&!banned(user))
      db.prepare('INSERT OR IGNORE INTO photo_permission VALUES(?)').run(user);
  }
  const permits=db.prepare('SELECT 1 FROM photo_permission WHERE owner=?');
  // Past match proof never extends the seven-day friend request window.
  function photoPartner(viewer,row){
    const other=row.ticket && resolve(viewer,row.ticket,true);
    if(other && contactKey(viewer,other)===row.key && permits.get(other) &&
       allowsSnapshot(other) && !blocked(viewer,other) && !banned(other)) return other;
  }
  const preferences=user=>options.get(user)??{requests:1,visible:1};
  const status=db.prepare('SELECT status FROM availability WHERE owner=?');
  const availability=user=>status.get(user)?.status??'Available';
  const friendsOnly=db.prepare("SELECT 1 FROM friendships WHERE pair=? AND state='friends'");
  const canViewProfile=(user,other)=>!blocked(user,other)&&!!friendsOnly.get(key(user,other));
  const limits=db.prepare('SELECT * FROM friend_limits WHERE owner=?');
  function limitUntil(quota){
    return quota?.sent>=10 ? quota.since+3600000 : 0;
  }
  function snapshot(user,isOnline){
    const prefs=preferences(user);
    const items=[];
    for(const row of rows.all(user,user,Date.now()-week)){
      const other=partner(row,user);
      if(banned(other)||blocked(user,other)) continue;
      const state=row.state==='friends'?'friends':user===row.sender?'sent':'incoming';
      const profile=state==='friends'?accounts?.publicProfile(other):null;
      const online=state==='friends' && !!preferences(other).visible && isOnline(other);
      items.push({...(state==='friends'?dm.summary(row.id,other):{}),id:row.id,key:contactKey(user,other),name:accounts?.name(other)??guestName(other),
        ...(profile?{profile}:{}),state,time:row.changed,
        online,...(online?{status:availability(other)}:{})});
    }
    return {status:prefs.visible?availability(user):"Invisible",videoEnabled:video.enabled(user),video:video.read(user),calls:calls.list(user,items),limitUntil:limitUntil(limits.get(user)),snapshots:allowsSnapshot(user),cloudPermission:!!permits.get(user),requests:!!prefs.requests,visible:!!prefs.visible,items};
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
    if(erase.run(key(a,b)).changes){video.removed(a,b);notify(a);notify(b)}
  }
  // All checks and transitions run synchronously on the single SQLite writer.
  function change(user,{action,id,ticket:token,value,through},result={}){
    const reject=reason=>{result.reason=reason;return false};
    const now=Date.now();
    if(banned(user)) return false;
    if(action==='calls-read'||action==='calls-clear') return calls.manage(user,action,through);
    if(action==='cloudPermission'){
      if(typeof value!=='boolean'||(value&&!allowsSnapshot(user))) return false;
      if(value) db.prepare('INSERT OR IGNORE INTO photo_permission VALUES(?)').run(user);
      else revoke(user);
      notify(user);
      return true;
    }
    if(action==='snapshots'){
      if(typeof value!=='boolean') return false;
      if(!value) revoke(user);
      db.prepare(value?'DELETE FROM snapshot_opt_out WHERE owner=?':
        'INSERT OR IGNORE INTO snapshot_opt_out(owner) VALUES(?)').run(user);
      notify(user);
      return true;
    }
    if(action==='status'){
      if(!['Available','Away','Busy','Invisible'].includes(value)) return false;
      if(value!=='Invisible') db.prepare('INSERT OR REPLACE INTO availability VALUES(?,?)').run(user,value);
      action='visible';
      value=value!=='Invisible';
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
      if(old && (old.state==='friends'||(old.state==='pending' && old.changed>now-week))){
        return reject('existing');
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
      if(action==='accept') db.prepare("UPDATE friendships SET state='friends',changed=? WHERE id=?").run(now,id);
      else {erase.run(row.pair);video.removed(user,other)}
    }
    notify(user);
    notify(other);
    return true;
  }
  function prune(){
    dm.prune();
    calls.prune();
    db.prepare("DELETE FROM friendships WHERE state!='friends' AND changed<=?").run(Date.now()-week);
    db.prepare('DELETE FROM friend_limits WHERE since<=?').run(Date.now()-3600000);
  }
  prune();
  function revoke(user){
    db.prepare('DELETE FROM photo_permission WHERE owner=?').run(user);
    accounts?.forgetSubject(user);
  }
  return {canViewProfile,acknowledgeHistory,photoPartner,notifyFriends,video,completeCall:calls.record,allowsSnapshot,ticket,message,change,subscribe,remove,prune,read:user=>snapshot(user,id=>listeners.has(id))};
}

// Independent rows let each browser identity read or clear its own history.
function callHistory(db,mutual,notify){
  const cutoff=()=>Date.now()-30*86400000;
  db.exec(`
    CREATE TABLE IF NOT EXISTS private_calls(
      seq INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, friendship TEXT NOT NULL,
      started INTEGER NOT NULL, seconds INTEGER, incoming INTEGER NOT NULL, unread INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS calls_owner ON private_calls(owner,seq);
    CREATE INDEX IF NOT EXISTS calls_friend ON private_calls(friendship);
    CREATE TRIGGER IF NOT EXISTS clear_friend_calls AFTER DELETE ON friendships
      BEGIN DELETE FROM private_calls WHERE friendship=OLD.id; END;
  `);
  const insert=db.prepare('INSERT INTO private_calls(owner,friendship,started,seconds,incoming,unread) VALUES(?,?,?,?,?,?)');
  const trim=db.prepare(`DELETE FROM private_calls WHERE owner=? AND seq<=(
    SELECT seq FROM private_calls WHERE owner=? ORDER BY seq DESC LIMIT 1 OFFSET 50)`);
  const history=db.prepare(`SELECT seq,friendship AS id,started,seconds,incoming,unread
    FROM private_calls WHERE owner=? AND started>? ORDER BY seq DESC LIMIT 50`);
  function record(from,id,started,seconds){
    const to=mutual(from,id);
    if(!to) return;
    db.exec('SAVEPOINT log_call');
    try{
      for(const user of [from,to]){
        insert.run(user,id,started,seconds,Number(user===to),Number(user===to && seconds===null));
        trim.run(user,user);
      }
      db.exec('RELEASE log_call');
    }catch(error){
      db.exec('ROLLBACK TO log_call; RELEASE log_call');
      console.error('Could not save private call history',error.code);
      return;
    }
    notify(from);
    notify(to);
  }
  function list(user,items){
    const allowed=new Set(items.filter(r=>r.state==='friends').map(r=>r.id));
    return history.all(user,cutoff()).filter(c=>allowed.has(c.id));
  }
  function manage(user,action,through){
    if(!Number.isSafeInteger(through)||through<1) return false;
    const sql=action==='calls-clear'?'DELETE FROM private_calls WHERE owner=? AND seq<=?':
      'UPDATE private_calls SET unread=0 WHERE owner=? AND seq<=? AND unread=1';
    if(db.prepare(sql).run(user,through).changes) notify(user);
    return true;
  }
  return {record,list,manage,prune:()=>db.prepare('DELETE FROM private_calls WHERE started<=?').run(cutoff())};
}

// Join keys and pending invitations exist only in memory.
function videoInvites(db,mutual,notify,calls){
  const disabled=db.prepare('SELECT 1 FROM video_opt_out WHERE owner=?');
  const enabled=user=>!disabled.get(user);
  const pending=new Map(),recent=new Map();
  function update(v){notify(v.from);notify(v.to)}
  function close(v,connected=false){
    if(!v || pending.get(v.from)!==v) return;
    clearTimeout(v.timer);
    pending.delete(v.from);
    pending.delete(v.to);
    if(!connected && !v.receiver) v.resume?.();
    if(!connected) v.first?.ws.close(4004,'Invitation closed');
    if(!connected && !v.receiver && v.until<=Date.now() && enabled(v.to)){
      calls.record(v.from,v.id,v.started,null);
    }
    update(v);
  }
  function arm(v,ms){
    clearTimeout(v.timer);
    v.until=Date.now()+ms;
    v.timer=setTimeout(()=>close(v),ms);
    v.timer.unref();
    update(v);
  }
  function current(user){
    const v=pending.get(user);
    if(!v) return;
    if(v.until<=Date.now() || !enabled(v.to) || mutual(v.from,v.id)!==v.to){
      close(v);
      return;
    }
    return v;
  }
  function read(user){
    const v=current(user);
    if(!v) return null;
    return {id:v.id,invite:v.invite,incoming:user===v.to,priority:!!v.resume && user===v.to,accepted:!!v.receiver,
      remaining:Math.max(0,v.until-Date.now())};
  }
  const validKey=k=>typeof k==='string' && /^[a-f0-9-]{36}$/.test(k);
  function change(user,{action,id,invite,key,value},busy,reserve){
    if(action==='video-setting' && typeof value==='boolean'){
      db.prepare(value?'DELETE FROM video_opt_out WHERE owner=?':
        'INSERT OR IGNORE INTO video_opt_out VALUES(?)').run(user);
      if(!value && pending.get(user)?.to===user) close(pending.get(user));
      notify(user);
      return true;
    }
    const v=current(user);
    if(action==='video-close' && v && v.invite===invite){
      close(v);
      return true;
    }
    if(!validKey(key) || busy(user)) return false;
    if(action==='video-send'){
      const to=mutual(user,id);
      if(v || !to || (recent.get(user)||0)>=5 || current(to) || !enabled(to)) return false;
      const duration=60000;
      const next={from:user,to,id,started:Date.now(),invite:randomUUID(),sender:key};
      if(busy(to)){
        next.resume=reserve?.(to,next,duration);
        if(!next.resume) return false;
      }
      if(!recent.has(user)) setTimeout(()=>recent.delete(user),60000).unref();
      recent.set(user,(recent.get(user)||0)+1);
      pending.set(user,next);
      pending.set(to,next);
      arm(next,duration);
      return true;
    }
    if(action!=='video-accept'||!v||v.to!==user||v.invite!==invite||v.receiver||busy(v.from)) return false;
    v.receiver=key;
    arm(v,45000);
    return true;
  }
  function join(peer,data,connect){
    const v=current(peer.user);
    if(!v?.receiver || data?.invite!==v.invite ||
       data.key!==(peer.user===v.from?v.sender:v.receiver)) return false;
    if(!v.first){
      v.first=peer;
      peer.ws.once('close',()=>close(v));
    }else{
      if(v.first.user===peer.user || v.first.ws.readyState!==1) return false;
      close(v,true);
      connect(peer,v.first,v.id,v.from);
    }
    return true;
  }
  return {enabled,change,read,join,cancel:user=>close(pending.get(user)),
    removed(a,b){
      const v=pending.get(a);
      if(v && (v.to===b || v.from===b)) close(v);
    }};
}
