// RFC 5766 Allocate with long-term authentication. Only aggregate results leave
// this module. Use a short lifetime and explicitly release each test allocation.
import {createHash,createHmac,randomBytes} from 'node:crypto';
import {createSocket} from 'node:dgram';
import {createConnection} from 'node:net';
import {lookup} from 'node:dns/promises';
import {iceServers,turnConfigured} from './turn.js';

function attribute(type,value){
  const body=Buffer.from(value);
  const result=Buffer.alloc(4+Math.ceil(body.length/4)*4);
  result.writeUInt16BE(type);
  result.writeUInt16BE(body.length,2);
  body.copy(result,4);
  return result;
}
function message(method,attrs,auth){
  const header=Buffer.alloc(20);
  header.writeUInt16BE(method);
  header.writeUInt32BE(0x2112a442,4);
  randomBytes(12).copy(header,8);
  if(auth) attrs.push(attribute(6,auth.username),attribute(20,auth.realm),attribute(21,auth.nonce));
  const body=Buffer.concat(attrs);
  header.writeUInt16BE(body.length+(auth?24:0),2);
  const data=Buffer.concat([header,body]);
  if(!auth) return data;
  const mac=createHmac('sha1',auth.key).update(data).digest();
  return Buffer.concat([data,attribute(8,mac)]);
}
function decode(packet){
  const attrs=new Map();
  for(let i=20;i+4<=packet.length;){
    const size=packet.readUInt16BE(i+2);
    if(i+4+size>packet.length) throw Error('Invalid attribute');
    attrs.set(packet.readUInt16BE(i),packet.subarray(i+4,i+4+size));
    i+=4+Math.ceil(size/4)*4;
  }
  const error=attrs.get(9);
  return {type:packet.readUInt16BE(),attrs,code:error?.length>=4?error[2]*100+error[3]:0};
}
async function probe(server,protocol){
  const host=server.urls.split(':')[1];
  const udp=protocol==='udp';
  const {address}=await lookup(host,{family:4});
  const socket=udp?createSocket('udp4'):createConnection(3478,address);
  let pending,buffer=Buffer.alloc(0);
  const receive=packet=>{
    if(packet.length<20 || !pending?.id || !packet.subarray(4,20).equals(pending.id)) return;
    pending.resolve(packet);
  };
  if(udp) socket.on('message',receive);
  else socket.on('data',chunk=>{
    buffer=Buffer.concat([buffer,chunk]);
    while(buffer.length>=20){
      const length=20+buffer.readUInt16BE(2);
      if(buffer.length<length) break;
      receive(buffer.subarray(0,length));
      buffer=buffer.subarray(length);
    }
  });
  const send=data=>udp?socket.send(data):socket.write(data);
  const exchange=async data=>{
    let retry;
    try{
      const response=await new Promise((resolve,reject)=>{
        pending={resolve,reject,id:data.subarray(4,20)};
        send(data);
        if(udp) retry=setTimeout(()=>send(data),750);
      });
      return decode(response);
    }finally{clearTimeout(retry);pending=null;}
  };
  const timer=setTimeout(()=>pending?.reject(Error('Timeout')),8000);
  socket.on('error',err=>pending?.reject(err));
  socket.on('close',()=>pending?.reject(Error('Closed')));
  try{
    await new Promise((resolve,reject)=>{
      pending={resolve,reject};
      if(udp) socket.connect(3478,address,resolve);
      else socket.once('connect',resolve);
    });
    const attrs=()=>[attribute(25,[17,0,0,0]),attribute(13,[0,0,0,60])];
    const challenge=await exchange(message(3,attrs()));
    const realm=challenge.attrs.get(20),nonce=challenge.attrs.get(21);
    if(challenge.type!==0x113 || challenge.code!==401 || !realm || !nonce) return 'Unexpected response';
    const {username,credential}=server;
    const key=createHash('md5').update(username+':'+realm+':'+credential).digest();
    const auth={username,realm,nonce,key};
    const result=await exchange(message(3,attrs(),auth));
    if(result.type!==0x103 || !result.attrs.has(22)) return result.code?'TURN '+result.code:'Allocation failed';
    await exchange(message(4,[attribute(13,[0,0,0,0])],auth)).catch(()=>{});
    return 'Healthy';
  }finally{
    clearTimeout(timer);
    if(udp) socket.close();
    else socket.destroy();
  }
}

const interval=300000;
let state={udp:'Pending',tcp:'Pending',checkedAt:null,lastFailure:null};
export function turnHealth(){return state;}
async function check(onChecked,retry=true){
  const servers=iceServers();
  const results=await Promise.all(['udp','tcp'].map(async protocol=>{
    try{return await probe(servers.find(s=>s.urls.endsWith('='+protocol)),protocol);}
    catch(e){return e.message==='Timeout'?'Timeout':'Unreachable';}
  }));
  // A relay may still be starting. Confirm transient network failures once.
  if(retry && results.some(value=>value==='Timeout' || value==='Unreachable')){
    setTimeout(()=>check(onChecked,false),5000).unref();
    return;
  }
  const checkedAt=new Date().toISOString();
  const [udp,tcp]=results;
  const failed=results.some(v=>v!=='Healthy');
  state={udp,tcp,checkedAt,lastFailure:failed?{udp,tcp,checkedAt}:state.lastFailure};
  if(failed) console.warn('TURN health',udp,tcp);
  setTimeout(()=>check(onChecked),interval).unref();
  onChecked?.(state);
}
export function monitorTurn(onChecked){
  if(turnConfigured()) void check(onChecked);
  else state={...state,udp:'Unconfigured',tcp:'Unconfigured'};
}
