// Messages stay in memory only while their thread is open.
export function inbox({$,startVideo,name,avatar,saved,scope,sync,back}){
  const panel=$('book'),view=$('dm'),log=$('dm-log'),list=$('dm-list');
  const input=$('dm-input'),send=$('dm-form').querySelector('button');
  const badge=$('dm-total');
  let current,rows=[];
  const find=id=>rows.find(row=>row.id===id);
  const bottom=()=>log.scrollHeight-log.scrollTop-log.clientHeight<24;
  const visible=t=>t===current && panel.open && !document.hidden && bottom();
  const error=text=>{$('book-error').textContent=text};
  const stamp=ms=>new Date(ms).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
  async function request(t,op,data={}){
    const res=await fetch('/direct',{method:'POST',cache:'no-store',
      headers:{'Content-Type':'application/json','X-Guest':scope()},
      body:JSON.stringify({id:t.id,op,...data})});
    if(!res.ok) throw Error();
    return res.json();
  }
  function reset(){
    current=null;
    $('invite-avatar').replaceChildren();
    delete $('invite-avatar').dataset.user;
    confirming=false;
    $('video-invite').hidden=true;
    view.hidden=true;
    list.replaceChildren();
    log.replaceChildren();
    input.value='';
    $('inbox-open').hidden=false;
  }
  function renderList(){
    list.replaceChildren();
    if(!rows.length) list.textContent='Your mutual friends will appear here.';
    const contacts=saved();
    for(const row of rows){
      const button=document.createElement('button');
      button.className='person';
      button.innerHTML='<b></b><span></span>';
      avatar(button.firstChild,row,contacts[row.key]);
      const label=button.lastChild;
      label.textContent=contacts[row.key]?.alias||row.name;
      const sub=document.createElement('small');
      sub.textContent=row.updated?stamp(row.updated):'Start a conversation';
      label.append(sub);
      if(row.unread){
        const count=document.createElement('strong');
        count.className='dm-count';
        count.textContent=row.unread+' new';
        button.append(count);
      }
      button.onclick=()=>open(row.id);
      list.append(button);
    }
  }
  function open(id){
    reset();
    error('');
    $('directory').hidden=$('inbox-open').hidden=$('contact-form').hidden=true;
    view.hidden=false;
    const row=find(id);
    $('book-title').textContent=row?name(row):'Inbox';
    $('dm-back').textContent=row?'‹ Inbox':'‹ Connections';
    list.hidden=!!row;
    $('dm-thread').hidden=!row;
    if(!panel.open) panel.showModal();
    $('dm-back').focus();
    if(row){
      current={id,items:[],last:0,read:0};
      send.disabled=false;
      load(current);
    }else renderList();
    renderVideo();
    sync();
  }
  async function mark(t){
    if(!visible(t)||!t.last||t.read>=t.last||!find(t.id)?.unread) return;
    t.read=t.last;
    try{await request(t,'read',{through:t.read});sync()}
    catch{if(current===t) t.read=0}
  }
  function render(t,pin,offset){
    log.replaceChildren();
    if(t.more){
      const older=document.createElement('button');
      older.textContent='Earlier messages';
      older.onclick=()=>load(t,true);
      log.append(older);
    }
    if(!t.items.length) log.textContent='Say hello to '+name(find(t.id))+'.';
    for(const msg of t.items){
      const bubble=document.createElement('p'),time=document.createElement('time');
      if(msg.mine) bubble.className='outgoing';
      bubble.dir='auto';
      bubble.textContent=msg.body;
      time.textContent=stamp(msg.created);
      bubble.append(time);
      log.append(bubble);
    }
    if(pin) log.scrollTop=log.scrollHeight;
    else if(offset) log.scrollTop=log.scrollHeight-offset;
    mark(t);
  }
  async function load(t,older=false){
    if(t.loading){t.again=true;return}
    t.loading=true;
    const before=older?t.items[0].seq:undefined;
    try{
      const page=await request(t,'thread',{before});
      if(t!==current) return;
      const pin=!older && (!t.last||bottom()||t.pin);
      const offset=older?log.scrollHeight-log.scrollTop:0;
      const first=page.messages[0]?.seq;
      // Keep earlier pages when the latest page overlaps them.
      if(older) t.items.unshift(...page.messages);
      else if(t.items.some(m=>m.seq===first) && page.more)
        t.items=[...t.items.filter(m=>m.seq<first),...page.messages];
      else {t.items=page.messages;t.more=page.more}
      if(older) t.more=page.more;
      t.pin=false;
      t.last=t.items.at(-1)?.seq||0;
      render(t,pin,offset);
    }catch{
      if(t===current) error('Could not load messages. Reopen the inbox to retry.');
    }finally{
      t.loading=false;
      if(t===current && t.again){t.again=false;load(t)}
    }
  }
  $('dm-form').onsubmit=async e=>{
    e.preventDefault();
    const t=current,body=input.value.trim();
    if(!t||!body||send.disabled) return;
    if(t.retry?.body!==body) t.retry={body,token:crypto.randomUUID()};
    send.disabled=true;
    error('');
    try{
      await request(t,'post',t.retry);
      if(current!==t) return;
      if(input.value.trim()===body) input.value='';
      t.retry=null;
      t.pin=true;
      load(t);
      sync();
    }catch{
      if(current===t) error('Could not confirm delivery. Wait a moment and try again.');
    }finally{if(current===t) send.disabled=false}
  };
  let video,authorization,confirming=false,expires,clock,outcome;
  const pending=()=>video?.incoming && !video.accepted && video.id;
  const idle=()=>!$('setup').hidden && !$('stop').disabled;
  function renderVideo(){
    const here=current && video?.id===current.id;
    $('review-invite').hidden=!video || !!here || video.accepted;
    $('review-invite').textContent=pending()?'Review video invitation':'View sent invitation';
    $('video-invite').hidden=!current || !!video || confirming || !idle();
    $('video-status').textContent=current && outcome?.id===current.id?outcome.text:'';
    const card=$('video-card');
    card.hidden=!current || !(here || confirming);
    if(card.hidden) return;
    const row=find(current.id);
    if(row && $('invite-avatar').dataset.user!==row.id){
      avatar($('invite-avatar'),row,saved()[row.key]);
      $('invite-avatar').dataset.user=row.id;
    }
    const accept=$('video-confirm'),cancel=$('video-cancel');
    const seconds=Math.max(0,Math.ceil((expires-Date.now())/1000));
    $('video-heading').textContent=confirming?'Invite to a private video call?':
      video.accepted?'Connecting…':video.incoming?'Private video invitation':'Waiting for a reply';
    $('video-detail').textContent=confirming?'Expires in 60 seconds. Video and audio are shared only after acceptance.':
      video.accepted?'Joining on the devices that agreed.':
      seconds+'s left · '+(video.incoming?'Join to share your camera and microphone.':'You can cancel at any time.');
    accept.hidden=!confirming && (!video.incoming || video.accepted);
    accept.textContent=confirming?'Send invite':'Join video';
    cancel.textContent=!confirming && video.incoming?'Decline':'Cancel';
  }
  $('review-invite').onclick=()=>{if(video) open(video.id)};
  $('video-invite').onclick=()=>{
    if(!current || video || !idle()) return;
    error('');
    confirming=true;
    outcome=null;
    renderVideo();
    $('video-confirm').focus();
  };
  $('video-cancel').onclick=()=>{
    authorization=null;
    if(confirming){confirming=false;renderVideo()}
    else if(video) sync({action:'video-close',invite:video.invite});
  };
  $('video-confirm').onclick=async()=>{
    if(!idle() || !current || (!confirming && !video)) return;
    const change=confirming?{action:'video-send',id:current.id}:
      {action:'video-accept',invite:video?.invite};
    $('video-confirm').disabled=$('video-cancel').disabled=true;
    try{await sync({...change,key:crypto.randomUUID()})}
    finally{$('video-confirm').disabled=$('video-cancel').disabled=false}
  };
  function updateVideo(next){
    const previous=video;
    // The active matching tab handles priority invitations in its video panel.
    video=next?.priority?null:next;
    clearInterval(clock);
    if(!video){
      if(previous){
        authorization=null;
        outcome={id:previous.id,text:Date.now()>=expires-500?'Invitation expired.':'Invitation closed.'};
      }
      return;
    }
    outcome=null;
    confirming=false;
    expires=Date.now()+video.remaining;
    clock=setInterval(()=>{
      if(Date.now()>=expires){clearInterval(clock);sync()}
      else renderVideo();
    },1000);
    if(video.accepted && authorization?.invite===video.invite && !document.hidden){
      const session={...authorization,id:video.id};
      authorization=null;
      if(idle()){
        panel.close();
        startVideo(session);
      }else sync({action:'video-close',invite:video.invite});
    }
  }
  function videoEnded(session,text){
    if(video?.invite===session.invite && video.accepted){
      video=null;
      clearInterval(clock);
      sync({action:'video-close',invite:session.invite});
    }
    outcome={id:session.id,text};
    if(find(session.id) && !document.hidden) open(session.id);
  }
  function update(state){
    const next=(state?.items||[]).filter(r=>r.state==='friends').sort((a,b)=>(b.updated||0)-(a.updated||0));
    if(state) updateVideo(state.video);
    const total=next.reduce((sum,r)=>sum+(r.unread||0),0);
    rows=next;
    const count=total+(pending()?1:0);
    badge.hidden=!count;
    badge.textContent=count>99?'99+':String(count);
    $('inbox-open').textContent='Inbox'+(total?' · '+total:'');
    if(total) $('open-book').setAttribute('aria-label',$('open-book').getAttribute('aria-label')+', '+total+' unread messages');
    if(pending()) $('open-book').setAttribute('aria-label',$('open-book').getAttribute('aria-label')+', video invitation');
    renderVideo();
    if(view.hidden) return;
    if(!current) return renderList();
    const row=find(current.id);
    if(!row){
      reset();
      panel.close();
    }else if((row.last||0)!==current.last) load(current);
    else mark(current);
  }
  $('inbox-open').onclick=()=>open();
  $('dm-back').onclick=()=>current?open():back();
  log.onscroll=()=>{if(current) mark(current)};
  function init(){
    reset();
    rows=[];
  }
  return {update,open,reset,init,pending,videoEnded,authorize(v,key){authorization={invite:v.invite,key}}};
}
