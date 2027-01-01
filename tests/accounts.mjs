import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {generateKeyPair,SignJWT} from 'jose';
import {accountStore,googleSubject} from '../accounts.js';
import {friendStore} from '../friends.js';

const client='1234-test.apps.googleusercontent.com';
test('Google verification enforces issuer, audience, nonce, freshness and signature',async()=>{
  const {privateKey,publicKey}=await generateKeyPair('RS256');
  const jwt=await new SignJWT({nonce:'unique'}).setProtectedHeader({alg:'RS256'}).setAudience(client)
    .setSubject('1234').setIssuer('https://accounts.google.com').setIssuedAt().setExpirationTime('2m').sign(privateKey);
  assert.equal((await googleSubject(jwt,client,'unique',publicKey)).length,64);
  await assert.rejects(googleSubject(jwt,client,'other',publicKey));
  await assert.rejects(googleSubject(jwt,'other','unique',publicKey));
  await assert.rejects(googleSubject(jwt,client,'unique',(await generateKeyPair('RS256')).publicKey));
  for(const [issuer,time] of [['https://accounts.google.com',1],['https://example.org',Date.now()/1000]]){
    const bad=await new SignJWT({nonce:'unique'}).setProtectedHeader({alg:'RS256'}).setAudience(client)
      .setSubject('1234').setIssuer(issuer).setIssuedAt(time).setExpirationTime('2m').sign(privateKey);
    await assert.rejects(googleSubject(bad,client,'unique',publicKey));
  }
});
test('claim keeps friendships, DMs and blocks, isolates browser sessions and preserves expiry',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE settings(name TEXT PRIMARY KEY,value TEXT)");
  const bans=new Set(),ban=u=>bans.has(u);
  const store=accountStore(db,ban,async jwt=>jwt);
  const f=friendStore(db,(a,b)=>a==='blocked'||b==='blocked',ban,store);
  const identity=(b,k)=>store.identify(b,k);
  const call=(b,k,d)=>store.action(b,k,store.describe(identity(b,k)).scope,d).then(x=>x);
  const guest=identity('one'),other=identity('two');
  assert.equal(store.describe(guest).claims,false);
  db.prepare('INSERT INTO settings VALUES(?,?)').run('googleClientId',client);
  f.change(guest,{action:'send',ticket:f.ticket(guest,other)});
  const {id}=f.read(other).items[0];
  f.change(other,{action:'accept',id});
  f.message(guest,{id,op:'post',token:crypto.randomUUID(),body:'Hello'});
  async function authenticate(browser,credential){
    const {body:{nonce}}=await call(browser,null,{op:'begin'});
    const verify={op:'verify',challenge:nonce,credential};
    await assert.rejects(call('wrong',null,verify));
    const {body:{proof}}=await call(browser,null,verify);
    await assert.rejects(call(browser,null,verify));
    return {op:'finish',challenge:proof};
  }
  const key='a'.repeat(32),entry={name:'Sam',key,photo:'private',time:Date.now(),memo:'note'};
  const finish={...await authenticate('one','a'),name:'MyOwl',book:{saved:{[key]:entry},recent:[{...entry,time:1}]}};
  const {body,cookie}=await call('one',null,finish);
  assert.equal(body.enabled,true);
  assert.equal(body.decided,true);
  assert.equal(body.book.saved[key].photo,undefined);
  assert.equal(body.book.recent.length,0);
  assert.equal(identity('one',cookie),guest);
  assert.notEqual(identity('one'),guest);
  assert.notEqual(identity('two',cookie),guest);
  await assert.rejects(call('one',null,finish));
  const second=await authenticate('two','b');
  assert.equal((await call('two',null,{...second,name:'myowl',book:{}})).status,409);
  const returning=await authenticate('three','a');
  const session=await call('three',null,returning);
  const user=identity('three',session.cookie);
  assert.equal(user,guest);
  assert.equal(f.message(user,{op:'thread',id}).messages[0].body,'Hello');
  assert.equal(f.change(user,{action:'send',ticket:f.ticket(user,'blocked')}),false);
  assert.equal(session.body.book.saved[key].memo,'note');
  const update={op:'sync',book:body.book,version:1};
  await call('one',cookie,update);
  assert.equal((await call('three',session.cookie,update)).status,409);
  await call('one',cookie,{op:'profile',online:false,profile:{pet:2,display:'Owl',bio:'Hi',tags:['Music']}});
  assert.equal(f.read(other).items[0].profile.bio,'Hi');
  assert.equal(f.read(other).items[0].name,'MyOwl');
  assert.equal(f.read(user).visible,false);
  await call('one',cookie,{op:'logout'});
  assert.notEqual(identity('one',cookie),guest);
  assert.equal(identity('three',session.cookie),guest);
  bans.add(guest);
  await assert.rejects(authenticate('four','a'));
  db.exec('UPDATE account_sessions SET expires=1');
  store.prune();
  assert.notEqual(identity('three',session.cookie),guest);
});
