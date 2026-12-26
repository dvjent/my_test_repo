import {Device} from 'mediasoup-client';
const $=id=>document.getElementById(id);
const start=$('start'), next=$('next');
if(location.hash) history.replaceState(null,'','/');
fetch('/secret-status').then(r=>r.json()).then(s=>{
  if(s.valid===true) $('secret').textContent='secret retrieved';
}).catch(()=>{});

const presence=new EventSource('/presence');
presence.onmessage=({data})=>{
  const {online,waiting}=JSON.parse(data);
  $('online').textContent=online;
  $('waiting').textContent=waiting;
  $('presence').classList.add('live');
};
presence.onerror=()=>{
  $('presence').classList.remove('live');
  $('online').textContent=$('waiting').textContent='–';
};

function status(title, intro, badge){
  $('title').textContent=title;
  $('intro').textContent=intro;
  $('badge').textContent=badge;
}
const toggle=$('stop');
function setStopped(stopped){
  toggle.classList.toggle('restart',stopped);
  toggle.querySelector('span').textContent=stopped?'Start':'Stop';
  toggle.disabled=false;
}
start.onclick=begin;
async function begin(){
  if(!isSecureContext || !navigator.mediaDevices){
    $('alert').textContent='Open this page over HTTPS or localhost to use your camera and microphone.';
    return;
  }
  start.disabled=toggle.disabled=true;
  $('alert').textContent='';
  $('badge').textContent='Connecting…';
  let local,ws,current,pending,deviceReady,ended=false;
  const device=new Device();

  const input=$('message'), log=$('messages');
  let idleTimer, partnerTimer;
  function showTyping(active){
    clearTimeout(partnerTimer);
    const label=active?'Partner is typing…':'';
    if($('typing').textContent!==label) $('typing').textContent=label;
    // Expire even when a background tab delays its stop notification.
    if(active) partnerTimer=setTimeout(()=>showTyping(false),3500);
  }
  function typing(active){
    const call=current;
    if(!call) return;
    clearTimeout(idleTimer);
    if(active) idleTimer=setTimeout(()=>typing(false),1800);
    const now=performance.now();
    if(active && call.lastTyped!==undefined && now-call.lastTyped<800) return;
    if(!active && call.lastTyped===undefined) return;
    call.lastTyped=active ? now : undefined;
    rpc('typing',active,call).catch(()=>{});
  }
  function resetChat(visible){
    clearTimeout(idleTimer);
    showTyping(false);
    $('panel').classList.toggle('chatting',visible);
    $('chat').hidden=$('chat-note').hidden=input.disabled=!visible;
    log.replaceChildren();
    input.value='';
    $('send').disabled=true;
    $('alert').textContent='';
  }
  function showMessage({text,mine}){
    const bubble=document.createElement('div');
    bubble.className=mine?'bubble mine':'bubble';
    bubble.dir='auto';
    bubble.textContent=text;
    log.append(bubble);
    if(log.childElementCount>100) log.firstElementChild.remove();
    log.scrollTop=log.scrollHeight;
  }
  function updateSend(){ $('send').disabled=Boolean(current?.sending) || !input.value.trim(); }
  input.oninput=()=>{
    updateSend();
    typing(Boolean(input.value.trim()));
  };
  input.onblur=()=>typing(false);
  $('compose').onsubmit=async event=>{
    event.preventDefault();
    const call=current, text=input.value.trim();
    if(!call || !text || call.sending) return;
    typing(false);
    call.sending=true;
    input.value='';
    input.focus();
    $('send').disabled=true;
    $('alert').textContent='';
    try{
      const reply=await rpc('chat',text,call);
      if(call===current && reply?.limited){
        if(!input.value) input.value=text;
        $('alert').textContent='Slow down a little. Try sending again in a few seconds.';
      }
    }catch{
      if(call===current) $('alert').textContent='Message could not be sent.';
    }finally{
      call.sending=false;
      if(call===current) updateSend();
    }
  };
  function clearMatch(){
    resetChat(false);
    const old=current;
    current=null;
    clearTimeout(old?.timer);
    old?.send?.close();
    old?.recv?.close();
    $('remote').srcObject=null;
    $('remote').controls=false;
    $('remote').hidden=next.disabled=true;
    $('stage').classList.remove('paired');
  }
  function search(){
    clearMatch();
    status('Finding someone…','Your camera is on standby. You’ll connect automatically when someone is available.','Searching…');
  }
  const onHide=()=>finish('You left the chat.');
  function finish(message){
    if(ended) return;
    ended=true;
    window.removeEventListener('pagehide',onHide);
    clearMatch();
    pending?.reject(Error('Disconnected'));
    ws?.close();
    local?.getTracks().forEach(t=>t.stop());
    $('local').hidden=$('controls').hidden=true;
    $('actions').hidden=false;
    status('Chat ended',message,'Camera off');
    start.hidden=true;
    setStopped(true);
    toggle.onclick=begin;
  }
  const failed=()=>finish('Connection lost. Start a new chat to try again.');
  let queue=Promise.resolve();
  function rpc(op,data,match,matchId=match?.id){
    // One in-flight request per socket. Ignore stale replies across skips.
    const task=queue.then(()=>new Promise((resolve,reject)=>{
      if(ended || (match && match!==current)) return reject(Error('Ended'));
      const timer=setTimeout(()=>{reject(Error('Timed out'));failed()},12000);
      pending={reject,reply:m=>{
        clearTimeout(timer);
        if(m.error || (match && match!==current)) reject(Error('Ended'));
        else resolve(m.result);
      }};
      ws.send(JSON.stringify({op,data,match:matchId}));
    }));
    queue=task.catch(()=>{});
    return task;
  }
  function skip(){
    if(!current) return;
    const id=current.id;
    search();
    rpc('next',null,null,id).catch(failed);
  }
  next.onclick=skip;
  async function setup(call){
    await deviceReady;
    for(const dir of ['recv','send']){
      const params=await rpc('transport',dir,call);
      const t=call[dir]=dir==='recv'?device.createRecvTransport(params):device.createSendTransport(params);
      t.on('connect',({dtlsParameters},ok,bad)=>rpc('connect',{direction:dir,dtlsParameters},call).then(ok,bad));
      t.on('connectionstatechange',state=>{if(state==='failed' && current===call) skip()});
    }
    call.send.on('produce',({kind,rtpParameters},ok,bad)=>
      rpc('produce',{kind,rtpParameters},call).then(id=>ok({id}),bad));
    for(const track of local.getTracks()){
      if(call!==current) return;
      await call.send.produce({track,stopTracks:false});
    }
  }
  async function consume(call,producerId){
    await call.setup;
    const params=await rpc('consume',{producerId,rtpCapabilities:device.rtpCapabilities},call);
    const consumer=await call.recv.consume(params);
    if(current!==call) return consumer.close();
    call.stream.addTrack(consumer.track);
    await rpc('resume',consumer.id,call);
    if(call.stream.getTracks().length!==2 || call!==current) return;
    const video=$('remote');
    video.srcObject=call.stream;
    video.onplaying=()=>{
      if(current!==call) return;
      clearTimeout(call.timer);
      $('stage').classList.add('paired');
      status('Say hello!','Choose Next to meet someone else.','Connected');
    };
    video.hidden=false;
    video.play().catch(()=>{
      if(current!==call) return;
      video.controls=true;
      $('stage').classList.add('paired');
      $('intro').textContent='Press play on the video to hear your partner.';
    });
  }
  try{
    local=await navigator.mediaDevices.getUserMedia({audio:true,video:{width:{ideal:640},height:{ideal:480}}});
    $('local').srcObject=local;
    $('local').hidden=false;
    start.hidden=true;
    $('actions').hidden=$('controls').hidden=false;
    setStopped(false);
    toggle.onclick=()=>finish('You stopped matching. Press Start to match again.');
    window.addEventListener('pagehide',onHide,{once:true});
    for(const [id,track,on,off] of [
      ['mic',local.getAudioTracks()[0],'Mute microphone','Unmute microphone'],
      ['cam',local.getVideoTracks()[0],'Turn camera off','Turn camera on']
    ]){
      track.enabled=!$(id).classList.contains('off');
      track.onended=failed;
      $(id).onclick=()=>{
        track.enabled=!track.enabled;
        $(id).classList.toggle('off',!track.enabled);
        $(id).setAttribute('aria-label',track.enabled?on:off);
      };
    }
    ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/random');
    ws.onclose=failed;
    ws.onmessage=({data})=>{
      if(ended) return;
      const m=JSON.parse(data);
      if(m.event==='waiting') search();
      else if(m.event==='matched'){
        clearMatch();
        status('Connecting…','We found a partner. Setting up video…','Connecting…');
        next.disabled=false;
        resetChat(true);
        const call=current={id:m.match,stream:new MediaStream()};
        call.timer=setTimeout(()=>{if(current===call) skip()},20000);
        call.setup=setup(call);
        call.setup.catch(()=>{if(current===call) failed()});
      }else if(m.event==='typing'){
        if(current && m.match===current.id) showTyping(m.active);
      }else if(m.event==='chat'){
        if(current && m.match===current.id){
          if(!m.mine) showTyping(false);
          showMessage(m);
        }
      }else if(m.event==='track'){
        const call=current;
        if(call?.id===m.match) consume(call,m.producerId).catch(()=>{if(current===call) failed()});
      }else pending?.reply(m);
    };
    await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
    deviceReady=rpc('join').then(routerRtpCapabilities=>device.load({routerRtpCapabilities}));
    await deviceReady;
  }catch{
    if(!local){
      start.disabled=toggle.disabled=false;
      $('badge').textContent='Camera off';
      $('alert').textContent='Check camera and microphone permissions and try again.';
    }else failed();
  }
}
