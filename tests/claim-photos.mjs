import {test} from 'node:test';
import assert from 'node:assert/strict';
import {merge,transfer} from '../claim.js';

test('claim and reload keep device photos separate from synced contacts',()=>{
  const row={key:'a'.repeat(32),name:'Sam',time:Date.now()};
  for(const saved of [true,false]) for(const recent of [true,false]){
    const local={enabled:true,saved:{[row.key]:{...row,...(saved?{photo:'saved'}:{})}},
      recent:[{...row,...(recent?{photo:'recent',photoTime:row.time-1000}:{})}]};
    const book=transfer(local,{saved:true,recent:true});
    const clean=structuredClone(book);
    for(let i=0;i<2;i++){
      merge(local,book);
      assert.equal(local.saved[row.key].photo,saved?'saved':undefined);
      assert.equal(local.recent[0].photo,recent?'recent':undefined);
      assert.equal(local.recent[0].photoTime,recent?row.time-1000:undefined);
      assert.deepEqual(book,clean);
      assert.deepEqual(transfer(local,book),clean);
    }
    const other=merge({saved:{},recent:[]},book);
    assert.equal(other.recent[0].photo,undefined);
    assert.equal(other.saved[row.key].photo,undefined);
  }
});

import {DatabaseSync} from 'node:sqlite';
import {accountStore} from '../accounts.js';
import {friendStore} from '../friends.js';
import {contactKey} from '../guest.js';

// Synthetic solid-color 96px JPEG.
const photo='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCABgAGADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAYH/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8ArQGULQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB/9k=';
test('snapshot sync checks both permissions, ownership, expiry, revocation and removal',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE settings(name TEXT PRIMARY KEY,value TEXT); INSERT INTO settings VALUES('googleClientId','123-test.apps.googleusercontent.com')");
  const a=accountStore(db,()=>false,async jwt=>jwt);
  const f=friendStore(db,()=>false,()=>false,a);
  const owner=a.identify('device'),partner=a.identify('other');
  const key=contactKey(owner,partner),scope=a.describe(owner).scope;
  const row={key,time:Date.now(),ticket:f.ticket(owner,partner),name:'Test'};
  const book={saved:{[key]:row},recent:[row]};
  let cookie;
  const call=async data=>(await a.action('device',cookie,scope,data,f.photoPartner)).body;
  const {nonce}=await call({op:'begin'});
  const {proof}=await call({op:'verify',challenge:nonce,credential:'demo'});
  cookie=(await a.action('device',null,scope,{op:'finish',challenge:proof,name:'Fox',book,enabled:false})).cookie;
  const upload=version=>call({op:'photos',version,items:[{key,photo,taken:row.time}]});
  await assert.rejects(upload(1));
  await call({op:'sync',version:1,book,enabled:true});
  assert.deepEqual((await upload(2)).allowed,[]);
  const permit=value=>f.change(partner,{action:'cloudPermission',value});
  f.acknowledgeHistory(partner);
  assert.equal(f.photoPartner(owner,{...row,key:'x'}),undefined);
  await assert.rejects(call({op:'photos',version:2,items:[{key,photo:'bad',taken:row.time}]}));
  const {allowed:[{id}]}=await upload(2);
  assert.ok(a.photo(owner,id));
  assert.equal(a.photo(partner,id),undefined);
  assert.equal((await upload(2)).error.includes('Reload'),true);
  permit(false);
  assert.equal(a.photo(owner,id),undefined);
  permit(true);
  const saved=(await upload(3)).allowed[0];
  assert.equal(db.prepare('SELECT expires FROM account_photos').get().expires,null);
  await call({op:'sync',book:{...book,saved:{}},version:4});
  assert.equal(db.prepare('SELECT expires FROM account_photos').get().expires,row.time+604800000);
  db.exec('UPDATE account_photos SET expires=1');
  assert.equal(a.photo(owner,saved.id),undefined);
  a.prune();
  assert.equal(db.prepare('SELECT * FROM account_photos').get(),undefined);
  await upload(5);
  assert.deepEqual((await call({op:'sync',book,version:6,enabled:false})).photos,[]);
  assert.equal(db.prepare('SELECT * FROM account_photos').get(),undefined);
  const state=await call({op:'book'});
  assert.equal(state.enabled,false);
  db.exec("DELETE FROM photo_sync_off");
  assert.equal((await call({op:"book"})).enabled,true);
  f.change(partner,{action:"snapshots",value:false});
  f.acknowledgeHistory(partner);
  assert.equal(f.read(partner).cloudPermission,false);
  db.close();
});

test('profile selfies require ownership or a current mutual friendship and disappear on removal',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE settings(name TEXT PRIMARY KEY,value TEXT); INSERT INTO settings VALUES('googleClientId','123-test.apps.googleusercontent.com')");
  const a=accountStore(db,()=>false,async jwt=>jwt);
  let blocked=false;
  const f=friendStore(db,()=>blocked,()=>false,a);
  const user=a.identify('desktop'),peer=a.identify('mobile'),scope=a.describe(user).scope;
  let cookie;
  const call=data=>a.action('desktop',cookie,scope,data);
  const {body:{nonce}}=await call({op:'begin'});
  const {body:{proof}}=await call({op:'verify',challenge:nonce,credential:'test'});
  cookie=(await call({op:'finish',challenge:proof,name:'Robin',book:{}})).cookie;
  const update=async selfie=>(await call({op:'profile',online:true,profile:{selfie,display:'Robin',bio:'',tags:[],pet:0}})).body.profile;
  const {selfie}=await update(photo);
  const get=id=>a.profilePhoto(id,selfie,f.canViewProfile);
  assert.ok(get(user));
  assert.equal(get(peer),undefined);
  f.change(user,{action:'send',ticket:f.ticket(user,peer)});
  const {id}=f.read(peer).items[0];
  assert.equal(get(peer),undefined);
  f.change(peer,{action:'accept',id});
  assert.deepEqual(get(peer),get(user));
  assert.equal(f.read(peer).items[0].profile.selfie,selfie);
  blocked=true;
  assert.equal(get(peer),undefined);
  blocked=false;
  assert.equal((await update(undefined)).selfie,selfie);
  await assert.rejects(update('data:image/jpeg;base64,AAAA'));
  f.change(user,{action:'remove',id});
  assert.equal(get(peer),undefined);
  await update(null);
  assert.equal(get(user),undefined);
  db.close();
});
