import {tuneCamera} from './quality.js';
const $=id=>document.getElementById(id);
function settingsTabs(prefix,onLeaveDevices){
  const devicesTab=$(prefix+'-devices-tab');
  const tabs=devicesTab.parentElement.querySelectorAll('[role=tab]');
  function select(index){
    tabs.forEach((tab,i)=>{
      tab.setAttribute('aria-selected',String(i===index));
      tab.tabIndex=i===index?0:-1;
      $(tab.getAttribute('aria-controls')).hidden=i!==index;
    });
    if(tabs[index]!==devicesTab) onLeaveDevices?.();
  }
  tabs.forEach((tab,i)=>{
    tab.onclick=()=>select(i);
    tab.onkeydown=e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
      e.preventDefault();
      const step=e.key==='ArrowLeft'?-1:1;
      const target=e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+step+tabs.length)%tabs.length;
      select(target);
      tabs[target].focus();
    };
  });
  return ()=>{
    $(prefix+'-topics').append($('topics'));
    $(prefix+'-chat').append($('chat-settings'));
    select(0);
  };
}
const media=navigator.mediaDevices;
const preferences={};
for(const key of ['audio','video','facing','mirror']){
  try{preferences[key]=localStorage.getItem('hello.input.'+key);}catch{}
}
function save(key,value){
  preferences[key]=value;
  try{localStorage.setItem('hello.input.'+key,value);}catch{}
}
const size={width:{ideal:640},height:{ideal:480}};
function videoConstraints(){
  const video={...size};
  if(preferences.video) video.deviceId={exact:preferences.video};
  else if(preferences.facing) video.facingMode={ideal:preferences.facing};
  return video;
}
// Explicit selections must never silently open a different source.
async function acquireInputs(constraints){
  let stream;
  if(constraints.video?.width){
    try{
      stream=await media.getUserMedia({...constraints,video:{...constraints.video,
        width:{exact:640},height:{exact:480}}});
    }catch(error){
      if(!['OverconstrainedError','ConstraintNotSatisfiedError'].includes(error.name)) throw error;
    }
  }
  stream??=await media.getUserMedia(constraints);
  for(const track of stream.getTracks()){
    const requested=constraints[track.kind]?.deviceId?.exact;
    const actual=track.getSettings().deviceId;
    if(requested && actual && actual!==requested){
      stream.getTracks().forEach(t=>t.stop());
      throw new DOMException('Selected device unavailable','OverconstrainedError');
    }
  }
  return stream;
}
function audioConstraints(){
  return preferences.audio?{deviceId:{exact:preferences.audio}}:true;
}
export function capture(){
  return acquireInputs({video:videoConstraints(),audio:audioConstraints()});
}

export function deviceControls(stream,getCall,finish,notify){
  const dialog=$('devices'),flip=$('flip'),mirror=$('mirror');
  const kinds=['video','audio'];
  const track=kind=>stream.getTracks().find(t=>t.kind===kind);
  const button=kind=>$(kind==='video'?'cam':'mic');
  const select=kind=>$(kind+'-input');
  let closed=false,busy=false,generation=0,cameras=[],pending;
  const lost=()=>finish('Device disconnected. Press Start to reconnect.');
  function preview(){
    mirror.checked=preferences.mirror?preferences.mirror==='true':track('video').getSettings().facingMode!=='environment';
    $('local').classList.toggle('unmirrored',!mirror.checked);
  }
  mirror.onchange=()=>{save('mirror',String(mirror.checked));preview();};
  preview();
  for(const kind of kinds){
    const control=button(kind);
    track(kind).enabled=!control.classList.contains('off');
    track(kind).onended=lost;
    control.onclick=()=>{
      const off=control.classList.toggle('off');
      track(kind).enabled=!off;
      if(pending?.kind===kind) pending.enabled=!off;
      control.setAttribute('aria-label',kind==='video'?(off?'Turn camera on':'Turn camera off'):(off?'Unmute microphone':'Mute microphone'));
    };
    select(kind).onchange=()=>change(kind,{deviceId:{exact:select(kind).value}});
  }
  async function refresh(){
    const request=++generation;
    let devices=[];
    try{devices=await media.enumerateDevices();}catch{}
    if(closed || request!==generation) return;
    for(const kind of kinds){
      const input=select(kind),current=track(kind),id=current.getSettings().deviceId;
      const list=devices.filter(d=>d.kind===kind+'input' && d.deviceId);
      if(kind==='video') cameras=list;
      input.replaceChildren(...list.map((d,i)=>new Option(d.label||((kind==='video'?'Camera ':'Microphone ')+(i+1)),d.deviceId)));
      if(!id || !list.some(d=>d.deviceId===id)) input.add(new Option(current.label||'Current device',''),0);
      input.value=id||'';
      input.disabled=busy || input.options.length<2;
    }
    flip.hidden=cameras.length<2;
    flip.disabled=busy;
  }
  flip.onclick=()=>{
    const {deviceId,facingMode}=track('video').getSettings();
    const other=cameras[(cameras.findIndex(d=>d.deviceId===deviceId)+1)%cameras.length];
    if(facingMode==='user' || facingMode==='environment'){
      change('video',{facingMode:{exact:facingMode==='user'?'environment':'user'}},other);
    }else if(other) change('video',{deviceId:{exact:other.deviceId}});
  };
  function warn(message){
    if(dialog.open) $('device-status').textContent=message;
    else notify(message);
  }
  // A match can change while the OS device picker is open or a sender is updating.
  async function install(kind,old,fresh){
    pending=fresh;
    fresh.enabled=!button(kind).classList.contains('off');
    while(!closed && getCall()){
      const call=getCall();
      try{
        await call.setup;
        if(closed || getCall()!==call) continue;
        if(call.pc){
          const sender=call.outputs[kind];
          await sender.replaceTrack(fresh).catch(error=>{
            if(sender===call.outputs[kind]) throw error;
          });
          await call.routing?.replace(kind,fresh);
          if(sender!==call.outputs[kind]) continue;
        }
        else {
          if(kind==='video' && call.policy) await tuneCamera(fresh,call.policy);
          if(closed || getCall()!==call) continue;
          await call.outputs[kind].replaceTrack({track:fresh});
        }
        if(getCall()===call) break;
      }catch(error){
        if(getCall()===call) throw error;
      }
    }
    if(closed) return fresh.stop();
    old.onended=null;
    stream.removeTrack(old);
    stream.addTrack(fresh);
    old.stop();
    fresh.onended=lost;
    pending=null;
    if(fresh.readyState==='ended') return lost();
    if(kind==='video') preview();
  }
  async function change(kind,target,other){
    if(busy || closed) return;
    busy=true;
    $('device-status').textContent='';
    flip.disabled=true;
    for(const k of kinds) select(k).disabled=true;
    const old=track(kind),previous=old.getSettings();
    async function acquire(constraints){
      if(closed) throw Error('Stopped');
      const next=await acquireInputs({[kind]:kind==='video'?{...size,...constraints}:constraints});
      return next.getTracks()[0];
    }
    try{
      let fresh;
      try{fresh=await acquire(target);}
      catch(error){
        if(other && ['OverconstrainedError','NotFoundError'].includes(error.name)){
          fresh=await acquire({deviceId:{exact:other.deviceId}});
        }else if(kind==='video' && ['NotReadableError','AbortError'].includes(error.name)){
          // Some phones need the active lens released before opening the other.
          old.stop();
          fresh=await acquire(target);
        }else throw error;
      }
      await install(kind,old,fresh);
      if(closed) return;
      const settings=fresh.getSettings();
      save(kind,settings.deviceId||'');
      if(kind==='video') save('facing',settings.facingMode||'');
    }catch{
      pending?.stop();
      pending=null;
      if(closed) return;
      if(old.readyState==='ended'){
        try{
          const restore=previous.deviceId?{deviceId:{exact:previous.deviceId}}:{facingMode:previous.facingMode};
          await install(kind,old,await acquire(restore));
        }catch{return lost();}
      }
      if(!closed) warn('Could not switch. Original device kept.');
    }finally{
      busy=false;
      if(!closed) refresh();
    }
  }
  const prepare=settingsTabs('live');
  $('open-devices').onclick=()=>{
    prepare();
    $('device-status').textContent='';
    dialog.showModal();
    refresh();
  };
  $('devices-done').onclick=()=>dialog.close();
  media.addEventListener('devicechange',refresh);
  refresh();
  return ()=>{
    closed=true;
    pending?.stop();
    dialog.close();
    media.removeEventListener('devicechange',refresh);
  };
}

function setupMessage(){
  return $('setup-dialog').open ? $('setup-status') : $('alert');
}

// This local analyser has no playback connection. Each test owns its stream,
// including while a permission prompt or a source switch is pending.
function microphoneTest(refresh){
  const button=$('test-mic'),meter=$('mic-level');
  let active;
  function level(value){
    meter.style.setProperty('--empty',(100-value)+'%');
    meter.setAttribute('aria-valuenow',String(value));
  }
  function stop(){
    const test=active;
    if(!test) return;
    active=null;
    clearInterval(test.interval);
    clearTimeout(test.timeout);
    test.stream?.getTracks().forEach(t=>t.stop());
    test.context?.close().catch(()=>{});
    button.textContent='Test mic';
    button.setAttribute('aria-pressed','false');
    level(0);
  }
  async function start(){
    stop();
    const test=active={};
    setupMessage().textContent='';
    button.textContent='Cancel';
    button.setAttribute('aria-pressed','true');
    try{
      const context=test.context=new AudioContext();
      const ready=context.resume();
      ready.catch(()=>{}); // A cancelled permission prompt can close the context.
      const stream=await acquireInputs({audio:audioConstraints()});
      if(active!==test){
        stream.getTracks().forEach(t=>t.stop());
        return;
      }
      test.stream=stream;
      stream.getAudioTracks()[0].onended=()=>{
        if(active!==test) return;
        stop();
        setupMessage().textContent='Microphone disconnected. Select another mic to test.';
      };
      test.timeout=setTimeout(stop,30000);
      refresh();
      await ready;
      if(active!==test) return;
      const analyser=context.createAnalyser();
      analyser.fftSize=2048;
      test.source=context.createMediaStreamSource(stream);
      test.source.connect(analyser);
      const samples=new Float32Array(analyser.fftSize);
      let displayed=0;
      button.textContent='Stop test';
      test.interval=setInterval(()=>{
        analyser.getFloatTimeDomainData(samples);
        let energy=0;
        for(const sample of samples) energy+=sample*sample;
        // Map RMS from -60 dBFS to 0 dBFS with a short release.
        const db=10*Math.log10(energy/samples.length || 1e-12);
        displayed=Math.max(displayed-8,Math.min(100,Math.round((db+60)*100/60)));
        level(displayed);
      },50);
    }catch{
      if(active!==test) return;
      stop();
      setupMessage().textContent='Could not test this microphone. Check permissions or choose another mic.';
    }
  }
  button.onclick=()=>active?stop():start();
  return {stop,switchInput(){if(active) start()}};
}

// The lobby owns a video-only stream. It never joins a match.
export function deviceSetup(autoPreview=true){
  const panel=$('setup'),preview=$('preview'),feed=$('preview-feed'),mirror=$('setup-mirror');
  let request=0,inventory=0;
  const micTest=microphoneTest(refresh);
  const dialog=$('setup-dialog'),mini=$('mini-preview'),miniFeed=$('mini-feed');
  let dialogOnly=false,paused=false,resumePreview=autoPreview;
  function syncMini(){
    const stream=dialog.open?feed.srcObject:null;
    if(miniFeed.srcObject!==stream) miniFeed.srcObject=stream;
    miniFeed.hidden=!stream;
    miniFeed.classList.toggle('mirror',mirror.checked);
    mini.setAttribute('aria-pressed',String(Boolean(stream)));
    mini.querySelector('span').textContent=stream?'Stop':preview.hasAttribute('aria-busy')?'Cancel':'Preview';
  }
  function togglePreview(inside){
    paused=Boolean(feed.srcObject || preview.hasAttribute('aria-busy'));
    if(paused) stop();
    else{dialogOnly=inside;open('video')}
  }
  function defaultPreview(inside){
    if(paused || panel.hidden || document.hidden || !media || feed.srcObject || preview.hasAttribute('aria-busy')) return;
    dialogOnly=inside;
    open('video');
  }
  mini.onclick=()=>togglePreview(true);
  const prepare=settingsTabs('setup',()=>micTest.stop());
  $('setup-gear').onclick=()=>{
    prepare();
    $('alert').textContent='';
    $('setup-status').textContent='';
    refresh();
    dialogOnly=false;
    dialog.showModal();
    defaultPreview(true);
    syncMini();
  };
  $('setup-done').onclick=()=>dialog.close();
  dialog.onclose=()=>{
    micTest.stop();
    if(dialogOnly) stop();
    syncMini();
  };
  function syncMirror(){
    const facing=feed.srcObject?.getVideoTracks()[0]?.getSettings().facingMode || preferences.facing;
    mirror.checked=preferences.mirror?preferences.mirror==='true':facing!=='environment';
    feed.classList.toggle('mirror',mirror.checked);
    syncMini();
  }
  function stop(){
    request++;
    preview.removeAttribute('aria-busy');
    feed.srcObject?.getTracks().forEach(t=>t.stop());
    feed.srcObject=null;
    feed.hidden=true;
    preview.classList.remove('active');
    preview.setAttribute('aria-pressed','false');
    preview.querySelector('span').textContent='Preview';
    syncMini();
    if(!panel.hidden) $('badge').textContent='Camera off';
  }
  async function refresh(){
    if(panel.hidden || !media) return;
    const version=++inventory;
    let devices=[];
    try{devices=await media.enumerateDevices();}catch{}
    if(version!==inventory || panel.hidden) return;
    for(const kind of ['video','audio']){
      const input=$('setup-'+kind),name=kind==='video'?'camera':'mic';
      const choices=devices.filter(d=>d.kind===kind+'input' && d.deviceId);
      input.replaceChildren(new Option('Default '+name,''));
      for(const [i,d] of choices.entries()){
        input.add(new Option(d.label || (kind==='video'?'Camera ':'Microphone ')+(i+1),d.deviceId));
      }
      if(!choices.length) input.add(new Option('Allow '+name+' access…','permission'));
      const saved=preferences[kind];
      if(saved && !choices.some(d=>d.deviceId===saved)){
        input.add(new Option('Saved '+name+' (not listed)',saved));
      }
      input.value=saved || '';
    }
  }
  async function open(kind){
    if(!media){setupMessage().textContent='Camera and microphone access requires HTTPS.';return;}
    if(kind==='video'){
      stop();
      preview.setAttribute('aria-busy','true');
      preview.querySelector('span').textContent='Cancel';
      syncMini();
    }
    const current=request;
    setupMessage().textContent='';
    try{
      const stream=await acquireInputs(kind==='video'?{video:videoConstraints()}:{audio:true});
      if(kind==='audio' || current!==request || panel.hidden || document.hidden){
        stream.getTracks().forEach(t=>t.stop());
        return;
      }
      feed.srcObject=stream;
      stream.getVideoTracks()[0].onended=()=>{if(feed.srcObject===stream) stop()};
      feed.hidden=false;
      preview.classList.add('active');
      preview.setAttribute('aria-pressed','true');
      preview.querySelector('span').textContent='Stop preview';
      $('badge').textContent='Preview only';
      syncMirror();
    }catch(error){
      if(current===request && kind==='video') paused=true;
      if(current===request) setupMessage().textContent=kind==='audio'?'Check microphone permissions and try again.'
        :error.name==='NotAllowedError'?'Allow camera access and try Preview again.'
        :'Could not open that camera. Choose another camera or Default camera, then retry Preview.';
    }finally{
      if(current===request){
        if(kind==='video'){
          preview.removeAttribute('aria-busy');
          if(!feed.srcObject) stop();
        }
        refresh();
      }
    }
  }
  preview.onclick=()=>togglePreview(false);
  mirror.onchange=()=>{save('mirror',String(mirror.checked));syncMirror()};
  for(const kind of ['video','audio']){
    const input=$('setup-'+kind);
    input.onchange=()=>{
      setupMessage().textContent='';
      if(input.value==='permission'){
        if(kind==='audio') micTest.stop();
        save(kind,'');
        if(kind==='video' && !feed.srcObject) dialogOnly=true;
        return open(kind);
      }
      save(kind,input.value);
      if(kind==='audio') micTest.switchInput();
      if(kind==='video'){
        save('facing','');
        if(feed.srcObject || preview.hasAttribute('aria-busy')) open(kind);
        else syncMirror();
      }
    };
  }
  function show(){
    panel.inert=false;
    panel.hidden=false;
    syncMirror();
    refresh();
  }
  function release(){
    stop();
    micTest.stop();
  }
  function prepareCapture(){
    dialog.close();
    panel.inert=true;
    resumePreview=false;
    release();
  }
  window.addEventListener('pagehide',release);
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){
      resumePreview=!panel.hidden && Boolean(feed.srcObject || preview.hasAttribute('aria-busy'));
      release();
    }else if(resumePreview){
      resumePreview=false;
      defaultPreview(dialog.open && dialogOnly);
    }
  });
  media?.addEventListener('devicechange',refresh);
  show();
  if(autoPreview && !document.hidden){
    resumePreview=false;
    defaultPreview(false);
  }
  return {show,prepareCapture,hide(){panel.hidden=true}};
}
