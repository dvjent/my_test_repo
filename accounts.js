import {createHash,randomBytes} from 'node:crypto';
import {createRemoteJWKSet,jwtVerify} from 'jose';
import {contactKey,guestName} from './guest.js';

const keys=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const digest=s=>createHash('sha256').update(s).digest('hex');
const token=()=>randomBytes(32).toString('hex');
const week=604800000;
export const validClient=id=>typeof id==='string' && /^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(id)&&id.length<=200;
export async function googleSubject(jwt,audience,nonce,keySet=keys){
  const {payload:p}=await jwtVerify(jwt,keySet,{algorithms:['RS256'],audience,
    issuer:['accounts.google.com','https://accounts.google.com'],maxTokenAge:'10m',
    requiredClaims:['sub','nonce','exp','iat']});
  if(!nonce||p.nonce!==nonce||typeof p.sub!=='string'||!p.sub||p.aud!==audience||
     (p.azp!==undefined&&p.azp!==audience)) throw Error('Invalid identity');
  return digest('google:'+p.sub);
}
function requireValue(ok){if(!ok) throw Error('Invalid account data')}
function str(value,max){
  requireValue(typeof value==='string'&&value.length<=max);
  return value.trim();
}
function profile(p){
  requireValue(Number.isInteger(p.pet)&&p.pet>=0&&p.pet<=3&&Array.isArray(p.tags)&&p.tags.length<=5&&
    p.tags.every(t=>['Music','Travel','Gaming','Art','Sports'].includes(t)));
  return {pet:p.pet,display:str(p.display,30),bio:str(p.bio,120),tags:[...new Set(p.tags)]};
}
function cleanBook(data){
  const result={};
  const now=Date.now();
  function clean(r){
    requireValue(typeof r.key==='string'&&/^[a-f0-9]{32}$/.test(r.key)&&Number.isSafeInteger(r.time));
    const entry={key:r.key,name:str(r.name,40),time:Math.min(now,r.time)};
    for(const [key,max] of [['alias',40],['memo',240],['ticket',1024]]){
      if(r[key]) entry[key]=str(r[key],max);
    }
    return entry;
  }
  if(data.saved){
    const rows=Object.values(data.saved);
    requireValue(rows.length<=500);
    result.saved=Object.fromEntries(rows.map(clean).map(r=>[r.key,r]));
  }
  if(data.recent){
    requireValue(Array.isArray(data.recent)&&data.recent.length<=50);
    result.enabled=data.enabled!==false;
    result.recent=result.enabled?data.recent.map(clean).filter(r=>r.time>now-week):[];
    for(const row of result.recent) if(!result.saved){delete row.alias;delete row.memo}
  }
  if(data.prefs){
    const prefs={};
    for(const key of ['hello.videoLayout','hello.darkMode','hello.matchPreferences.v1']){
      if(data.prefs[key]!=null) prefs[key]=str(data.prefs[key],16384);
    }
    result.prefs=prefs;
  }
  return result;
}

export function accountStore(db,banned,authenticate=googleSubject){
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts(owner TEXT PRIMARY KEY,subject TEXT UNIQUE NOT NULL,
      username TEXT COLLATE NOCASE UNIQUE NOT NULL,profile TEXT NOT NULL,book TEXT NOT NULL,version INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS account_sessions(hash TEXT PRIMARY KEY,owner TEXT NOT NULL,expires INTEGER NOT NULL);
  `);
  const byOwner=db.prepare('SELECT username,profile FROM accounts WHERE owner=?');
  const byName=db.prepare('SELECT 1 FROM accounts WHERE username=?');
  const bySubject=db.prepare('SELECT owner FROM accounts WHERE subject=?');
  const session=db.prepare('SELECT owner FROM account_sessions WHERE hash=? AND expires>?');
  const setting=db.prepare("SELECT value FROM settings WHERE name='googleClientId'");
  const client=()=>process.env.GOOGLE_CLIENT_ID||setting.get()?.value||'';
  const tasks=new Map();
  let lastSweep=0;
  function prune(){
    db.prepare('DELETE FROM account_sessions WHERE expires<=?').run(Date.now());
    for(const [id,t] of tasks) if(t.until<Date.now()) tasks.delete(id);
    if(Date.now()-lastSweep<3600000) return;
    lastSweep=Date.now();
    for(const row of db.prepare("SELECT owner,book FROM accounts WHERE json_array_length(book,'$.recent')>0").iterate()){
      const book=JSON.stringify(cleanBook(JSON.parse(row.book)));
      if(book!==row.book) db.prepare('UPDATE accounts SET book=? WHERE owner=?').run(book,row.owner);
    }
  }
  const nameOK=n=>typeof n==='string'&&/^[A-Za-z][A-Za-z0-9_]{2,19}$/.test(n)&&
    !/^(admin|moderator|support|omegle18|system|staff|google)$/i.test(n)&&!byName.get(n);
  const account=id=>byOwner.get(id);
  const name=id=>account(id)?.username||guestName(id);
  function identify(browser,secret){
    const base=digest(browser);
    const auth=secret&&session.get(digest(browser+':'+secret),Date.now());
    // Once claimed, the old guest cookie alone must never authorize the account.
    if(auth) return auth.owner;
    let guest=base;
    while(account(guest)) guest=digest('retired:'+guest);
    return guest;
  }
  function describe(owner){
    const row=account(owner);
    return {name:row?.username||guestName(owner),scope:contactKey(owner,owner),
      ...(row?{profile:JSON.parse(row.profile),online:db.prepare('SELECT visible FROM friend_options WHERE owner=?').get(owner)?.visible!==0}:{}),claims:validClient(client())&&!banned(owner)};
  }
  function book(owner){
    const row=db.prepare('SELECT book,version FROM accounts WHERE owner=?').get(owner);
    return {book:cleanBook(JSON.parse(row.book)),version:row.version};
  }
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const value=fn();db.exec('COMMIT');return value}
    catch(e){db.exec('ROLLBACK');throw e}
  }
  async function action(browser,secret,scope,data){
    const owner=identify(browser,secret);
    requireValue(scope===contactKey(owner,owner));
    const current=account(owner);
    if(data.op==='logout'){
      db.prepare('DELETE FROM account_sessions WHERE hash=?').run(digest(browser+':'+secret));
      return {cookie:'',body:{ok:true}};
    }
    requireValue(!banned(owner));
    if(current){
      if(data.op==='book') return {body:book(owner)};
      if(data.op==='sync'){
        const prev=book(owner);
        const next=cleanBook(data.book);
        requireValue(Object.keys(next).sort().join()===Object.keys(prev.book).sort().join());
        const changed=db.prepare('UPDATE accounts SET book=?,version=version+1 WHERE owner=? AND version=?')
          .run(JSON.stringify(next),owner,data.version);
        return changed.changes?{body:{version:prev.version+1}}:{status:409,body:{error:'Reload to get your latest connections.'}};
      }
      requireValue(data.op==='profile'&&typeof data.online==='boolean');
      const p=profile(data.profile);
      transaction(()=>{
        db.prepare('UPDATE accounts SET profile=? WHERE owner=?').run(JSON.stringify(p),owner);
        db.prepare(`INSERT INTO friend_options VALUES(?,1,?) ON CONFLICT(owner)
          DO UPDATE SET visible=excluded.visible`).run(owner,+data.online);
      });
      return {body:{profile:p,updated:true}};
    }
    const audience=client();
    requireValue(validClient(audience));
    if(data.op==='available') return {body:{available:nameOK(data.name)}};
    if(data.op==='begin'){
      // Retain only the latest pending sign-in for a browser.
      for(const [id,t] of tasks) if(t.browser===browser) tasks.delete(id);
      requireValue(tasks.size<4096);
      const nonce=token();
      tasks.set(nonce,{browser,owner,audience,until:Date.now()+600000});
      return {body:{nonce,clientId:audience}};
    }
    const t=tasks.get(data.challenge);
    requireValue(t&&t.browser===browser&&t.owner===owner&&t.audience===audience&&t.until>Date.now());
    if(data.op==='verify'){
      requireValue(!t.subject&&typeof data.credential==='string'&&data.credential.length<8192);
      tasks.delete(data.challenge);
      const subject=await authenticate(data.credential,audience,data.challenge);
      const linked=bySubject.get(subject);
      requireValue(!linked||!banned(linked.owner));
      const proof=token();
      tasks.set(proof,{...t,subject,linked:linked?.owner,until:Date.now()+300000});
      return {body:{proof,returning:!!linked}};
    }
    requireValue(data.op==='finish'&&t.subject);
    if(!t.linked&&!nameOK(data.name)) return {status:409,body:{error:'Choose another username.'}};
    const id=t.linked||owner;
    requireValue(!banned(id));
    const cookie=token();
    transaction(()=>{
      if(!t.linked){
        const p={pet:0,display:'',bio:'',tags:[]};
        db.prepare('INSERT INTO accounts VALUES(?,?,?,?,?,1)').run(owner,t.subject,data.name,JSON.stringify(p),JSON.stringify(cleanBook(data.book)));
      }
      db.prepare('INSERT INTO account_sessions VALUES(?,?,?)').run(digest(browser+':'+cookie),id,Date.now()+30*86400000);
    });
    tasks.delete(data.challenge);
    return {cookie,body:{...describe(id),...book(id)}};
  }
  return {name,identify,describe,action,prune,client,publicProfile(id){
    const row=account(id);
    return row?JSON.parse(row.profile):undefined;
  }};
}
