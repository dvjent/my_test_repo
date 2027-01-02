import {layerPolicy} from './analytics.js';
import {upgrades} from './upgrade.js';
import {contactKey} from './guest.js';
import {recentPairs,scoreMatch,waitHistory} from './matching.js';
import {topicPresence} from './trends.js';
import {readingLanguages,translateIncoming} from './translation.js';
import {monitorTurn,turnHealth} from './turn-health.js';
import {turnConfigured,iceServers} from './turn.js';
import {dirname} from 'node:path';
import {countryBuild,scheduleCountryUpdates,peerAddress,detectCountry} from './country.js';
import {countries,topicKey,preferences,accepts,languageMatch,fallbackSeconds} from './topics.js';
import {accounts,friends,activity,deviceType,peerClient,splash,personalCap,trendCap,restrictions,affiliateEvent,published,affiliateImage,connections,applyTranslationRelease,admin,blocked,banned,record,flagLive,registerFeeds,liveFrame,routing,videoQuality,mediaMode,filters} from './moderation.js';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {createHash, createHmac, randomInt, randomUUID} from 'node:crypto';
import {WebSocketServer} from 'ws';
import {createWorker} from 'mediasoup';

const env = process.env;
if(env.ANNOUNCED_ADDRESS && env.MODERATION_DB) scheduleCountryUpdates(dirname(env.MODERATION_DB));
const valid = Boolean(env.HELLO_SECRET && createHash('sha256').update(env.HELLO_SECRET).digest('hex') === env.HELLO_SHA256);
delete env.HELLO_SECRET;
delete env.HELLO_SHA256;
const worker = await createWorker();
let cpu,lastUsage;
async function measureWorker(){
  try{
    const {ru_utime,ru_stime}=await worker.getResourceUsage();
    const now=performance.now(),used=ru_utime+ru_stime;
    if(lastUsage) cpu=Math.round(100*(used-lastUsage.used)/(now-lastUsage.now));
    lastUsage={now,used};
  }catch{cpu=undefined}
}
measureWorker();
setInterval(measureWorker,5000).unref();
worker.once('died', () => process.exit(1));
const media = await worker.createWebRtcServer({
  listenInfos: ['udp','tcp'].map(protocol => ({
    protocol, ip:'0.0.0.0', announcedAddress: env.ANNOUNCED_ADDRESS || '127.0.0.1', port:Number(env.MEDIA_PORT || 40000)
  }))
});
const router = await worker.createRouter({mediaCodecs:[
  {kind:'audio',mimeType:'audio/opus',clockRate:48000,channels:2},
  {kind:'video',mimeType:'video/VP8',clockRate:90000}
]});
// Ship the native dataset with the picker so opening it never requires a CDN.
const emojiMart = [
  '/*',readFileSync('node_modules/emoji-mart/LICENSE'),readFileSync('node_modules/@emoji-mart/data/LICENSE'),'*/',
  readFileSync('node_modules/emoji-mart/dist/module.js'),
  'export const nativeData = '+readFileSync(new URL(import.meta.resolve('@emoji-mart/data')))+';'
].join('\n');
const emojiFontDir='node_modules/@fontsource/noto-color-emoji';
const files = new Map([
  ['/emoji-font-license.txt',['text/plain',readFileSync(emojiFontDir+'/LICENSE')]],
  ...['','-svg'].map(suffix=>['/noto-emoji'+suffix+'.woff2',
    ['font/woff2',readFileSync(emojiFontDir+'/files/noto-color-emoji-emoji-400-normal'+suffix+'.woff2')]]),
  ['/emoji-mart.js',['text/javascript',emojiMart]],
  ['/favicon.svg',['image/svg+xml',readFileSync('favicon.svg')]],
  ['/privacy',['text/html',readFileSync('privacy.html')]],
  ['/admin',['text/html',readFileSync('admin.html')]],
  ['/admin/moderation',['text/html',readFileSync('admin.html')]],
  ['/admin/',['text/html',readFileSync('admin.html')]],
  ['/topic-import.bundle.js',['text/javascript',readFileSync('topic-import.bundle.js')]],
  ['/snapshot-privacy.js',['text/javascript',readFileSync('snapshot-privacy.js')]],
  ['/age.js',['text/javascript',readFileSync('age.js')]],
  ['/theme.js',['text/javascript',readFileSync('theme.js')]],
  ['/admin.js',['text/javascript',readFileSync('admin.js')]],
  ['/', ['text/html',readFileSync('index.html')]],
  ['/client.js',['text/javascript',readFileSync('client.js')]],
  ['/secret-status',['application/json', JSON.stringify({valid})]]
]);
// Lobby viewers can watch aggregate counts without taking a chat slot.
const online = new Set();
const subscribers = new Set();
let offerVersion=randomUUID();
let presenceTimer;
function schedulePresence(){
  // Coalesce bursts of edits across tabs into one presence update.
  presenceTimer??=setTimeout(()=>{presenceTimer=null;broadcast()},100);
}
const trends=topicPresence(schedulePresence,restrictions,()=>personalCap);
function snapshot(){
  return 'data: '+JSON.stringify({offerVersion,splash,personalCap,trending:filters.topics?trends.ranking(trendCap || Infinity):[],online:activity.online,waiting:waiting.size,mode:turnConfigured()?mediaMode():'mediasoup',filters,translation:readingLanguages()})+'\n\n';
}
function broadcast(data=snapshot()){
  for(const res of subscribers){
    if(!res.write(data)) res.destroy();
  }
}
setInterval(()=>broadcast(': keepalive\n\n'),20000).unref();
// Keep anonymous browser identity across Stop/Start. Never expose it to partners.
function browserId(req){
  return req.headers.cookie?.match(/(?:^|; *)chat_id=([a-f0-9-]{36})(?:;|$)/)?.[1];
}
// Session-only self-declaration. No birth date or identity documents.
const ageKey=randomUUID();
const declaration=id=>createHmac('sha256',ageKey).update(id).digest('hex');
function declared(req){
  const id=browserId(req);
  return !!id && req.headers.cookie.split(/; */).includes('adult_session='+declaration(id));
}
const loginCookie=req=>req.headers.cookie?.match(/(?:^|; *)claim_session=([a-f0-9]{64})(?:;|$)/)?.[1];
const identity=req=>accounts.identify(browserId(req)||randomUUID(),loginCookie(req));
async function accountRequest(req,res){
  const secure=!!env.ANNOUNCED_ADDRESS||req.headers['x-forwarded-proto']==='https';
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Content-Type','application/json');
  if(!declared(req)||req.method!=='POST'||req.headers['content-type']!=='application/json'||
    req.headers.origin!==(secure?'https://':'http://')+req.headers.host) return res.writeHead(403).end();
  try{
    let body='';
    req.setEncoding('utf8');
    for await(const piece of req){
      body+=piece;
      if(body.length>800000) return res.writeHead(413).end();
    }
    const browser=browserId(req);
    const result=await accounts.action(browser,loginCookie(req),req.headers['x-guest'],JSON.parse(body),friends.photoPartner);
    if(result.cookie!==undefined){
      if(result.cookie && req.headers['x-snapshot-terms']==='history-v1')
        friends.acknowledgeHistory(accounts.identify(browser,result.cookie));
      res.setHeader('Set-Cookie','claim_session='+result.cookie+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+
        (result.cookie?2592000:0)+(secure?'; Secure':''));
      for(const ws of sockets.clients) if(ws.browser===browser) ws.close(4004,'Session changed');
      for(const stream of subscribers) if(stream.browser===browser) stream.end();
    }
    if(result.body.updated) friends.notifyFriends(identity(req));
    res.writeHead(result.status||200).end(JSON.stringify(result.body));
  }catch{res.writeHead(400).end('{"error":"Could not verify this request. Please try again."}')}
}
const server = createServer((req,res) => {
  if(req.url.startsWith('/profile-photo/')){
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('X-Content-Type-Options','nosniff');
    if(req.method!=='GET'||!declared(req)) return res.writeHead(403).end();
    const image=accounts.profilePhoto(identity(req),req.url.slice('/profile-photo/'.length),friends.canViewProfile);
    if(!image) return res.writeHead(404).end();
    return res.writeHead(200,{'Content-Type':'image/jpeg'}).end(image);
  }
  if(req.url.startsWith('/account-photo/')){
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('X-Content-Type-Options','nosniff');
    if(req.method!=='GET'||!declared(req)||!loginCookie(req)) return res.writeHead(403).end();
    const image=accounts.photo(identity(req),req.url.slice('/account-photo/'.length));
    if(!image) return res.writeHead(404).end();
    return res.writeHead(200,{'Content-Type':'image/jpeg'}).end(image);
  }
  if(req.url==='/account') return accountRequest(req,res);
  if(req.method==='GET' && req.url==='/guest' && declared(req)){
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'private, no-store'});
    const user=identity(req);
    return res.end(JSON.stringify(accounts.describe(user)));
  }
  if(req.url==='/friends'||req.url==='/direct'){
    const direct=req.url==='/direct';
    res.setHeader('Cache-Control','private, no-store');
    if(!declared(req)) return res.writeHead(403).end();
    const user=identity(req);
    if(banned(user) || req.headers['x-guest']!==contactKey(user,user)) return res.writeHead(403).end();
    const reply=()=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(friends.read(user)));
    if(!direct && req.method==='GET') return reply();
    const origin=(env.ANNOUNCED_ADDRESS || req.headers['x-forwarded-proto']==='https'?'https://':'http://')+req.headers.host;
    if(req.method!=='POST'||req.headers.origin!==origin||req.headers['content-type']!=='application/json')
      return res.writeHead(403).end();
    let body='';
    req.setEncoding('utf8');
    req.on('error',()=>res.destroy());
    const maxSize=direct?4096:1024;
    req.on('data',s=>{if(body.length<=maxSize) body+=s});
    req.on('end',()=>{
      if(body.length>maxSize) return res.writeHead(413).end();
      try{
        const data=JSON.parse(body);
        if(direct){
          const result=friends.message(user,data);
          if(!result) return res.writeHead(409).end();
          return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(result));
        }
        if(typeof data?.action==='string' && data.action.startsWith('video-')){
          if(banned(user) || !friends.video.change(user,data,isBusy,reserveSearch))
            return res.writeHead(409).end();
          return reply();
        }
        const result={};
        if(!friends.change(user,data,result) && result.reason!=='existing'){
          return res.writeHead(409,{'Content-Type':'application/json'}).end(JSON.stringify(result));
        }
        if(data.action==='snapshots' && data.value===true && req.headers['x-snapshot-terms']==='history-v1')
          friends.acknowledgeHistory(user);
        if(data.action==='remove'){
          for(const peer of online){
            if(peer.user===user && peer.match?.friendship===data.id) peer.ws.close(4004,'Call ended');
          }
        }
        reply();
      }catch{res.writeHead(400).end()}
    });
    return;
  }
  if(req.url==='/age'){
    res.setHeader('Cache-Control','no-store');
    if(req.method==='GET'){
      res.setHeader('Content-Type','application/json');
      return res.end(JSON.stringify({confirmed:declared(req)}));
    }
    const secure=!!env.ANNOUNCED_ADDRESS || req.headers['x-forwarded-proto']==='https';
    const id=browserId(req);
    if(req.method!=='POST' || !id || req.headers['x-age-declaration']!=='18+' || req.headers['x-terms-read']!=='yes' ||
       req.headers.origin!==(secure?'https://':'http://')+req.headers.host) return res.writeHead(403).end();
    if(req.headers['x-snapshot-terms']==='history-v1') friends.acknowledgeHistory(identity(req));
    res.setHeader('Set-Cookie','adult_session='+declaration(id)+'; Path=/; HttpOnly; SameSite=Strict'+(secure?'; Secure':''));
    return res.writeHead(204).end();
  }
  if(req.method==='GET' && req.url==='/turn-health'){
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
    return res.end(JSON.stringify(turnHealth()));
  }
  if(req.url.startsWith('/admin/api/')){
    admin(req,res,req.url.slice('/admin/api/'.length),(user,suspended)=>{
      for(const ws of sockets.clients) if(ws.user===user) ws.close(suspended?4010:4003,'Banned');
    },refreshFilters,()=>{
      for(const peer of online) if(!readingLanguages().includes(peer.reading)) peer.reading='';
      broadcast();
    },()=>{offerVersion=randomUUID();broadcast()},changed=>{
      if(changed==='personal'){
        for(const p of online) p.topics=p.topics.slice(0,personalCap || Infinity);
        for(const p of waiting) tryMatch(p);
      }
      if(changed) broadcast();
      return filters.topics?trends.ranking():[];
    },pairedPeers,waitingPeers,blockPeers,recheckPair).catch(()=>res.writeHead(500).end());
    return;
  }
  if(req.method==='POST' && ['/affiliate-event','/topic-activity'].includes(req.url)){
    const browser=browserId(req);
    const origin=(env.ANNOUNCED_ADDRESS || req.headers['x-forwarded-proto']==='https'?'https://':'http://')+req.headers.host;
    if(!browser || req.headers.origin!==origin || req.headers['content-type']!=='application/json')
      return res.writeHead(403).end();
    let body='';
    req.setEncoding('utf8');
    req.on('error',()=>res.destroy());
    const limit=req.url==='/topic-activity'?1048576:512;
    req.on('data',chunk=>{if(body.length<=limit) body+=chunk});
    req.on('end',()=>{
      if(body.length>limit) return res.writeHead(413).end();
      try{
        if(req.url==='/topic-activity'){
          if(!filters.topics || banned(browser)) return res.writeHead(403).end();
          return res.writeHead(trends.update(browser,JSON.parse(body))?204:400).end();
        }
        const {id,revision,display,action,showCountry}=JSON.parse(body);
        const country=showCountry===true && filters.country?detectCountry(req):'';
        affiliateEvent(browser,id,revision,display,action,country,req.headers);
        res.writeHead(204).end();
      }catch{res.writeHead(400).end()}
    });
    return;
  }
  if(req.method==='GET' && req.url==='/affiliates'){
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
    return res.end(JSON.stringify(published));
  }
  const image=req.url.match(/^\/affiliate-image\/(\d+)\/([a-f0-9]{24})$/);
  if(req.method==='GET' && image){
    const png=affiliateImage(image[1],image[2]);
    if(!png) return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':'image/png','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'none'; sandbox",'Cache-Control':'private, max-age=3600'});
    return res.end(png);
  }
  if(req.method==='GET' && req.url==='/country'){
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'private, no-store','X-Country-Database':countryBuild()});
    return res.end(JSON.stringify({country:filters.country?detectCountry(req):''}));
  }
  const flag=req.url.match(/^\/flags\/([A-Z]{2})\.svg$/)?.[1];
  if(req.method==='GET' && countries.includes(flag)){
    res.writeHead(200,{'Content-Type':'image/svg+xml','Cache-Control':'public, max-age=86400',
      'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; sandbox"});
    return res.end(readFileSync('node_modules/flag-icons/flags/4x3/'+flag.toLowerCase()+'.svg'));
  }
  if(req.method==='GET' && req.url==='/presence'){
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform',
      'X-Accel-Buffering':'no'});
    const id=browserId(req);
    const disconnect=id && trends.connect(id);
    const viewer=identity(req);
    const before=activity.online;
    const leave=activity.enter(viewer);
    res.write(snapshot());
    res.browser=id;
    subscribers.add(res);
    if(activity.online!==before) schedulePresence();
    const unsubscribe=declared(req) && !banned(viewer) ? friends.subscribe(viewer,()=>{
      if(!res.write('event: friends\ndata: update\n\n')) res.destroy();
    }):null;
    res.once('close',()=>unsubscribe?.());
    res.once('close',()=>{
      subscribers.delete(res);
      disconnect?.();
      const previous=activity.online;
      leave();
      if(activity.online!==previous) schedulePresence();
    });
    return;
  }
  const file = files.get(req.url.split('?')[0]);
  if(!file) return res.writeHead(404).end();
  if(req.url.split('?')[0]==='/'){
    const secure=env.ANNOUNCED_ADDRESS || req.headers['x-forwarded-proto']==='https' ? '; Secure' : '';
    res.setHeader('Set-Cookie',`chat_id=${browserId(req)||randomUUID()}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${secure}`);
  }
  if(file[0]==='font/woff2'){
    res.writeHead(200,{'Content-Type':file[0],'Cache-Control':'public, max-age=604800'});
    return res.end(file[1]);
  }
  res.writeHead(200,{'Content-Type':file[0]+'; charset=utf-8','Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
    'Content-Security-Policy':"default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; "+
      (file[1]===files.get('/')[1]&&accounts.client()?
        "script-src 'self' https://accounts.google.com/gsi/client; frame-src 'self' https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com/gsi/; style-src 'unsafe-inline' https://accounts.google.com/gsi/style":
        "style-src 'unsafe-inline'")});
  res.end(file[1]);
});
const waiting = new Set();
const history=recentPairs(),waits=waitHistory();
function updateEstimate(peer,event='estimate',elapsed){
  const seconds=waits.estimate(peer,Date.now());
  if(event==='waiting' || seconds!==peer.estimate) peer.send({event,seconds,elapsed});
  peer.estimate=seconds;
}
setInterval(()=>{
  history.prune(Date.now());
  for(const p of waiting) updateEstimate(p);
},5000).unref();
function blockPeers(user){
  return Array.from(online).filter(p=>p.user===user).map(p=>({id:p.id,...p.client}));
}
function recheckPair(users){
  // Leave active calls, previous-partner exclusions and all preferences intact.
  for(const peer of waiting){
    if(users.includes(peer.user) && tryMatch(peer)) broadcast();
  }
}
function waitingPeers(){
  return Array.from(waiting,p=>({
    id:p.id,ip:p.address,...p.client,age:activity.searchAge(p),country:p.country,
    gender:p.gender,seeking:p.seeking,destinations:p.destinations,worldwide:p.worldwide,
    languages:p.languages,anyLanguage:p.anyLanguage,topics:p.topics,flexible:p.flexible
  }));
}
function sfuDetails(peer){
  const video=[...peer.consumers.values()].find(c=>c.kind==='video');
  const send=peer.transports.get('send'),recv=peer.transports.get('recv');
  return {cpu,sendProtocol:send?.iceSelectedTuple?.protocol.toUpperCase(),
    recvProtocol:recv?.iceSelectedTuple?.protocol.toUpperCase(),
    restarts:(send?.appData.restarts||0)+(recv?.appData.restarts||0),
    layers:video?.appData.layers,layer:video?.currentLayers?.spatialLayer,
    preferred:video?.preferredLayers?.spatialLayer,score:video?.score.score,
    sending:peer.producers.get('video')?.rtpParameters.encodings.length};
}
function pairedPeers(){
  const pairs=[];
  for(const {match,id} of online){
    if(!match || match.peers[0].id!==id) continue;
    const {age,peers}=match.metrics.live();
    pairs.push({id:match.id,age,mode:match.mode,peers:match.peers.map((p,i)=>({
      id:p.id,ip:p.address,...p.client,...peers[i],...(match.mode==='mediasoup'?{sfu:{...sfuDetails(p),profile:match.quality.profile}}:{})
    }))});
  }
  return pairs;
}
let serial = 0;

// Only ready, unpaired sockets enter this pool. Remember the last peer by
// numeric ID so a disconnected socket cannot be kept alive by its partner.
function refreshFilters(){
  if(!filters.topics) trends.reset();
  // Clear disabled fields even for callers who will requeue via Next.
  for(const peer of online){
    Object.assign(peer,preferences(peer,filters));
    if(!filters.country){peer.flag='';peer.lookupCountry=()=>'';}
    if(!filters.topics) peer.topics=[];
  }
  for(const peer of waiting) tryMatch(peer);
  broadcast();
}
const isBusy=user=>[...online].some(p=>p.user===user);
function reserveSearch(user,v,remaining){
  const sessions=[...online].filter(p=>p.user===user);
  const [peer]=sessions;
  if(sessions.length!==1 || !peer.priorityEnabled || peer.privateCall || peer.ws.readyState!==1 ||
     peer.match?.playing || peer.match?.friendship || (!waiting.has(peer) && !peer.match)) return;
  // Suspend this queue entry without recording a failed search or resetting its age.
  const pausedAt=Date.now();
  const wasConnecting=!!peer.match;
  if(wasConnecting) separate(peer,false);
  else dequeue(peer,false,true);
  peer.held=v.invite;
  peer.send({event:'friendInvite',invite:v.invite,id:v.id,remaining,
    contact:{key:contactKey(user,v.from),name:accounts.name(v.from)}});
  broadcast();
  return ()=>{
    if(peer.held!==v.invite) return;
    peer.held=null;
    if(peer.ws.readyState!==1) return;
    peer.queuedAt+=Date.now()-pausedAt;
    if(wasConnecting) activity.search(peer);
    waiting.add(peer);
    peer.queued=true;
    if(!tryMatch(peer)){
      const elapsed=Date.now()-peer.queuedAt;
      updateEstimate(peer,'waiting',elapsed);
      scheduleFallback(peer,elapsed);
    }
    broadcast();
  };
}

function enqueue(peer) {
  if (peer.ws.readyState !== 1) return;
  activity.search(peer);
  peer.queuedAt=Date.now();
  peer.queued=false;
  waiting.add(peer);
  peer.flexible=false;
  if(tryMatch(peer)) return;
  peer.queued=true;
  updateEstimate(peer,'waiting');
  scheduleFallback(peer);
}

function scheduleFallback(peer,elapsed=0){
  if(peer.fallback || peer.flexible) return;
  if(peer.topics.length || (peer.destinations.length && peer.worldwide) || (peer.languages.length && peer.anyLanguage)){
    peer.fallback=setTimeout(()=>{
      if(!waiting.has(peer)) return;
      peer.flexible=true;
      if(tryMatch(peer)) broadcast();
    },Math.max(0,fallbackSeconds*1000-elapsed));
  }
}

function dequeue(peer,matched=false,paused=false){
  if(!paused && waiting.has(peer)) waits.record(peer,Date.now(),matched);
  clearTimeout(peer.retry);
  peer.retry=null;
  clearTimeout(peer.fallback);
  peer.fallback=null;
  waiting.delete(peer);
}

const liveReactions=[
  '👍','👏','❤️','😂','🎉',
  '🔥','😍','😮','😢','😘',
  '🤣','👋','💯','🌹','⭐'
];
const reactions=['❤️','😂','👍','😮','😢','🔥'];
function tryMatch(peer){
  if(peer.ws.readyState!==1) return false;
  const now=Date.now();
  let best=-Infinity,retryAt=Infinity;
  const choices=[];
  peer.country=peer.flag=peer.lookupCountry();
  for(const p of waiting){
    // Tabs and overlapping reconnects share a browser ID even with distinct sockets.
    if(p.id===peer.id || p.user===peer.user) continue;
    p.country=p.flag=p.lookupCountry();
    if(p.ws.readyState!==1 || p.last===peer.id || peer.last===p.id ||
        !accepts(peer,p) || !accepts(p,peer) || blocked(peer.user,p.user)) continue;
    const language=languageMatch(peer,p);
    if(language===null) continue;
    const theirs=new Set(p.topics);
    const shared=peer.topics.filter(t=>theirs.has(t)).sort();
    if(!shared.length && (p.topics.length || peer.topics.length) &&
       !peer.flexible && !p.flexible) continue;
    const recent=history.has(peer.user,p.user,now);
    const readyAt=Math.max(peer.queuedAt,p.queuedAt)+3000;
    if(recent && now<readyAt){
      retryAt=Math.min(retryAt,readyAt);
      continue;
    }
    const affinity=scoreMatch(peer,p,shared.length,language);
    // New partners always outrank repeats. A modest bonus rewards time in queue.
    const score=(affinity??0)+Math.min(15,Math.floor((now-p.queuedAt)/2000))-(recent?150:0);
    if(score<best) continue;
    if(score>best){
      choices.length=0;
      best=score;
    }
    choices.push({other:p,shared,language});
  }
  if(!choices.length){
    if(retryAt!==Infinity){
      clearTimeout(peer.retry);
      peer.retry=setTimeout(()=>{
        if(waiting.has(peer) && tryMatch(peer)) broadcast();
      },retryAt-now);
    }
    return false;
  }
  const {other,shared,language}=choices[randomInt(choices.length)];
  dequeue(peer,true);
  dequeue(other,true);
  return connectPair(peer,other,shared,language);
}

function connectPair(peer,other,shared,language,friendship=null,caller=null){
  // Freeze routing for this pair. If the secret disappears, fail back to the SFU.
  const p2p=mediaMode()==='p2p' && turnConfigured();
  const match = {friendship,controller:new AbortController(),sequence:0,authors:[],id: ++serial, peers:[peer,other],mode:p2p?'p2p':'mediasoup'};
  if(!p2p) match.quality=videoQuality;
  if(friendship) match.call={caller,playing:new Set()};
  match.sameCountry=Boolean(peer.country && peer.country===other.country);
  if(p2p && routing.retry){
    match.upgrades=upgrades((side,probe)=>{
      if(probe.type==='commit') match.epoch=probe.id;
      match.peers[side].send({event:'probe',match:match.id,probe});
    });
  }
  match.metrics=connections.start(match.mode);
  activity.pair(match);
  for (const member of match.peers) {
    member.match = match;
    const partner=match.peers.find(p=>p!==member);
    member.target = {id:match.id,user:partner.user};
    member.signals=0;
    member.send({event:'matched',match:match.id,
      contact:{key:contactKey(member.user,partner.user),name:accounts.name(partner.user),ticket:friends.ticket(member.user,partner.user)},
      reactions,liveReactions,sameCountry:match.sameCountry,flag:partner.flag,shared,language,mode:match.mode,
      ...(p2p?{offerer:member===peer,iceServers:iceServers(),routing:{delay:routing.delay,retry:routing.retry}}:{quality:match.quality})});
  }
  return true;
}

function separate(peer, skip, next=false) {
  if(waiting.has(peer)) activity.abandon(peer);
  dequeue(peer);
  const match = peer.match;
  if (!match) return;
  activity.finish(match,next);
  match.upgrades?.close();
  match.metrics.finish();
  match.controller.abort();
  const other = match.peers.find(p=>p!==peer);
  history.remember(peer.user,other.user,Date.now());
  for (const member of match.peers) {
    member.previous = member.target;
    member.target = null;
    member.match = null;
    member.lastTyping = 0;
    member.last = member === peer ? other.id : peer.id;
    for (const t of member.transports.values()) t.close();
    member.transports.clear();
    member.producers.clear();
    member.consumers.clear();
  }
  if(match.friendship){
    const {caller,start}=match.call;
    if(start!==undefined) friends.completeCall(caller,match.friendship,start,Math.max(1,Math.round((Date.now()-start)/1000)));
    other.ws.close(4004,'Call ended');
    if(skip) peer.ws.close(4004,'Call ended');
    return;
  }
  if (skip) enqueue(peer);
  // Respect the remaining partner's choice before any immediate rematch.
  if(other.autoNext===false) other.ws.close(4004,'Partner left');
  else enqueue(other);
}

const sockets = new WebSocketServer({server,path:'/random',maxPayload:1048576,verifyClient:({origin,req})=>
  declared(req) && (origin==='https://'+req.headers.host || origin==='http://'+req.headers.host)});
function requireState(ok){ if(!ok) throw Error('Invalid call state'); }
sockets.on('connection', (ws,req) => {
  const user=identity(req);
  ws.browser=browserId(req);
  ws.user=user;
  if(banned(user)) return ws.close(4003,'Banned');
  if(sockets.clients.size>12) return ws.close(1013);
  let chatWindow=0, chatCount=0, reactionWindow=0, reactionCount=0;
  let joined=false, alive=true, busy=false;
  const transports=new Map(), producers=new Map(), consumers=new Map();
  const send = msg => {if(ws.readyState===1) ws.send(JSON.stringify(msg))};
  const device=deviceType(req.headers);
  const peer={user,address:peerAddress(req),device,client:peerClient(req.headers,device),
    id:++serial,lastTyping:0,ws,send,transports,producers,consumers};
  const timeout=setTimeout(()=>ws.terminate(),30000);
  ws.on('error',()=>ws.terminate());
  ws.on('pong',()=>alive=true);
  const heartbeat=setInterval(()=>{
    if(!alive) return ws.terminate();
    alive=false;
    ws.ping();
  },15000);
  ws.on('close',()=>{
    clearTimeout(timeout);
    clearInterval(heartbeat);
    if(peer.held){
      friends.video.cancel(user);
      activity.abandon(peer);
    }
    separate(peer,false);
    peer.leave?.();
    if(online.delete(peer)) broadcast();
  });
  async function handle({op,data:d,match:id}){
    if(op==='join' || op==='joinPrivate'){
      requireState(!joined);
      const data=Array.isArray(d)?{topics:d}:d??{};
      const topics=data.topics??[];
      // Only accept consent to detection, never a caller-supplied country code.
      const showCountry=data.country==='auto' && filters.country;
      peer.lookupCountry=()=>showCountry && filters.country?detectCountry(req):'';
      Object.assign(peer,preferences({...data,country:''},filters));
      requireState(Array.isArray(topics));
      peer.topics=filters.topics?[...new Set(topics.map(topicKey).filter(Boolean))].slice(0,personalCap || Infinity):[];
      peer.autoNext=data.autoNext!==false;
      peer.reading=readingLanguages().includes(data.reading)?data.reading:'';
      peer.priorityEnabled=data.priorityEnabled===true;
      const privateCall=op==='joinPrivate';
      requireState(privateCall===Object.hasOwn(data,'video'));
      if(privateCall){
        requireState(![...online].some(p=>p.user===user));
        requireState(friends.video.join(peer,data.video,(a,b,id,caller)=>connectPair(a,b,[],'',id,caller)));
        peer.privateCall=true;
      }else{
        requireState(![...online].some(p=>p.user===user && (p.privateCall || p.held)));
        friends.video.cancel(user);
      }
      joined=true;
      clearTimeout(timeout);
      peer.leave=activity.enter(user);
      online.add(peer);
      if(!privateCall) enqueue(peer);
      broadcast();
      return router.rtpCapabilities;
    }
    if(op==='answerInvite'){
      if(!joined || !peer.held || peer.held!==d?.invite || typeof d.accept!=='boolean') return false;
      const key=randomUUID();
      if(!d.accept) return friends.video.change(user,{action:'video-close',invite:d.invite},isBusy);
      const v=friends.video.read(user);
      if(!v || !friends.video.change(user,{action:'video-accept',invite:d.invite,key},
          id=>id!==user && isBusy(id))) return false;
      // Reserve the existing media socket as the first private participant.
      peer.held=null;
      activity.abandon(peer);
      peer.privateCall=true;
      if(!friends.video.join(peer,{invite:d.invite,key},(a,b,id,caller)=>connectPair(a,b,[],'',id,caller))){
        ws.close(4004,'Invitation closed');
        return false;
      }
      peer.send({event:'friendAccepted',invite:v.invite,id:v.id});
      return true;
    }
    if(op==='topics'){
      requireState(joined && Array.isArray(d));
      if(!filters.topics) return;
      const updated=[...new Set(d.map(topicKey).filter(Boolean))].slice(0,personalCap || Infinity);
      if(updated.join('\n')===peer.topics.join('\n')) return;
      peer.topics=updated;
      // A match may have arrived during the click. Keep its shared labels intact.
      if(waiting.has(peer) && !tryMatch(peer)) scheduleFallback(peer);
      broadcast();
      return;
    }
    if(op==='safety'){
      // Resolve only this socket's own matches, even if a rematch raced the dialog.
      const target=[peer.target,peer.previous].find(t=>t && t.id===id);
      requireState(joined && target && typeof d.block==='boolean');
      requireState(d.reason===null || ['harassment','sexual','underage','spam','other'].includes(d.reason));
      requireState(d.block || d.reason);
      const reportId=record(user,target.user,target.reported?null:d.reason,d.block);
      if(reportId && peer.target===target && !d.block && !peer.match.friendship)
        flagLive(reportId,peer.match.peers.find(p=>p!==peer));
      if(d.block) send({event:'forgetContact',key:contactKey(user,target.user)});
      if(d.reason) target.reported=true;
      if(d.block && peer.target===target){
        separate(peer,true);
        broadcast();
      }
      return {ok:true};
    }
    const match=peer.match;
    if(!match || id!==match.id) return;
    const partner=match.peers.find(p=>p!==peer);
    if(match.mode==='p2p'){
      requireState(['probe','signal','typing','chat','reaction','liveReaction','snapshot','next','reading','restart'].includes(op));
    }
    switch(op){
      case 'restart': {
        const key=match.mode==='p2p'?'peer':d;
        if(match.mode==='p2p') requireState(peer===match.peers[1]);
        else requireState(['send','recv'].includes(d) && transports.has(d));
        const requests=match.restarts??=new Map();
        const id=peer.id+':'+key;
        const now=Date.now();
        if(now-requests.get(id)<3000) throw Error('Restart already in progress');
        requests.set(id,now);
        if(match.mode==='p2p'){
          if((d?.epoch??0)!==(match.epoch??0)) return;
          match.upgrades?.cancel();
          return partner.send({event:'restart',match:match.id});
        }
        const transport=transports.get(d);
        const fresh=await transport.restartIce();
        transport.appData.restarts=(transport.appData.restarts||0)+1;
        return fresh;
      }
      case 'probe': {
        requireState(match.playing && match.upgrades?.receive(match.peers.indexOf(peer),d));
        return;
      }
      case 'signal': {
        if((d.epoch??0)!==(match.epoch??0)) return;
        requireState(match.mode==='p2p' && ++peer.signals<=100);
        if(d.type==='offer') match.upgrades?.cancel();
        if(d.type==='candidate'){
          requireState(typeof d.candidate==='string' && d.candidate.length<2048 &&
            (d.sdpMid===null || typeof d.sdpMid==='string' && d.sdpMid.length<64) &&
            (d.sdpMLineIndex===null || Number.isInteger(d.sdpMLineIndex)));
          partner.send({event:'signal',match:id,signal:{type:'candidate',candidate:d.candidate,
            sdpMid:d.sdpMid,sdpMLineIndex:d.sdpMLineIndex}});
        }else{
          requireState(d.type===(peer===match.peers[0]?'offer':'answer') &&
            typeof d.sdp==='string' && d.sdp.length<48000);
          partner.send({event:'signal',match:id,signal:{type:d.type,sdp:d.sdp}});
        }
        return;
      }
      case 'typing': {
        requireState(typeof d==='boolean');
        const now=Date.now();
        if(d && now-peer.lastTyping<400) return;
        if(!d && !peer.lastTyping) return;
        peer.lastTyping=d ? now : 0;
        partner.send({event:'typing',match:id,active:d});
        return;
      }
      case 'reading':
        peer.reading=readingLanguages().includes(d)?d:'';
        return {reading:peer.reading};
      case 'snapshot':
        // Check the partner's current privacy choice even for an ongoing call.
        return friends.allowsSnapshot(partner.user) && !blocked(user,partner.user) &&
          !banned(user) && !banned(partner.user);
      case 'liveReaction':
      case 'reaction': {
        const live=op==='liveReaction';
        const {sequence,emoji}=d??{};
        if(live) requireState(liveReactions.includes(emoji));
        // Only the current pair can react to messages still in the 100-message history.
        else requireState(Number.isSafeInteger(sequence) && sequence>Math.max(0,match.sequence-100) &&
          sequence<=match.sequence && (emoji==='' || reactions.includes(emoji)));
        if(!live && match.authors[sequence%100]!==partner.id) return {sent:false};
        const now=Date.now();
        if(now-reactionWindow>=5000){reactionWindow=now;reactionCount=0;}
        if(++reactionCount>15) return {limited:true};
        const update={event:op,match:id,emoji};
        if(!live) update.sequence=sequence;
        partner.send(update);
        send({...update,mine:true});
        return {sent:true};
      }
      case 'chat': {
        const writing=d?.writing;
        if(typeof d==='object') d=d?.text;
        requireState(typeof d==='string' && d.length<=500 && d.trim());
        const now=Date.now();
        if(now-chatWindow>=5000){chatWindow=now;chatCount=0;}
        if(++chatCount>10) return {limited:true};
        requireState(partner.ws.readyState===1);
        const message={event:'chat',match:id,sequence:++match.sequence,text:d.trim()};
        // Keep sender IDs only for the last 100 messages, without storing their text.
        match.authors[message.sequence%100]=peer.id;
        const target=match.sameCountry?'':partner.reading;
        partner.send({...message,target});
        send({...message,mine:true});
        // Never block chat, signaling or Next on a translation request.
        if(target) translateIncoming(message.text,target,match.controller.signal,writing).then(result=>{
          if(result && partner.match===match && partner.reading===target && readingLanguages().includes(target)){
            partner.send({event:'translation',match:id,sequence:message.sequence,target,...result});
          }
        });
        return {sent:true};
      }
      case 'next':
        separate(peer,true,true);
        broadcast();
        return;
      case 'transport': {
        requireState(['send','recv'].includes(d) && !transports.has(d));
        const t=await router.createWebRtcTransport({webRtcServer:media,
          enableUdp:true,enableTcp:true,preferUdp:true,initialAvailableOutgoingBitrate:{stable:1500000,high:1500000,balanced:1000000,economy:500000}[match.quality.profile]});
        if(peer.match!==match) return t.close();
        transports.set(d,t);
        const {id,iceParameters,iceCandidates,dtlsParameters}=t;
        // Let ICE reach the same SFU through TURN on restricted networks.
        return {id,iceParameters,iceCandidates,dtlsParameters,
          ...(turnConfigured()?{iceServers:iceServers()}:{})};
      }
      case 'connect':
        return transports.get(d.direction).connect({dtlsParameters:d.dtlsParameters});
      case 'produce': {
        requireState(['audio','video'].includes(d.kind) && !producers.has(d.kind));
        const p=await transports.get('send').produce({kind:d.kind,rtpParameters:d.rtpParameters});
        if(peer.match!==match) return p.close();
        producers.set(p.kind,p);
        partner.send({event:'track',match:id,producerId:p.id});
        return p.id;
      }
      case 'consume': {
        const {producerId,rtpCapabilities}=d;
        const source=[...partner.producers.values()].find(p=>p.id===producerId);
        requireState(consumers.size<2 && source);
        const c=await transports.get('recv').consume({producerId,rtpCapabilities,paused:true});
        if(peer.match!==match) return c.close();
        if(c.kind==='video'){
          const layers=c.type==='simulcast'?source.rtpParameters.encodings.length:1;
          c.appData.layers=layers;
          if(layers>1 && match.quality.adaptive) c.appData.policy=layerPolicy(layers,match.quality.recovery/2);
        }else await c.setPriority(10).catch(()=>{});
        if(peer.match!==match) return c.close();
        consumers.set(c.id,c);
        return {id:c.id,producerId,kind:c.kind,rtpParameters:c.rtpParameters};
      }
      case 'resume':return consumers.get(d).resume();
      default:throw Error();
    }
  }
  ws.on('message',async raw=>{
    if(ws.readyState!==1) return;
    if(loginCookie(req)&&identity(req)!==user) return ws.close(4004,'Session expired');
    let message;
    try{message=JSON.parse(raw)}catch{return ws.close(1007)}
    if(message?.op==='reviewFrame') return liveFrame(peer,message);
    if(message?.op==='autoNext'){
      if(joined && typeof message.data==='boolean') peer.autoNext=message.data;
      return;
    }
    // One-way telemetry has no RPC reply and can arrive during negotiation.
    if(message?.op==='metrics'){
      const match=peer.match;
      if(match && message.match===match.id && raw.length<=(match.quality?1024:512)){
        if(message.data==='playing'){
          match.playing=true;
          if(!match.friendship){
            match.playback??=new Set();
            if(match.playback.add(peer).size===2)registerFeeds(match);
          }
          if(match.call && match.call.playing.add(peer.id).size===2) match.call.start??=Date.now();
        }
        const side=match.peers.indexOf(peer);
        const sample=match.metrics.report(side,message.data);
        if(sample && match.mode==='mediasoup'){
          const recv=transports.get('recv');
          if(recv && sample.download==null){
            recv.getStats().then(([stats])=>{
              if(stats?.availableOutgoingBitrate>0) sample.download=Math.round(stats.availableOutgoingBitrate/1000);
            }).catch(()=>{});
          }
          for(const c of consumers.values()){
            if(!c.appData.policy || c.closed || c.paused) continue;
            const spatialLayer=c.appData.policy(c.score.score,sample.loss,sample);
            if(c.preferredLayers?.spatialLayer!==spatialLayer)
              c.setPreferredLayers({spatialLayer}).catch(()=>{});
          }
        }
        activity.report(match,peer,message.data);
      }
      return;
    }
    if(busy) return ws.close(1008);
    busy=true;
    try{send({result:await handle(message)});}
    catch{send({error:'Call setup failed'});}
    finally{busy=false;}
  });
});
monitorTurn();
server.listen(Number(env.PORT || 3000),'0.0.0.0');

// Keep the lobby available during the initial provider check.
applyTranslationRelease().then(applied=>{
  if(applied) broadcast();
}).catch(()=>console.error('Could not save translation settings'));
