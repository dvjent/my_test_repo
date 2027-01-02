import {accountStore,validClient} from './accounts.js';
import {friendStore} from './friends.js';
import {engagement} from './engagement.js';
import {defaultTopicLimit} from './topics.js';
import {ruleKey} from './trends.js';
import {analytics} from './analytics.js';
import {countryDiagnostics} from './country.js';
import {activateSix,initTranslation,translationStatus,saveTranslation,testTranslation} from './translation.js';
import {recoveryConfigured,isAdmin,requestReset,validLink,revokeLinks} from './recovery.js';
import {turnConfigured,iceServers} from './turn.js';
import {DatabaseSync} from 'node:sqlite';
import {existsSync,readFileSync,unlinkSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {createHash,createHmac,randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';

const derive=promisify(scrypt);
const {ADMIN_HASH,MODERATION_DB,ANNOUNCED_ADDRESS}=process.env;
delete process.env.ADMIN_HASH;
const configured=/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(ADMIN_HASH||'');
if(ANNOUNCED_ADDRESS && (!MODERATION_DB || MODERATION_DB===':memory:' || !configured))
  throw Error('Run deploy/enable-moderation before deploying');
const db=new DatabaseSync(MODERATION_DB || 'moderation.sqlite');
db.exec(`
  PRAGMA journal_mode=WAL;
  PRAGMA synchronous=FULL;
  CREATE TABLE IF NOT EXISTS reports(
    id INTEGER PRIMARY KEY, time TEXT NOT NULL, reporter TEXT NOT NULL, subject TEXT NOT NULL,
    reason TEXT NOT NULL, blocked INTEGER NOT NULL, reviewed INTEGER DEFAULT 0,
    UNIQUE(time,reporter,subject)
  );
  CREATE INDEX IF NOT EXISTS subjects ON reports(subject);
  CREATE TABLE IF NOT EXISTS blocks(pair TEXT PRIMARY KEY, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS settings(name TEXT PRIMARY KEY,value TEXT NOT NULL);
  INSERT OR IGNORE INTO settings VALUES('media','mediasoup');
  CREATE TABLE IF NOT EXISTS bans(subject TEXT PRIMARY KEY, created TEXT NOT NULL);
`);
db.exec(`CREATE TABLE IF NOT EXISTS affiliates(
  id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL, url TEXT NOT NULL,
  image BLOB, enabled INTEGER NOT NULL, revision TEXT NOT NULL
)`);
// Upgrade existing button rows without replacing saved links or images.
for(const name of ['impressions','clicks']){
  if(!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name=?').get('affiliates',name)){
    db.exec(`ALTER TABLE affiliates ADD COLUMN ${name} INTEGER NOT NULL DEFAULT 0`);
  }
}
// Keep the existing lifetime counters. Minute buckets allow local calendar
// boundaries (including daylight-saving changes) without storing individual events.
db.exec(`
  CREATE TABLE IF NOT EXISTS affiliate_minutes(
    button INTEGER NOT NULL, minute INTEGER NOT NULL,
    impressions INTEGER NOT NULL, clicks INTEGER NOT NULL,
    PRIMARY KEY(button,minute)
  ) WITHOUT ROWID;
  -- Roll expired minutes into quarter hours to preserve local midnight
  -- boundaries even in regions with 30- or 45-minute UTC offsets.
  CREATE TABLE IF NOT EXISTS affiliate_history(
    button INTEGER NOT NULL, minute INTEGER NOT NULL,
    impressions INTEGER NOT NULL, clicks INTEGER NOT NULL,
    PRIMARY KEY(button,minute)
  ) WITHOUT ROWID;
  CREATE TRIGGER IF NOT EXISTS affiliate_archive BEFORE DELETE ON affiliate_minutes
  WHEN EXISTS(SELECT 1 FROM affiliates WHERE id=OLD.button)
  BEGIN
    INSERT INTO affiliate_history VALUES(OLD.button,OLD.minute/15*15,OLD.impressions,OLD.clicks)
    ON CONFLICT(button,minute) DO UPDATE SET
      impressions=impressions+excluded.impressions,clicks=clicks+excluded.clicks;
  END;
  CREATE TRIGGER IF NOT EXISTS affiliate_history_cleanup AFTER DELETE ON affiliates
  BEGIN
    DELETE FROM affiliate_history WHERE button=OLD.id;
  END;
  CREATE TABLE IF NOT EXISTS affiliate_groups(
    button INTEGER NOT NULL, minute INTEGER NOT NULL, dimension TEXT NOT NULL,
    category TEXT NOT NULL, impressions INTEGER NOT NULL, clicks INTEGER NOT NULL,
    PRIMARY KEY(button,minute,dimension,category)
  ) WITHOUT ROWID;
  CREATE TRIGGER IF NOT EXISTS affiliate_groups_cleanup AFTER DELETE ON affiliates
  BEGIN
    DELETE FROM affiliate_groups WHERE button=OLD.id;
  END;
  CREATE TRIGGER IF NOT EXISTS affiliate_count AFTER UPDATE OF impressions,clicks ON affiliates
  BEGIN
    INSERT INTO affiliate_minutes VALUES(
      NEW.id,unixepoch()/60,NEW.impressions-OLD.impressions,NEW.clicks-OLD.clicks
    ) ON CONFLICT(button,minute) DO UPDATE SET
      impressions=impressions+excluded.impressions,clicks=clicks+excluded.clicks;
  END;
  CREATE TRIGGER IF NOT EXISTS affiliate_cleanup AFTER DELETE ON affiliates
  BEGIN
    DELETE FROM affiliate_minutes WHERE button=OLD.id;
  END;
`);
const pruneMinutes=db.prepare('DELETE FROM affiliate_minutes WHERE minute < unixepoch()/60-32*1440');
pruneMinutes.run();
setInterval(()=>pruneMinutes.run(),86400000).unref();
const affiliateWindow=db.prepare(`
  SELECT a.id,coalesce(sum(m.impressions),0) impressions,coalesce(sum(m.clicks),0) clicks
  FROM affiliates a LEFT JOIN affiliate_minutes m
    ON a.id=m.button AND m.minute>=? AND m.minute<?
  GROUP BY a.id ORDER BY a.id
`);
const affiliateTotals=db.prepare('SELECT id,impressions,clicks FROM affiliates');
const dailyBuckets=db.prepare(`
  SELECT button,minute/15*15 bucket,sum(impressions) impressions,sum(clicks) clicks
    FROM affiliate_minutes WHERE minute>=? AND minute<? GROUP BY button,bucket
  UNION ALL SELECT button,minute,impressions,clicks FROM affiliate_history WHERE minute>=? AND minute<?
`);
const groupTotals=db.prepare(`
  SELECT dimension,category,sum(impressions) impressions,sum(clicks) clicks
  FROM affiliate_groups WHERE button=? AND minute>=? AND minute<?
  GROUP BY dimension,category
`);
function dailyOffers(format,start=0,end=Number.MAX_SAFE_INTEGER){
  const lifetime=end===Number.MAX_SAFE_INTEGER && start===0;
  const rows=db.prepare('SELECT id,label,impressions,clicks FROM affiliates ORDER BY id').all();
  const byId=new Map();
  for(const row of rows){
    if(!lifetime) row.impressions=row.clicks=0;
    row.days={};
    row.country=[];
    row.device=[];
    for(const {dimension,...counts} of groupTotals.iterate(row.id,start,end)) row[dimension].push(counts);
    byId.set(row.id,row);
  }
  const dates=new Map();
  for(const {button,bucket,impressions,clicks} of dailyBuckets.iterate(start,end,start,end)){
    const row=byId.get(button);
    if(!dates.has(bucket)) dates.set(bucket,format.format(bucket*60000));
    const day=row.days[dates.get(bucket)]??={impressions:0,clicks:0};
    day.impressions+=impressions;
    day.clicks+=clicks;
    if(!lifetime){
      row.impressions+=impressions;
      row.clicks+=clicks;
    }
  }
  return rows;
}
const countEvent=db.prepare(`UPDATE affiliates SET impressions=impressions+?,clicks=clicks+?
  WHERE enabled AND id=? AND revision=? RETURNING unixepoch()/900*15 AS bucket`);
const countGroup=db.prepare(`INSERT INTO affiliate_groups VALUES(?,?,?,?,?,?)
  ON CONFLICT(button,minute,dimension,category) DO UPDATE SET
    impressions=impressions+excluded.impressions,clicks=clicks+excluded.clicks`);
export function deviceType(headers){
  const ua=headers['user-agent']||'';
  if(/iPad|Tablet|Kindle|Silk\/|PlayBook/i.test(ua)) return 'Tablet';
  if(/Mobile|iPhone|iPod|Windows Phone/i.test(ua) || headers['sec-ch-ua-mobile']==='?1') return 'Mobile';
  if(/Android/i.test(ua)) return 'Tablet';
  if(/Windows NT|Macintosh|X11|CrOS/i.test(ua)) return 'Desktop';
  return 'Unknown';
}
// Keep only coarse labels in the live peer view. Match Chromium variants first.
export function peerClient(headers,device=deviceType(headers)){
  const ua=headers['user-agent']||'';
  const brands=headers['sec-ch-ua']||'';
  const browser=[
    [/Edg(?:e|A|iOS)?\//i,'Edge'],
    [/OPR\/|OPiOS\/|Opera/i,'Opera'],
    [/SamsungBrowser\//i,'Samsung Internet'],
    [/Silk\//i,'Amazon Silk'],
    [/Firefox\/|FxiOS\//i,'Firefox'],
    [/; wv\)/i,'Android WebView'],
    [/Chromium\//i,'Chromium'],
    [/Chrome\/|CriOS\//i,'Chrome'],
    [/Version\/.*Safari\//i,'Safari']
  ].find(([pattern])=>pattern.test(ua))?.[1]||'Unknown';
  const os=[
    [/iPad|Macintosh.*Mobile\//i,'iPadOS'],
    [/iPhone|iPod/i,'iOS'],
    [/Windows Phone/i,'Windows Phone'],
    [/Android/i,'Android'],
    [/CrOS/i,'ChromeOS'],
    [/Windows NT/i,'Windows'],
    [/Macintosh|Mac OS X/i,'macOS'],
    [/Linux/i,'Linux']
  ].find(([pattern])=>pattern.test(ua))?.[1]||'Unknown';
  return {
    device:os==='iPadOS'?'Tablet':device,
    browser:/"Brave"/i.test(brands)?'Brave':browser,os
  };
}
// Deduplicate a display if a click races its visibility notification.
// Only aggregate counters are persisted.
const displays=new Map(),rates=new Map();
setInterval(()=>{rates.clear();displays.clear()},60000).unref();
export function affiliateEvent(browser,id,revision,display,action,country,headers){
  if(!Number.isSafeInteger(id) || typeof revision!=='string' || !/^[a-f0-9]{24}$/.test(revision) ||
     typeof display!=='string' || !/^[a-f0-9-]{36}$/.test(display) ||
     !['view','click','first-click'].includes(action)) return;
  const used=rates.get(browser)||0;
  if(used>=180 || (!used && rates.size>=5000)) return;
  rates.set(browser,used+1);
  const key=id+'-'+display;
  const view=action!=='click' && !displays.has(key);
  if(!view && action==='view') return;
  const impressions=Number(view),clicks=Number(action!=='view');
  // Keep separate aggregates, without recording a visitor or country/device pair.
  db.exec('BEGIN IMMEDIATE');
  try{
    const event=countEvent.get(impressions,clicks,id,revision);
    if(event){
      countGroup.run(id,event.bucket,'country',country||'Unknown',impressions,clicks);
      countGroup.run(id,event.bucket,'device',deviceType(headers),impressions,clicks);
    }
    db.exec('COMMIT');
    if(!event) return;
  }catch(error){
    db.exec('ROLLBACK');
    throw error;
  }
  if(view){
    if(displays.size>=20000) displays.delete(displays.keys().next().value);
    displays.set(key,true);
  }
}
const listOffers=db.prepare(`SELECT id,label,url,enabled,revision,impressions,clicks,image IS NOT NULL AS pictured, CASE WHEN NOT enabled THEN image END AS draft
  FROM affiliates WHERE enabled OR ? ORDER BY id`);
const picture=db.prepare('SELECT image FROM affiliates WHERE id=? AND revision=? AND enabled');
export function affiliateImage(id,revision){
  return picture.get(id,revision)?.image;
}
function buttons(all=false){
  return listOffers.all(Number(all)).map(({id,label,url,enabled,revision,impressions,clicks,pictured,draft})=>({
    ...(all?{impressions,clicks}:{revision}),id,label,url,enabled:Boolean(enabled),image:draft?'data:image/png;base64,'+Buffer.from(draft).toString('base64'):pictured?'/affiliate-image/'+id+'/'+revision:''
  }));
}
export let published=buttons();
function saveButton({id,label,url,image,enabled,remove}){
  if(!Number.isSafeInteger(id) || id<0) return false;
  if(remove===true) return db.prepare('DELETE FROM affiliates WHERE id=?').run(id).changes===1;
  if(typeof label!=='string' || !label.trim() || label.length>80 ||
     typeof enabled!=='boolean' || typeof url!=='string' || url.length>2048) return false;
  let dest;
  try{dest=new URL(url)}catch{return false}
  if(dest.protocol!=='https:' || dest.username || dest.password) return false;
  let png=null;
  if(image){
    if(typeof image!=='string' || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) return false;
    png=Buffer.from(image.slice(22),'base64');
    if(png.length<33 || png.length>90000 || png.toString('hex',0,16)!=='89504e470d0a1a0a0000000d49484452' ||
       png.readUInt32BE(16)!==128 || png.readUInt32BE(20)!==128) return false;
  }
  const values=[label.trim(),dest.href,Number(enabled),randomBytes(12).toString('hex')];
  if(!id) db.prepare('INSERT INTO affiliates(label,url,enabled,revision,image) VALUES(?,?,?,?,?)').run(...values,png);
  else return db.prepare(`UPDATE affiliates SET label=?,url=?,enabled=?,revision=?,
    image=CASE WHEN ? THEN image ELSE ? END WHERE id=?`).run(...values,Number(image===undefined),png,id).changes===1;
  return true;
}
initTranslation(db);
// Start existing installations on Stable once, retaining the previous settings
// for rollback. Subsequent profile selections persist across restarts.
export let videoQuality=JSON.parse(db.prepare("SELECT value FROM settings WHERE name='videoQualityV2'").get()?.value || 'null')
  ?? {profile:'stable',desktop:480,mobile:480,fps:30,adaptive:false,recovery:4};
export let routing=JSON.parse(db.prepare("SELECT value FROM settings WHERE name='routing'").get()?.value || 'null')
  ?? {delay:4000,retry:10,capacity:0};
export const connections=analytics(db);
export const activity=engagement(db);
const connectionSummary=()=>({...connections.snapshot(),capacity:routing.capacity,engagement:activity.snapshot()});
export const applyTranslationRelease=()=>activateSix(db);
const defaults={country:true,gender:true,language:true,topics:true};
const animations=['soft-float','happy-bump','orbit','random'];
export let splash=db.prepare("SELECT value FROM settings WHERE name='splash'").get()?.value;
if(!animations.includes(splash)) splash='soft-float';
export let personalCap=Number(db.prepare("SELECT value FROM settings WHERE name='personalTopicCap'").get()?.value ?? defaultTopicLimit);
export let trendCap=Number(db.prepare("SELECT value FROM settings WHERE name='trendCap'").get()?.value || 0);
// Seed only on first use. An intentionally empty list survives restarts.
const savedRules=db.prepare("SELECT value FROM settings WHERE name='trendRestrictions'").get();
export const restrictions=new Set(savedRules?JSON.parse(savedRules.value):[
  'child exploitation','child porn','csam','sex trafficking','kill you','death threat',
  'bomb threat','free followers','click my link','crypto giveaway','get rich quick'
]);
const saveRules=db.prepare("INSERT OR REPLACE INTO settings VALUES('trendRestrictions',?)");
if(!savedRules) saveRules.run(JSON.stringify([...restrictions]));

const stored=db.prepare("SELECT value FROM settings WHERE name='filters'").get();
export let filters={...defaults,...(stored?JSON.parse(stored.value):{})};
const readMode=db.prepare("SELECT value FROM settings WHERE name='media'");
export function mediaMode(){
  return readMode.get().value;
}
// Switch the existing production installation once. Subsequent admin choices persist.
function saveMode(mode){
  db.prepare("UPDATE settings SET value=? WHERE name='media'").run(mode);
}
if(ANNOUNCED_ADDRESS==='199.19.74.162' && MODERATION_DB==='/data/moderation.sqlite'){
  db.exec(`BEGIN IMMEDIATE;
    UPDATE settings SET value='mediasoup' WHERE name='media'
      AND NOT EXISTS(SELECT 1 FROM settings WHERE name='media18Applied');
    INSERT OR IGNORE INTO settings VALUES('media18Applied','1');
    COMMIT;`);
}
const insert=db.prepare('INSERT OR IGNORE INTO reports(time,reporter,subject,reason,blocked) VALUES(?,?,?,?,?)');
const addBlock=db.prepare('INSERT OR REPLACE INTO blocks VALUES(?,?)');
const checkBlock=db.prepare('SELECT 1 FROM blocks WHERE pair=? AND expires>?');
const checkBan=db.prepare('SELECT 1 FROM bans WHERE subject=?');
const pair=(a,b)=>[a,b].sort().join(':');
export const blocked=(a,b)=>!!checkBlock.get(pair(a,b),Date.now());
export const banned=user=>!!checkBan.get(user);
export const accounts=accountStore(db,banned);
export const friends=friendStore(db,blocked,banned,accounts);
setInterval(()=>accounts.prune(),60000).unref();
setInterval(()=>friends.prune(),3600000).unref();
const expire=db.prepare('DELETE FROM blocks WHERE expires<=?');
expire.run(Date.now());
setInterval(()=>expire.run(Date.now()),60000).unref();

export function record(reporter,subject,reason,block,time=new Date().toISOString()){
  db.exec('BEGIN');
  try{
    const added=reason && insert.run(time,reporter,subject,reason,Number(block));
    const until=Date.parse(time)+86400000;
    if(block && until>Date.now()){
      addBlock.run(pair(reporter,subject),until);
      friends.remove(reporter,subject);
    }
    db.exec('COMMIT');
    return added?.changes ? added.lastInsertRowid : null;
  }catch(err){
    db.exec('ROLLBACK');
    throw err;
  }
}
if(MODERATION_DB && MODERATION_DB!==':memory:'){
  const file=join(dirname(MODERATION_DB),'legacy.jsonl');
  if(existsSync(file)){
    for(const line of readFileSync(file,'utf8').split('\n')){
      if(!line) continue;
      const r=JSON.parse(line);
      if(r.event==='partner-report') record(r.reporter,r.subject,r.reason,r.blocked,r.time);
    }
    unlinkSync(file);
  }
}

// An explicit server-side rotation supersedes the password stored in SQLite.
const bootstrap=createHash('sha256').update(ADMIN_HASH||'').digest('hex');
const storedLogin=db.prepare("SELECT value FROM settings WHERE name='adminPassword'").get();
const account=storedLogin && JSON.parse(storedLogin.value);
let activeHash=account?.bootstrap===bootstrap?account.hash:ADMIN_HASH;
function compromised(value){
  return createHash('sha256').update(value.slice(0,16)).digest('hex')===
    '836ddaae6afe2ea62c89a79ab78ea7734a91343b243767dadc1549d71593ee44';
}
const validMinutes=value=>Number.isInteger(value) && value>=1 && value<=1440;
const savedMinutes=Number(db.prepare("SELECT value FROM settings WHERE name='adminIdleMinutes'").get()?.value);
let idleMs=(validMinutes(savedMinutes)?savedMinutes:120)*60000;
db.exec('CREATE TABLE IF NOT EXISTS admin_sessions (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL)');
const pruneSessions=db.prepare('DELETE FROM admin_sessions WHERE expires<=?');
pruneSessions.run(Date.now());
// Bind each opaque cookie to the current credential without storing the cookie.
const sessionKey=token=>createHmac('sha256',activeHash).update(token).digest('hex');
const session=db.prepare('SELECT expires FROM admin_sessions WHERE digest=?');
const renew=db.prepare(`UPDATE admin_sessions SET expires=max(expires,?)
  WHERE digest=? AND expires>? RETURNING expires`);
const removeSession=db.prepare('DELETE FROM admin_sessions WHERE digest=?');
let attempts=[], checking=false;
const validSession=token=>token && session.get(sessionKey(token))?.expires>Date.now();
const list=db.prepare(`SELECT r.id,r.time,r.reason,r.blocked,r.reviewed,
  substr(r.reporter,1,12) reporter,substr(r.subject,1,12) subject,
  b.created banned,(SELECT count(DISTINCT reporter) FROM reports WHERE subject=r.subject) reporters
  FROM reports r LEFT JOIN bans b ON r.subject=b.subject
  WHERE (?='all' OR (?='open' AND reviewed=0) OR (?='banned' AND b.subject IS NOT NULL))
  ORDER BY CASE WHEN ?='open' AND r.reason IN ('underage','harassment') THEN 0 ELSE 1 END,
    r.id DESC LIMIT 26 OFFSET ?`);
export async function admin(req,res,path,disconnect,filtersChanged,translationChanged,offersChanged,trendOverview,pairedPeers,waitingPeers,blockPeers,recheckPair){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Type','application/json');
  const reply=(code,data={})=>res.writeHead(code).end(JSON.stringify(data));
  const secure=!!ANNOUNCED_ADDRESS || req.headers['x-forwarded-proto']==='https';
  const cookie=(value,age)=>res.setHeader('Set-Cookie',
    `moderator=${value}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${age}${secure?'; Secure':''}`);
  if(!configured) return reply(503);
  if(req.method!=='POST' || req.headers.origin!==(secure?'https://':'http://')+req.headers.host ||
     req.headers['content-type']!=='application/json') return reply(403);
  const token=req.headers.cookie?.match(/(?:^|; *)moderator=([a-f0-9]{64})(?:;|$)/)?.[1];
  if(!['login','forgot','reset'].includes(path) && !validSession(token)) return reply(401);
  let body='',data;
  try{
    req.setEncoding("utf8");
    for await(const chunk of req){
      body+=chunk;
      if(body.length>(path==='affiliate'?128000:path==='topics'?1048576:2048)) return reply(413);
    }
    data=JSON.parse(body);
    if(!data || typeof data!=='object') return reply(400);
  }catch{return reply(400);}
  if(path==='google-client'){
    if(data.id!==undefined){
      if(process.env.GOOGLE_CLIENT_ID||!validClient(data.id)) return reply(400);
      db.prepare("INSERT OR REPLACE INTO settings VALUES('googleClientId',?)").run(data.id);
    }
    return reply(200,{id:accounts.client(),fixed:!!process.env.GOOGLE_CLIENT_ID});
  }
  if(path==='forgot') return reply(requestReset(data.email));
  if(['login','change','reset'].includes(path)){
    const reset=path==='reset';
    attempts=attempts.filter(t=>t>Date.now()-60000);
    if(reset && !validLink(data.token)) return reply(410);
    if(checking || (!reset && attempts.length>=8)) return reply(429);
    checking=true;
    try{
      if(!reset){
        if(typeof data.password!=='string') return reply(400);
        if(path==='login' && !isAdmin(data.email)) return reply(401);
        attempts.push(Date.now());
        const [salt,hex]=activeHash.split(':');
        const result=await derive(data.password,salt,32);
        if(compromised(data.password) || !timingSafeEqual(result,Buffer.from(hex,'hex')))
          return reply(path==='login'?401:422);
      }
      if(path!=='login'){
        const value=data.newPassword;
        if(typeof value!=='string' || value.length<12 || value.length>128 || compromised(value)) return reply(400);
        const salt=randomBytes(16).toString('hex');
        const hash=salt+':'+(await derive(value,salt,32)).toString('hex');
        if(reset && !validLink(data.token)) return reply(410);
        if(!reset && !validSession(token)) return reply(401);
        db.prepare("INSERT OR REPLACE INTO settings VALUES('adminPassword',?)").run(JSON.stringify({bootstrap,hash}));
        activeHash=hash;
        db.exec('DELETE FROM admin_sessions');
        revokeLinks();
        attempts=[];
        cookie('',0);
        return reply(200);
      }
    }finally{checking=false;}
    pruneSessions.run(Date.now());
    if(token) removeSession.run(sessionKey(token));
    const key=randomBytes(32).toString('hex');
    db.prepare('INSERT INTO admin_sessions VALUES(?,?)').run(sessionKey(key),Date.now()+idleMs);
    cookie(key,idleMs/1000);
    return reply(200);
  }
  if(!validSession(token)) return reply(401);
  if(path==='session-timeout'){
    if(!validMinutes(data.minutes)) return reply(400);
    const next=data.minutes*60000;
    const now=Date.now();
    const digest=sessionKey(token);
    db.exec('BEGIN IMMEDIATE');
    try{
      // Preserve elapsed inactivity in other sessions. Never revive expired ones.
      pruneSessions.run(now);
      const saved=db.prepare('UPDATE admin_sessions SET expires=? WHERE digest=?').run(now+next,digest);
      if(!saved.changes){
        db.exec('ROLLBACK');
        return reply(401);
      }
      db.prepare('UPDATE admin_sessions SET expires=expires+? WHERE digest<>?').run(next-idleMs,digest);
      pruneSessions.run(now);
      db.prepare("INSERT OR REPLACE INTO settings VALUES('adminIdleMinutes',?)").run(String(data.minutes));
      db.exec('COMMIT');
    }catch{
      db.exec('ROLLBACK');
      return reply(500);
    }
    idleMs=next;
    cookie(token,idleMs/1000);
    return reply(200,{minutes:data.minutes});
  }
  if(path==='activity'){
    const now=Date.now();
    const {age}=data;
    if(!Number.isSafeInteger(age) || age<0 || age>=idleMs) return reply(400);
    const row=renew.get(now+idleMs-age,sessionKey(token),now);
    if(!row) return reply(401);
    cookie(token,Math.ceil((row.expires-now)/1000));
    return reply(200);
  }
  if(path==='logout'){
    if(token) removeSession.run(sessionKey(token));
    cookie('',0);
    return reply(200);
  }
  if(path==='topics'){
    if(data.action==='import'){
      const {add,remove}=data;
      if(![add,remove].every(list=>Array.isArray(list) &&
           list.every(key=>typeof key==='string' && key && key===ruleKey(key)))) return reply(422);
      if(add.some(key=>restrictions.has(key)) || remove.some(key=>!restrictions.has(key))) return reply(409);
      const next=new Set(restrictions);
      for(const key of remove) next.delete(key);
      for(const key of add) next.add(key);
      saveRules.run(JSON.stringify([...next]));
      restrictions.clear();
      for(const key of next) restrictions.add(key);
    }else if(data.action==='personal'){
      if(!Number.isSafeInteger(data.cap) || data.cap<0) return reply(422);
      db.prepare("INSERT OR REPLACE INTO settings VALUES('personalTopicCap',?)").run(String(data.cap));
      personalCap=data.cap;
    }else if(data.action==='cap'){
      if(!Number.isSafeInteger(data.cap) || data.cap<0) return reply(422);
      db.prepare("INSERT OR REPLACE INTO settings VALUES('trendCap',?)").run(String(data.cap));
      trendCap=data.cap;
    }else if(data.action!==undefined){
      const key=ruleKey(data.label);
      if(!key || !['restrict','remove'].includes(data.action)) return reply(422);
      const updated=new Set(restrictions);
      if(data.action==='restrict') updated.add(key);
      else updated.delete(key);
      saveRules.run(JSON.stringify([...updated]));
      restrictions.clear();
      for(const item of updated) restrictions.add(item);
    }
    return reply(200,{personalCap,cap:trendCap,rules:[...restrictions].sort(),active:trendOverview(data.action)});
  }
  if(path==='affiliate-stats'){
    const {start,end}=data;
    const all=start===undefined && end===undefined;
    if(!all && (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
       start>=end || end-start>31*1440)) return reply(400);
    if(data.daily===true){
      if(typeof data.zone!=='string' || data.zone.length>80) return reply(400);
      let format;
      try{format=new Intl.DateTimeFormat('sv-SE',{timeZone:data.zone})}catch{return reply(400)}
      return reply(200,dailyOffers(format,start,end));
    }
    return reply(200,all?affiliateTotals.all():affiliateWindow.all(start,end));
  }
  if(path==='affiliates') return reply(200,buttons(true));
  if(path==='affiliate'){
    if(!saveButton(data)) return reply(422);
    published=buttons();
    offersChanged();
    return reply(200,buttons(true));
  }
  if(path==='turn-test'){
    if(!turnConfigured()) return reply(409);
    return reply(200,{iceServers:iceServers()});
  }
  if(path==='country-check'){
    return reply(200,countryDiagnostics(req,typeof data.ip==='string'?data.ip.trim():''));
  }
  if(path==='blocks'){
    const rows=db.prepare('SELECT rowid AS id,pair,expires FROM blocks WHERE expires>? ORDER BY expires DESC').all(Date.now());
    return reply(200,rows.map(({id,pair,expires})=>({
      id,expires,browsers:pair.split(':').map(user=>({label:user.slice(0,12),peers:blockPeers(user)}))
    })));
  }
  if(path==='unblock'){
    const {id,expires}=data;
    if(!Number.isSafeInteger(id) || !Number.isSafeInteger(expires)) return reply(400);
    // A new block can replace the one the moderator was looking at.
    const removed=db.prepare('DELETE FROM blocks WHERE rowid=? AND expires=? AND expires>? RETURNING pair')
      .get(id,expires,Date.now());
    if(removed) recheckPair(removed.pair.split(':'));
    return reply(200,{removed:!!removed});
  }
  if(path==='paired-peers'){
    const pairs=pairedPeers();
    return reply(200,data.includeWaiting===true?{pairs,waiting:waitingPeers()}:pairs);
  }
  if(path==='connections') return reply(200,connectionSummary());
  if(path==='translation-status') return reply(200,translationStatus());
  if(path==='translation-test'){
    await testTranslation();
    return reply(200,translationStatus());
  }
  if(path==='translation'){
    const saved=await saveTranslation(db,data,()=>validSession(token));
    if(saved) translationChanged();
    return reply(200,{...translationStatus(),saved});
  }
  if(path==='filters'){
    if(Object.keys(defaults).some(key=>typeof data[key]!=='boolean')) return reply(400);
    const next=Object.fromEntries(Object.keys(defaults).map(key=>[key,data[key]]));
    db.prepare("INSERT OR REPLACE INTO settings VALUES('filters',?)").run(JSON.stringify(next));
    filters=next;
    filtersChanged();
    return reply(200,{filters});
  }
  if(path==='splash'){
    if(!animations.includes(data.splash)) return reply(400);
    db.prepare("INSERT OR REPLACE INTO settings VALUES('splash',?)").run(data.splash);
    splash=data.splash;
    return reply(200,{splash});
  }
  if(path==='video-quality'){
    const {profile,desktop,mobile,fps,adaptive,recovery}=data;
    if((profile==='stable' && adaptive) || !['stable','high','balanced','economy'].includes(profile) || ![360,480,720].includes(desktop) ||
       ![360,480,720].includes(mobile) || ![15,24,30].includes(fps) ||
       typeof adaptive!=='boolean' || ![4,8].includes(recovery)) return reply(400);
    const next={profile,desktop,mobile,fps,adaptive,recovery};
    db.prepare("INSERT OR REPLACE INTO settings VALUES('videoQualityV2',?)").run(JSON.stringify(next));
    videoQuality=next;
    return reply(200,next);
  }
  if(path==='routing'){
    const {delay,retry,capacity}=data;
    if(![0,1000,2000,3000,4000].includes(delay) || ![0,10,30,60,120].includes(retry) ||
       !Number.isInteger(capacity) || capacity<0 || capacity>1000000) return reply(400);
    const next={delay,retry,capacity};
    db.prepare("INSERT OR REPLACE INTO settings VALUES('routing',?)").run(JSON.stringify(next));
    routing=next;
    return reply(200,routing);
  }
  if(path==='mode'){
    if(!['p2p','mediasoup'].includes(data.mode)) return reply(400);
    if(data.mode==='p2p' && !turnConfigured()) return reply(409);
    saveMode(data.mode);
    return reply(200,{mode:mediaMode()});
  }
  if(path==='reports'){
    const {filter,page}=data;
    if(!['open','all','banned'].includes(filter)||!Number.isSafeInteger(page)||page<0||page>1000000) return reply(400);
    return reply(200,{splash,idleMinutes:idleMs/60000,geo:countryDiagnostics(req),connections:connectionSummary(),routing,videoQuality,translation:translationStatus(),recoveryConfigured,filters,mode:mediaMode(),turn:turnConfigured(),rows:list.all(filter,filter,filter,filter,page*25)});
  }
  if(path==='feed-stream')return streamGrid(data,token,res,reply);
  return moderate(path,data,token,disconnect,reply);
}

// Match-scoped handles expire on separation. A later pairing gets fresh handles.
const activeFeeds=new Map();
export function registerFeeds(match){
  if(match.friendship || match.controller.signal.aborted || activeFeeds.has(match))return;
  const entries=match.peers.map(peer=>reviewEntry(peer));
  activeFeeds.set(match,{entries,started:Date.now()});
  match.controller.signal.addEventListener('abort',()=>activeFeeds.delete(match),{once:true});
}
function reviewEntry(peer){
  const match=peer.match;
  if(peer.review?.match===match)return peer.review;
  const entry={peer,match,handle:randomBytes(16).toString('hex')};
  peer.review=entry;
  match.controller.signal.addEventListener('abort',()=>{
    stopView(entry);
    liveReports.delete(entry.id);
    if(peer.review===entry)delete peer.review;
  },{once:true});
  return entry;
}
function eligible(entry){
  return entry && entry.match===entry.peer.match && !entry.match.friendship &&
    !entry.match.controller.signal.aborted && entry.peer.ws.readyState===1 && !banned(entry.peer.user);
}
function renewView(entry){
  clearTimeout(entry.view.timer);
  entry.view.timer=setTimeout(()=>stopView(entry),3000);
}
function configureView(entry,fps){
  const v=entry.view;
  if(v.fps===fps)return;
  v.fps=fps;
  v.next=0;
  entry.peer.send({event:'moderating',match:entry.match.id,on:true,key:v.key,fps});
}
function openView(entry,owner,grid){
  entry.view={owner,grid,key:randomBytes(16).toString('hex'),time:0};
  if(grid)entry.view.readers=new Map();
  else configureView(entry,4);
  renewView(entry);
}
function releaseReader(entry,id){
  const readers=entry.view?.readers;
  if(!readers?.has(id))return;
  clearTimeout(readers.get(id).timer);
  readers.delete(id);
  if(!readers.size)stopView(entry);
  else configureView(entry,[...readers.values()].some(r=>r.large)?10:5);
}
function gridRequest(path,data,owner,actor,reply,stream){
  if(typeof data.grid!=='string'||!/^[a-f0-9-]{36}$/.test(data.grid))return reply(400);
  const id=owner+data.grid;
  const rows=[];
  for(const [match,{entries,started}] of activeFeeds){
    if(path==='close-feeds'){
      for(const e of entries)releaseReader(e,id);
      continue;
    }
    if(match.friendship || !entries.every(eligible))continue;
    const members=entries.map(e=>{
      const subject=e.peer.user;
      const member={handle:e.handle,name:accounts.name(subject)};
      if(!e.view)openView(e,owner,data.grid);
      const readers=e.view.readers;
      if(!readers)return {...member,busy:true};
      const opening=!readers.has(id);
      if(opening){
        logFeed(subject,'Viewer opened',actor);
        readers.set(id,{});
      }
      const reader=readers.get(id);
      reader.large=data.expanded===e.handle;
      reader.send=stream;
      reader.visible=!data.expanded||reader.large;
      clearTimeout(reader.timer);
      reader.timer=setTimeout(()=>releaseReader(e,id),3000);
      configureView(e,[...readers.values()].some(r=>r.large)?10:5);
      renewView(e);
      if(stream)return member;
      return {...member,frame:!opening && reader.visible && Date.now()-e.view.time<2200?e.view.frame:null};
    });
    rows.push({members,seconds:Math.floor((Date.now()-started)/1000)});
  }
  return reply(200,{rows});
}
// Deliver new frames as they arrive, without adding a network round trip per frame.
function streamGrid(data,token,res,reply){
  if(typeof data.grid!=='string'||!/^[a-f0-9-]{36}$/.test(data.grid))return reply(400);
  const owner=sessionKey(token),actor='Admin '+owner.slice(0,8);
  res.writeHead(200,{'Content-Type':'application/x-ndjson','X-Accel-Buffering':'no','Cache-Control':'private, no-store, no-transform'});
  function send(value){
    if(res.destroyed||res.writableEnded||res.writableLength>256000)return;
    if(!validSession(token)){res.end();return}
    res.write(JSON.stringify(value)+'\n');
  }
  function refresh(){
    if(res.destroyed||res.writableEnded||!validSession(token))return res.end();
    gridRequest('live-feeds',data,owner,actor,(_,result)=>send(result),send);
  }
  const timer=setInterval(refresh,750);
  res.once('close',()=>{
    clearInterval(timer);
    const id=owner+data.grid;
    for(const {entries} of activeFeeds.values())for(const e of entries)
      if(e.view?.readers?.get(id)?.send===send)releaseReader(e,id);
  });
  refresh();
}
function feedTarget(data,owner){
  for(const {entries} of activeFeeds.values()){
    const entry=entries.find(e=>e.handle===data.handle);
    if(entry && entries.every(eligible) && entry.view?.readers?.has(owner+data.grid))return entry;
  }
}
const liveReports=new Map();
function stopView(entry){
  if(!entry?.view) return;
  clearTimeout(entry.view.timer);
  entry.view.readers?.forEach(r=>clearTimeout(r.timer));
  entry.view=null;
  entry.peer.send({event:'moderating',match:entry.match.id,on:false});
}
export function flagLive(id,peer){
  const match=peer.match;
  if(!id || !match || match.friendship) return;
  const entry=reviewEntry(peer);
  entry.id=id;
  liveReports.set(id,entry);
}
export function liveFrame(peer,msg){
  const entry=peer.review,v=entry?.view;
  const now=Date.now();
  // Allow one frame of network jitter without allowing sustained bursts.
  const period=1000/(v?.fps||4);
  if(!v || entry.match!==peer.match || msg.match!==entry.match.id || msg.key!==v.key ||
     now+period<v.next || typeof msg.data!=='string' || msg.data.length>96000 ||
     !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(msg.data)) return;
  v.next=Math.max(now,v.next)+period;
  v.time=now;
  v.frame=msg.data;
  v.readers?.forEach(reader=>{
    if(reader.visible && reader.send && (reader.large || v.fps===5 || now>=(reader.next||0))){
      reader.next=now+150;
      reader.send({handle:entry.handle,frame:v.frame});
    }
  });
}
db.exec(`CREATE TABLE IF NOT EXISTS suspensions(subject TEXT PRIMARY KEY, until_ms INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS enforcement(id INTEGER PRIMARY KEY, report INTEGER, action TEXT, actor TEXT, time TEXT, detail TEXT);`);
const expired=db.prepare('SELECT subject FROM suspensions WHERE until_ms<=?');
function expireSuspensions(){
  for(const {subject} of expired.all(Date.now())){
    db.prepare('DELETE FROM bans WHERE subject=?').run(subject);
    db.prepare('DELETE FROM suspensions WHERE subject=?').run(subject);
  }
}
expireSuspensions();
setInterval(expireSuspensions,1000).unref();
const auditRow=db.prepare('INSERT INTO enforcement(report,action,actor,time,detail) VALUES(?,?,?,?,?)');
// Store only audit metadata. Negative IDs identify direct actions without creating user reports.
db.exec(`CREATE TABLE IF NOT EXISTS feed_events(id INTEGER PRIMARY KEY,subject TEXT NOT NULL,
  action TEXT NOT NULL,actor TEXT NOT NULL,time TEXT NOT NULL,detail TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS feed_subject ON feed_events(subject,action);`);
const feedRow=db.prepare('INSERT INTO feed_events(subject,action,actor,time,detail) VALUES(?,?,?,?,?)');
function logFeed(subject,action,actor,detail=''){
  feedRow.run(subject,action,actor,new Date().toISOString(),detail);
}
function moderate(path,data,token,disconnect,reply){
  const owner=sessionKey(token);
  const actor='Admin '+owner.slice(0,8);
  const {id}=data;
  if(path==='live-feeds'||path==='close-feeds')return gridRequest(path,data,owner,actor,reply);
  const audit=(action,detail='')=>auditRow.run(id,action,actor,new Date().toISOString(),detail);
  if(path==='audit-log'){
    if(data.id!==undefined&&!Number.isSafeInteger(id)) return reply(400);
    return reply(200,{rows:db.prepare(`SELECT report,action,actor,time,detail,reason,substr(subject,1,12) subject FROM (
      SELECT e.report,e.action,e.actor,e.time,e.detail,r.reason,r.subject FROM enforcement e JOIN reports r ON r.id=e.report
      UNION ALL SELECT NULL,action,actor,time,detail,'live',subject FROM feed_events)
      WHERE ? IS NULL OR subject=(SELECT subject FROM reports WHERE id=?)
      ORDER BY time DESC LIMIT 150`).all(id??null,id??null)});
  }
  if(path==='live-queue'){
    const rows=list.all('open','open','open','open',0);
    for(const id of liveReports.keys())if(!rows.some(r=>r.id===id)){
      const row=db.prepare('SELECT id,time,reason,reviewed FROM reports WHERE id=? AND reviewed=0').get(id);
      if(row) rows.push(row);
    }
    return reply(200,{rows:rows.map(row=>{
      const entry=liveReports.get(row.id);
      const subject=db.prepare('SELECT subject FROM reports WHERE id=?').get(row.id).subject;
      return {...row,live:!!entry,name:accounts.name(subject),scope:accounts.publicProfile(subject)?'Account':'Guest browser',
        warnings:db.prepare("SELECT count(*) n FROM feed_events WHERE subject=? AND action='Warning'").get(subject).n + db.prepare("SELECT count(*) n FROM enforcement e JOIN reports r ON e.report=r.id WHERE r.subject=? AND e.action='Warning'").get(subject).n};
    })});
  }
  if(path==='restrictions'){
    return reply(200,{rows:db.prepare(`SELECT b.subject,b.created,s.until_ms,coalesce(
        (SELECT -id FROM feed_events WHERE subject=b.subject AND action IN ('Ban','Suspension') AND time=b.created ORDER BY id DESC LIMIT 1),
        (SELECT max(id) FROM reports WHERE subject=b.subject)) id FROM bans b
      LEFT JOIN suspensions s ON s.subject=b.subject ORDER BY b.created DESC`).all().map(({subject,...r})=>({...r,name:accounts.name(subject),
        scope:accounts.publicProfile(subject)?'Account':'Guest browser',subject:subject.slice(0,12)}))});
  }
  const direct=data.handle!==undefined;
  const lift=path==='unban' && Number.isSafeInteger(id) && id<0;
  if(direct && (!['warn','ban','suspend'].includes(path)||id!==undefined))return reply(400);
  if(!direct && !Number.isSafeInteger(id))return reply(400);
  const entry=direct?feedTarget(data,owner):liveReports.get(id);
  if(direct && !entry)return reply(409);
  const report=direct?{subject:entry.peer.user}:lift?
    db.prepare(`SELECT b.subject FROM feed_events f JOIN bans b ON b.subject=f.subject AND b.created=f.time
      WHERE f.id=? AND f.action IN ('Ban','Suspension')`).get(-id):
    db.prepare('SELECT subject,reviewed FROM reports WHERE id=?').get(id);
  if(!report)return reply(404);
  if(path==='view'||path==='frame'||path==='hide'){
    if(!entry || report.reviewed || entry.peer.user!==report.subject || entry.peer.match!==entry.match ||
       entry.match.friendship || entry.peer.ws.readyState!==1) return reply(200,{ended:true});
    if(path==='view'){
      if(entry.view && (entry.view.owner!==owner || entry.view.readers)) return reply(200,{busy:true});
      stopView(entry);
      audit('Viewer opened');
      openView(entry,owner);
    }
    const v=entry.view;
    if(!v || v.grid || v.owner!==owner || (path!=='view' && v.key!==data.key)) return reply(200,{ended:true});
    if(path==='hide'){stopView(entry);return reply(200);}
    configureView(entry,data.expanded===true?10:4);
    renewView(entry);
    return reply(200,{key:v.key,frame:Date.now()-v.time<1100?v.frame:null});
  }
  if(!['warn','review','ban','suspend','unban'].includes(path)) return reply(404);
  if(path==='warn'&&(!entry||report.reviewed||typeof data.message!=='string'||!data.message.trim()||data.message.length>240))return reply(409);
  if(path==='suspend'&&(![1,24,168].includes(data.hours)||banned(report.subject)))return reply(409);
  if(data.openOnly && report.reviewed) return reply(409);
  const at=new Date().toISOString();
  const decision=(action,detail='')=>direct||lift?feedRow.run(report.subject,action,actor,at,detail):audit(action,detail);
  db.exec('BEGIN');
  try{
    if(path==='ban'||path==='suspend'){
      db.prepare('INSERT OR REPLACE INTO bans VALUES(?,?)').run(report.subject,at);
      if(path==='suspend')db.prepare('INSERT INTO suspensions VALUES(?,?)').run(report.subject,Date.now()+data.hours*3600000);
      else db.prepare('DELETE FROM suspensions WHERE subject=?').run(report.subject);
      decision(path==='ban'?'Ban':'Suspension',path==='ban'?'Until lifted':data.hours+'h');
    }else if(path==='unban'){
      db.prepare('DELETE FROM bans WHERE subject=?').run(report.subject);
      db.prepare('DELETE FROM suspensions WHERE subject=?').run(report.subject);
      decision('Restriction lifted');
    }else if(path==='warn')decision('Warning',data.message.trim());
    else audit('Reviewed');
    if(!direct&&!lift)db.prepare('UPDATE reports SET reviewed=1 WHERE id=?').run(id);
    db.exec('COMMIT');
  }catch(err){db.exec('ROLLBACK');throw err}
  if(!entry?.view?.grid || path==='ban'||path==='suspend')stopView(entry);
  if(path==='warn') entry.peer.send({event:'moderatorWarning',message:data.message.trim()});
  if(path==='ban'||path==='suspend') disconnect(report.subject,path==='suspend');
  return reply(200);
}
