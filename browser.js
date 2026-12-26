import {Device} from 'mediasoup-client';
const $=id=>document.getElementById(id);
const validRoom=id=>/^[a-f0-9]{32}$/.test(id);
const invited=location.hash.slice(1);
const start=$('start');
if(validRoom(invited)){
  $('title').textContent='Join a call';
  $('intro').textContent='You’ve been invited to a video call. Allow camera and microphone access to join.';
  start.firstChild.textContent='Join call';
  $('join').hidden=true;
}
fetch('/secret-status').then(r=>r.json()).then(s=>{
  if(s.valid===true) $('secret').textContent='secret retrieved';
}).catch(()=>{});
$('join').onsubmit=e=>{
  e.preventDefault();
  try{
    const url=new URL($('invite').value.trim());
    if(url.origin!==location.origin || !validRoom(url.hash.slice(1))) throw Error();
    begin(url.hash.slice(1));
  }catch{$('alert').textContent='Paste a valid Hello call link.'}
};
start.onclick=()=>begin(validRoom(invited)?invited:crypto.randomUUID?.().replaceAll('-',''));
let active=false;
async function begin(room){
  if(active) return;
  if(!isSecureContext || !navigator.mediaDevices){
    $('alert').textContent='Open this page over HTTPS or localhost to use your camera and microphone.';
    return;
  }
  active=true;
  start.disabled=true;
  $('alert').textContent='';
  $('badge').textContent='Connecting…';
  let local,ws,send,recv,pending,ended=false;
  const remote=new MediaStream(),device=new Device();
  const consumers=[];
  function finish(message){
    if(ended) return;
    ended=true;
    pending?.reject(Error('Disconnected'));
    ws?.close();
    send?.close();
    recv?.close();
    local?.getTracks().forEach(t=>t.stop());
    $('local').hidden=$('remote').hidden=$('controls').hidden=true;
    $('title').textContent='Call ended';
    $('intro').textContent=message;
    $('badge').textContent='Camera off';
    $('join').hidden=true;
    start.disabled=false;
    start.textContent='Back to home';
    start.onclick=()=>{history.replaceState(null,'','/');location.reload()};
  }
  const failed=()=>finish('Connection lost. Start a new call to try again.');
  let queue=Promise.resolve();
  function rpc(op,data){
    // Serialize requests so asynchronous transport events cannot mix replies.
    queue=queue.then(()=>new Promise((resolve,reject)=>{
      if(ended) return reject(Error('Disconnected'));
      const timer=setTimeout(()=>reject(Error('Connection timed out')),12000);
      pending={reject,reply:m=>{
        clearTimeout(timer);
        if(m.error) reject(Error(m.error)); else resolve(m.result);
      }};
      ws.send(JSON.stringify({op,data}));
    }));
    return queue;
  }
  async function consume(producerId){
    const params=await rpc('consume',{producerId,rtpCapabilities:device.rtpCapabilities});
    const consumer=await recv.consume(params);
    consumers.push(consumer);
    remote.addTrack(consumer.track);
    await rpc('resume',consumer.id);
    $('remote').hidden=false;
    $('stage').classList.add('paired');
    $('title').textContent='In a call';
    $('intro').textContent='You and your guest are here.';
    $('badge').textContent='Connected';
    $('remote').play().catch(()=>{
      $('remote').controls=true;
      $('intro').textContent='Press play on the video to hear your guest.';
    });
  }
  try{
    local=await navigator.mediaDevices.getUserMedia({audio:true,video:{width:{ideal:640},height:{ideal:480}}});
    $('local').srcObject=local;
    $('local').hidden=false;
    $('remote').srcObject=remote;
    $('controls').hidden=false;
    $('leave').onclick=()=>finish('You left the call.');
    for(const [id,track,on,off] of [
      ['mic',local.getAudioTracks()[0],'Mute microphone','Unmute microphone'],
      ['cam',local.getVideoTracks()[0],'Turn camera off','Turn camera on']
    ]){
      track.onended=failed;
      $(id).onclick=()=>{
        track.enabled=!track.enabled;
        $(id).classList.toggle('off',!track.enabled);
        $(id).setAttribute('aria-label',track.enabled?on:off);
      };
    }
    ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/call');
    ws.onclose=failed;
    ws.onmessage=({data})=>{
      const m=JSON.parse(data);
      if(m.event==='left') finish('Your guest left the call.');
      else if(m.event==='track') consume(m.producerId).catch(failed);
      else pending?.reply(m);
    };
    await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
    await device.load({routerRtpCapabilities:await rpc('join',room)});
    send=device.createSendTransport(await rpc('transport','send'));
    recv=device.createRecvTransport(await rpc('transport','recv'));
    for(const [direction,t] of [['send',send],['recv',recv]]){
      t.on('connect',({dtlsParameters},ok,bad)=>rpc('connect',{direction,dtlsParameters}).then(ok,bad));
      t.on('connectionstatechange',state=>{if(state==='failed') failed();});
    }
    send.on('produce',({kind,rtpParameters},ok,bad)=>rpc('produce',{kind,rtpParameters}).then(id=>ok({id}),bad));
    for(const track of local.getTracks()) await send.produce({track});
    history.replaceState(null,'','/#'+room);
    $('title').textContent='You’re in!';
    $('intro').textContent='Share your link with one person to start chatting.';
    $('badge').textContent='Waiting for guest';
    $('join').hidden=true;
    start.disabled=false;
    start.textContent='Copy invite link';
    start.onclick=async()=>{
      try{
        await navigator.clipboard.writeText(location.href);
        start.textContent='Link copied!';
        setTimeout(()=>start.textContent='Copy invite link',1800);
      }catch{window.prompt('Copy your invitation',location.href)}
    };
    for(const id of await rpc('ready')) await consume(id);
  }catch(e){
    if(!local){
      active=false;
      start.disabled=false;
      $('badge').textContent='Camera off';
      $('alert').textContent='Check camera and microphone permissions and try again.';
    }else finish(e?.message==='Room is full'?'This call already has two people.':'Could not connect. Check the network and try again.');
  }
}
