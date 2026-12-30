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
