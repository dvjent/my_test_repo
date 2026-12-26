import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {WebSocketServer} from 'ws';
import {createWorker} from 'mediasoup';

const env = process.env;
const valid = Boolean(env.HELLO_SECRET && createHash('sha256').update(env.HELLO_SECRET).digest('hex') === env.HELLO_SHA256);
delete env.HELLO_SECRET;
delete env.HELLO_SHA256;
const worker = await createWorker();
worker.once('died', () => process.exit(1));
const media = await worker.createWebRtcServer({
  listenInfos: ['udp','tcp'].map(protocol => ({
    protocol, ip:'0.0.0.0', announcedAddress: env.ANNOUNCED_ADDRESS || '127.0.0.1', port:40000
  }))
});
const router = await worker.createRouter({mediaCodecs:[
  {kind:'audio',mimeType:'audio/opus',clockRate:48000,channels:2},
  {kind:'video',mimeType:'video/VP8',clockRate:90000}
]});
const files = new Map([
  ['/', ['text/html',readFileSync('index.html')]],
  ['/client.js',['text/javascript',readFileSync('client.js')]],
  ['/secret-status',['application/json', JSON.stringify({valid})]]
]);
const server = createServer((req,res) => {
  const file = files.get(req.url.split('?')[0]);
  if(!file) return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':file[0]+'; charset=utf-8','Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
    'Content-Security-Policy':"default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'"});
  res.end(file[1]);
});
const rooms = new Map();
const sockets = new WebSocketServer({server,path:'/call',maxPayload:65536,verifyClient:({origin,req})=>
  origin==='https://'+req.headers.host || origin==='http://'+req.headers.host});
function requireState(ok){ if(!ok) throw Error('Invalid call state'); }
sockets.on('connection', ws => {
  if(sockets.clients.size>12) return ws.close(1013);
  let room, ready=false, closed=false, alive=true, busy=false;
  const transports=new Map(), producers=new Map(), consumers=new Map();
  const send = msg => {if(ws.readyState===1) ws.send(JSON.stringify(msg))};
  const peer={send,producers};
  const partner=()=>room && [...rooms.get(room) || []].find(p=>p!==peer);
  const timeout=setTimeout(()=>ws.terminate(),30000);
  ws.on('error',()=>ws.terminate());
  ws.on('pong',()=>alive=true);
  const heartbeat=setInterval(()=>{
    if(!alive) return ws.terminate();
    alive=false;
    ws.ping();
  },15000);
  ws.on('close',()=>{
    closed=true;
    clearTimeout(timeout);
    clearInterval(heartbeat);
    for(const t of transports.values()) t.close();
    const group=rooms.get(room);
    if(!group?.delete(peer)) return;
    if(!group.size) rooms.delete(room);
    else partner()?.send({event:'left'});
  });
  async function handle({op,data:d}){
    if(op==='join'){
      requireState(!room && typeof d==='string' && /^[a-f0-9]{32}$/.test(d));
      const group=rooms.get(d) || new Set();
      if(group.size>=2) throw Error('Room is full');
      clearTimeout(timeout);
      room=d;
      group.add(peer);
      rooms.set(room,group);
      return router.rtpCapabilities;
    }
    requireState(room);
    switch(op){
      case 'transport': {
        requireState(['send','recv'].includes(d) && !transports.has(d));
        const t=await router.createWebRtcTransport({webRtcServer:media});
        if(closed) return t.close();
        transports.set(d,t);
        const {id,iceParameters,iceCandidates,dtlsParameters}=t;
        return {id,iceParameters,iceCandidates,dtlsParameters};
      }
      case 'connect':
        return transports.get(d.direction).connect({dtlsParameters:d.dtlsParameters});
      case 'produce': {
        requireState(['audio','video'].includes(d.kind) && !producers.has(d.kind));
        const p=await transports.get('send').produce({kind:d.kind,rtpParameters:d.rtpParameters});
        producers.set(p.kind,p);
        if(partner()?.ready) partner().send({event:'track',producerId:p.id});
        return p.id;
      }
      case 'ready':
        requireState(!ready);
        ready=peer.ready=true;
        return [...partner()?.producers.values() || []].map(p=>p.id);
      case 'consume': {
        const {producerId,rtpCapabilities}=d;
        requireState(consumers.size<2 && [...partner()?.producers.values() || []].some(p=>p.id===producerId));
        const c=await transports.get('recv').consume({producerId,rtpCapabilities,paused:true});
        consumers.set(c.id,c);
        c.on('producerclose',()=>consumers.delete(c.id));
        return {id:c.id,producerId,kind:c.kind,rtpParameters:c.rtpParameters};
      }
      case 'resume':return consumers.get(d).resume();
      default:throw Error();
    }
  }
  ws.on('message',async raw=>{
    if(busy) return ws.close(1008);
    busy=true;
    try{
      const result=await handle(JSON.parse(raw));
      send({result});
    }catch(e){send({error:e.message==='Room is full'?e.message:'Call setup failed'});}
    finally{busy=false;}
  });
});
server.listen(Number(env.PORT || 3000),'0.0.0.0');
