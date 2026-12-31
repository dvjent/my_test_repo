import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {friendStore} from '../friends.js';

function setup(){
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE settings(name TEXT PRIMARY KEY,value TEXT)');
  const start=()=>friendStore(db,()=>false,()=>false);
  return {db,start,f:start()};
}
test('offline inbox, retries, privacy, read cursor and removal',()=>{
  const {db,start,f}=setup();
  f.change('a',{action:'send',ticket:f.ticket('a','b')});
  const {id}=f.read('b').items[0];
  const post={id,op:'post',token:crypto.randomUUID(),body:'Hello 🌿'};
  assert.equal(f.message('a',post),null);
  f.change('b',{action:'accept',id});
  assert.equal(f.message('c',post),null);
  for(const body of ['  ',null,'a'.repeat(501)]) assert.equal(f.message('a',{...post,body}),null);
  const {seq}=f.message('a',post);
  assert.deepEqual({...f.message('a',post)},{seq});
  const g=start();
  const count=()=>g.read('b').items[0].unread;
  assert.equal(count(),1);
  assert.equal(g.read('a').items[0].unread,0);
  assert.ok(!JSON.stringify(g.read('b')).includes(post.body));
  const thread={id,op:'thread'};
  assert.equal(g.message('c',thread),null);
  assert.equal(g.message('b',thread).messages[0].body,post.body);
  g.message('a',{...post,token:crypto.randomUUID()});
  assert.equal(count(),2);
  g.message('b',{id,op:'read',through:seq});
  assert.equal(count(),1);
  g.change('b',{action:'remove',id});
  assert.equal(g.message('a',thread),null);
  assert.equal(db.prepare('SELECT count(*) n FROM direct_messages').get().n,0);
});
test('burst limit, expiry, pagination and blocking',()=>{
  const {db,f}=setup();
  f.change('a',{action:'send',ticket:f.ticket('a','b')});
  const {id}=f.read('b').items[0];
  f.change('b',{action:'accept',id});
  const send=()=>f.message('a',{id,op:'post',token:crypto.randomUUID(),body:'test'});
  for(let i=0;i<6;i++){
    db.exec('UPDATE direct_messages SET created=created-6000');
    for(let j=0;j<10;j++) assert.ok(send());
    assert.equal(send(),null);
  }
  const thread={id,op:'thread'};
  const page=f.message('b',thread);
  assert.ok(page.more);
  assert.equal(page.messages.length,50);
  assert.equal(f.message('b',{...thread,before:page.messages[0].seq}).messages.length,10);
  db.exec('UPDATE direct_messages SET created=0');
  assert.equal(f.message('b',thread).messages.length,0);
  f.prune();
  assert.ok(send());
  f.remove('a','b');
  assert.equal(send(),null);
  assert.equal(db.prepare('SELECT count(*) n FROM direct_messages').get().n,0);
});

test('delivery, visible reads, typing expiry state and deleted quotes stay within one friendship',()=>{
  const {db,f,start}=setup();
  const accept=other=>{
    f.change('a',{action:'send',ticket:f.ticket('a',other)});
    const {id}=f.read(other).items[0];
    f.change(other,{action:'accept',id});
    return id;
  };
  const id=accept('b'),second=accept('c');
  const post=(who,body,replyTo,thread=id)=>f.message(who,{id:thread,op:'post',body,replyTo,token:crypto.randomUUID()});
  const thread=()=>f.message('a',{id,op:'thread'}).messages;
  const {seq}=post('a','Private original');
  assert.equal(thread()[0].delivered,null);
  assert.equal(f.read('b').items[0].pending,seq);
  assert.equal(post('a','Cross-thread',seq,second),null);
  assert.equal(f.message('c',{id,op:'typing',active:true}),null);
  const ack={id,op:'delivered',through:seq};
  f.message('a',ack);
  assert.equal(thread()[0].delivered,null);
  f.message('b',ack);
  const delivery=thread()[0].delivered;
  assert.ok(delivery);
  assert.equal(f.read('b').items[0].unread,1);
  assert.equal(thread()[0].readAt,null);
  f.message('b',{...ack,op:'read'});
  assert.ok(thread()[0].readAt>=delivery);
  assert.equal(thread()[0].delivered,delivery);
  f.message('b',{id,op:'typing',active:true});
  const typing=()=>f.read('a').items.find(r=>r.id===id).typing;
  assert.ok(typing()>0 && typing()<=4500);
  post('b','My response',seq);
  assert.equal(typing(),undefined);
  assert.equal(thread()[1].quote.body,'Private original');
  const del={id,op:'delete',through:seq};
  assert.equal(f.message('b',del),null);
  assert.equal(f.message('a',{...del,id:second}),null);
  assert.ok(f.message('a',del));
  assert.equal(post('b','Stale reply',seq),null);
  const page=start().message('b',{id,op:'thread'});
  assert.ok(page.messages[0].deleted && page.messages[1].quote.deleted);
  assert.ok(!JSON.stringify(page).includes('Private original'));
  assert.equal(page.messages[1].body,'My response');
  const unread=post('a','Unopened');
  assert.ok(f.message('a',{...del,through:unread.seq}));
  assert.equal(f.read('b').items[0].unread,0);
  db.exec('UPDATE direct_messages SET created=0 WHERE seq='+seq);
  assert.equal(thread()[0].quote,undefined);
});

test('legacy messages survive the additive migration without invented receipt times',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings(name TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE direct_messages(seq INTEGER PRIMARY KEY AUTOINCREMENT,friendship TEXT NOT NULL,
    sender TEXT NOT NULL,token TEXT NOT NULL,body TEXT NOT NULL,created INTEGER NOT NULL,
    seen INTEGER NOT NULL DEFAULT 0,UNIQUE(friendship,sender,token));`);
  db.prepare('INSERT INTO direct_messages VALUES(1,?,?,?,?,?,1)').run('old','a','token','Legacy',Date.now());
  friendStore(db,()=>false,()=>false);
  const row=db.prepare('SELECT * FROM direct_messages').get();
  assert.equal(row.seen,1);
  assert.equal(row.body,'Legacy');
  assert.equal(row.readAt,null);
});

test('Inbox search, edits and reactions respect membership, authorship and deletion',()=>{
  const {f}=setup();
  f.change('a',{action:'send',ticket:f.ticket('a','b')});
  const {id}=f.read('b').items[0];
  f.change('b',{action:'accept',id});
  const post={id,op:'post',body:'Morning',token:crypto.randomUUID()};
  const {seq}=f.message('a',post);
  f.message('b',{...post,body:'Agreed',replyTo:seq,token:crypto.randomUUID()});
  const lookup=(who,query)=>f.message(who,{op:'lookup',query}).results;
  const thread=()=>f.message('b',{id,op:'thread'}).messages;
  const edit={id,op:'edit',through:seq,body:'Evening'};
  const react={id,op:'react',through:seq,emoji:'🔥'};
  assert.equal(lookup('c','Morning').length,0);
  assert.equal(lookup('c','').length,0);
  assert.equal(lookup('b','')[0].body,'Agreed');
  assert.equal(f.message('b',edit),null);
  assert.equal(f.message('a',react),null);
  assert.equal(f.message('a',{...edit,body:' '}),null);
  assert.equal(f.message('b',{...react,emoji:'bogus'}),null);
  assert.ok(f.message('a',edit));
  assert.equal(f.message('a',edit),null);
  assert.equal(lookup('b','morning').length,0);
  assert.equal(lookup('a','EVEN')[0].seq,seq);
  assert.equal(thread()[1].quote.body,'Evening');
  assert.ok(f.message('b',react));
  assert.equal(thread()[0].reaction,'🔥');
  assert.ok(f.message('b',{...react,emoji:null}));
  assert.equal(thread()[0].reaction,null);
  assert.ok(f.message('a',{...edit,edited:thread()[0].edited,body:'Night'}));
  assert.ok(f.message('a',{id,op:'delete',through:seq}));
  assert.equal(f.message('b',react),null);
  assert.equal(f.message('a',edit),null);
  assert.equal(lookup('b','night').length,0);
  f.change('b',{id,action:'remove'});
  assert.equal(lookup('a','').length,0);
});
