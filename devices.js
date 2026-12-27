const $=id=>document.getElementById(id);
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
export function capture(){
  const video={...size};
  if(preferences.video) video.deviceId={ideal:preferences.video};
  if(preferences.facing) video.facingMode={ideal:preferences.facing};
  return media.getUserMedia({video,audio:preferences.audio?{deviceId:{ideal:preferences.audio}}:true});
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
        if(call.pc) await call.outputs[kind].replaceTrack(fresh);
        else await call.outputs[kind].replaceTrack({track:fresh});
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
      const next=await media.getUserMedia({[kind]:kind==='video'?{...size,...constraints}:constraints});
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
  $('open-devices').onclick=()=>{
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
