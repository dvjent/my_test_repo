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
  const latest=db.prepare('SELECT seq,created FROM direct_messages WHERE friendship=? AND created>? ORDER BY seq DESC LIMIT 1');
  const counts=db.prepare('SELECT count(*) AS unread FROM direct_messages WHERE friendship=? AND seen=0 AND sender=? AND created>?');
  const previous=db.prepare('SELECT seq FROM direct_messages WHERE friendship=? AND sender=? AND token=?');
  const insert=db.prepare('INSERT INTO direct_messages(friendship,sender,token,body,created) VALUES(?,?,?,?,?)');
  const rate=db.prepare('SELECT count(*) AS n FROM direct_messages WHERE sender=? AND created>?');
  const page=db.prepare(`SELECT seq,created,body,sender=? AS mine FROM direct_messages
    WHERE friendship=? AND created>? AND seq<? ORDER BY seq DESC LIMIT 51`);
  const mark=db.prepare(`UPDATE direct_messages SET seen=1 WHERE friendship=? AND sender=? AND seen=0 AND seq<=?
    AND EXISTS (SELECT 1 FROM direct_messages WHERE friendship=? AND seq=?)`);
  const prune=db.prepare('DELETE FROM direct_messages WHERE created<=?');
  return {
    prune:()=>prune.run(Date.now()-lifetime),
    summary(id,other){
      const cutoff=Date.now()-lifetime;
      const last=latest.get(id,cutoff);
      return last?{last:last.seq,updated:last.created,unread:counts.get(id,other,cutoff).unread}:{};
    },
    handle(user,other,{id,op,body,token,before,through}){
      const now=Date.now();
      if(op==='post'){
        if(typeof body!=='string'||!body.trim()||body.length>500||
           typeof token!=='string'||!/^[a-f0-9-]{36}$/.test(token)) return null;
        const duplicate=previous.get(id,user,token);
        if(duplicate) return duplicate;
        if(rate.get(user,now-5000).n>=10 || rate.get(user,now-3600000).n>=300) return null;
        const result=insert.run(id,user,token,body.trim(),now);
        notify(other);
        notify(user);
        return {seq:result.lastInsertRowid};
      }
      if(op==='thread'){
        if(before!==undefined && (!Number.isSafeInteger(before)||before<1)) return null;
        const rows=page.all(user,id,now-lifetime,before??Number.MAX_SAFE_INTEGER);
        const more=rows.length>50;
        if(more) rows.pop();
        return {messages:rows.reverse(),more};
      }
      if(op==='read' && Number.isSafeInteger(through) && through>0){
        if(mark.run(id,other,through,id,through).changes) notify(user);
        return {ok:true};
      }
      return null;
    }
  };
}
