// Direct messages belong to one accepted friendship, never to a random call.
const lifetime=30*86400000;
export function directMessages(db,notify){
  db.exec(`
    CREATE TABLE IF NOT EXISTS direct_messages(
      seq INTEGER PRIMARY KEY AUTOINCREMENT, friendship TEXT NOT NULL,
      sender TEXT NOT NULL, token TEXT NOT NULL, body TEXT NOT NULL,
      created INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0,
      UNIQUE(friendship,sender,token));
    CREATE INDEX IF NOT EXISTS dm_thread ON direct_messages(friendship,seq);
    CREATE INDEX IF NOT EXISTS dm_unread ON direct_messages(friendship,seen,sender,created);
    CREATE INDEX IF NOT EXISTS dm_rate ON direct_messages(sender,created);
    CREATE INDEX IF NOT EXISTS dm_expiry ON direct_messages(created);
    CREATE TRIGGER IF NOT EXISTS dm_end AFTER UPDATE OF state ON friendships
    WHEN OLD.state='friends' AND NEW.state!='friends'
    BEGIN DELETE FROM direct_messages WHERE friendship=OLD.id; END;
    CREATE TRIGGER IF NOT EXISTS dm_block AFTER DELETE ON friendships
    BEGIN DELETE FROM direct_messages WHERE friendship=OLD.id; END;
  `);
  // Additive migration keeps existing threads and their original unread state.
  const columns=db.prepare('PRAGMA table_info(direct_messages)').all();
  for(const field of ['delivered','readAt','replyTo','deleted','revision']){
    if(!columns.some(c=>c.name===field)) db.exec('ALTER TABLE direct_messages ADD COLUMN '+field+' INTEGER');
  }
  db.exec('CREATE INDEX IF NOT EXISTS dm_changes ON direct_messages(friendship,revision)');
  const revision=db.prepare('SELECT COALESCE(MAX(revision),0) AS n FROM direct_messages WHERE friendship=?');
  const version=id=>revision.get(id).n;
  const latest=db.prepare('SELECT seq,created FROM direct_messages WHERE friendship=? AND created>? ORDER BY seq DESC LIMIT 1');
  const counts=db.prepare(`SELECT count(*) AS unread,max(CASE WHEN delivered IS NULL THEN seq END) AS pending
    FROM direct_messages WHERE friendship=? AND seen=0 AND sender=? AND created>?`);
  const previous=db.prepare('SELECT seq FROM direct_messages WHERE friendship=? AND sender=? AND token=?');
  const insert=db.prepare('INSERT INTO direct_messages(friendship,sender,token,body,created,replyTo) VALUES(?,?,?,?,?,?)');
  const rate=db.prepare('SELECT count(*) AS n FROM direct_messages WHERE sender=? AND created>?');
  const original=db.prepare('SELECT seq,created,body,sender=? AS mine,deleted FROM direct_messages WHERE friendship=? AND seq=? AND created>?');
  const page=db.prepare(`SELECT seq,created,body,sender=? AS mine,seen,delivered,readAt,replyTo,deleted
    FROM direct_messages WHERE friendship=? AND created>? AND seq<? ORDER BY seq DESC LIMIT 51`);
  const changes=db.prepare(`SELECT seq,seen,delivered,readAt,deleted FROM direct_messages
    WHERE friendship=? AND revision>? AND seq>=? AND created>? ORDER BY revision LIMIT 101`);
  const remove=db.prepare(`UPDATE direct_messages SET body='',deleted=?,seen=1,replyTo=NULL,revision=?
    WHERE friendship=? AND sender=? AND seq=? AND created>? AND deleted IS NULL`);
  const deliver=db.prepare(`UPDATE direct_messages SET delivered=?,revision=? WHERE friendship=?
    AND sender=? AND seen=0 AND delivered IS NULL AND seq<=? AND created>?`);
  const mark=db.prepare(`UPDATE direct_messages SET seen=1,readAt=?,delivered=COALESCE(delivered,?),revision=?
    WHERE friendship=? AND sender=? AND seen=0 AND seq<=? AND created>?`);
  const typing=new Map();
  function stop(key){
    clearTimeout(typing.get(key)?.timer);
    typing.delete(key);
  }
  const prune=db.prepare('DELETE FROM direct_messages WHERE created<=?');
  return {
    prune:()=>prune.run(Date.now()-lifetime),
    summary(id,other){
      const cutoff=Date.now()-lifetime;
      const last=latest.get(id,cutoff);
      const remaining=Math.max(0,(typing.get(id+':'+other)?.until||0)-Date.now());
      return {...(last?{last:last.seq,updated:last.created,revision:version(id),...counts.get(id,other,cutoff)}:{}),
        ...(remaining?{typing:remaining}:{})};
    },
    handle(user,other,{id,op,body,token,before,through,replyTo,active,since,first}){
      const now=Date.now();
      const key=id+':'+user,cutoff=now-lifetime;
      const positive=n=>Number.isSafeInteger(n)&&n>0;
      if(op==='typing' && typeof active==='boolean'){
        const prior=typing.get(key);
        if(!active){
          if(prior){stop(key);notify(other)}
        }else if(!prior || now-prior.start>=1000){
          stop(key);
          typing.set(key,{start:now,until:now+4500,timer:setTimeout(()=>stop(key),4500).unref()});
          notify(other);
        }
        return {ok:true};
      }
      if(op==='post'){
        if(typeof body!=='string'||!body.trim()||body.length>500||
           typeof token!=='string'||!/^[a-f0-9-]{36}$/.test(token)) return null;
        const duplicate=previous.get(id,user,token);
        if(duplicate) return duplicate;
        if(rate.get(user,now-5000).n>=10 || rate.get(user,now-3600000).n>=300) return null;
        if(replyTo!==undefined){
          if(!positive(replyTo)) return null;
          const target=original.get(user,id,replyTo,cutoff);
          if(!target || target.deleted) return null;
        }
        const result=insert.run(id,user,token,body.trim(),now,replyTo??null);
        stop(key);
        notify(other);
        notify(user);
        return {seq:result.lastInsertRowid};
      }
      if(op==='thread'){
        if(before!==undefined && (!Number.isSafeInteger(before)||before<1)) return null;
        const rows=page.all(user,id,now-lifetime,before??Number.MAX_SAFE_INTEGER);
        const more=rows.length>50;
        if(more) rows.pop();
        for(const row of rows){
          if(row.replyTo) row.quote=original.get(user,id,row.replyTo,cutoff);
        }
        // Keep previously loaded pages current without sending their bodies again.
        const delta=Number.isSafeInteger(since)&&since>=0&&positive(first)?
          changes.all(id,since,first,cutoff):[];
        return {messages:rows.reverse(),more,revision:version(id),delta,cutoff};
      }
      if(!positive(through)) return null;
      if(op==='delete'){
        if(!remove.run(now,version(id)+1,id,user,through,cutoff).changes) return null;
        notify(user);
        notify(other);
        return {ok:true};
      }
      if(op==='read'||op==='delivered'){
        if(!original.get(user,id,through,cutoff)) return null;
        const args=[version(id)+1,id,other,through,cutoff];
        const changed=op==='read'?mark.run(now,now,...args):deliver.run(now,...args);
        if(changed.changes){
          notify(other);
          if(op==='read') notify(user);
        }
        return {ok:true};
      }
      return null;
    }
  };
}
