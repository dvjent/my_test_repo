// Messages stay in memory only while their thread is open.
export function inbox({$,name,sound,scope,sync,back}){
  const panel=$('book'),view=$('dm'),log=$('dm-log'),list=$('dm-list');
  const input=$('dm-input'),send=$('dm-form').querySelector('button');
  const alerts=$('dm-alerts'),toast=$('dm-alert'),badge=$('dm-total');
  let current,rows=[],ready=false,timeout,setting;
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
    view.hidden=true;
    list.replaceChildren();
    log.replaceChildren();
    input.value='';
    $('inbox-open').hidden=false;
  }
  function renderList(){
    list.replaceChildren();
    if(!rows.length) list.textContent='Your mutual friends will appear here.';
    for(const row of rows){
      const button=document.createElement('button');
      button.className='person';
      button.innerHTML='<b></b><span></span>';
      button.firstChild.textContent=(row.name.match(/[A-Z]/g)||[]).join('');
      const label=button.lastChild;
      label.textContent=name(row);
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
    toast.hidden=true;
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
  function update(state){
    const next=(state?.items||[]).filter(r=>r.state==='friends').sort((a,b)=>(b.updated||0)-(a.updated||0));
    const total=next.reduce((sum,r)=>sum+(r.unread||0),0);
    const incoming=ready && next.some(r=>r.unread>(find(r.id)?.unread||0) &&
      !(current?.id===r.id && visible(current)));
    rows=next;
    ready=!!state;
    badge.hidden=!total;
    badge.textContent=total>99?'99+':String(total);
    $('inbox-open').textContent='Inbox'+(total?' · '+total:'');
    if(total) $('open-book').setAttribute('aria-label',$('open-book').getAttribute('aria-label')+', '+total+' unread messages');
    if(!total) toast.hidden=true;
    if(incoming && alerts.checked){
      sound();
      if(!panel.open){
        toast.hidden=false;
        clearTimeout(timeout);
        timeout=setTimeout(()=>toast.hidden=true,6000);
      }
    }
    if(view.hidden) return;
    if(!current) return renderList();
    const row=find(current.id);
    if(!row){
      reset();
      panel.close();
    }else if((row.last||0)!==current.last) load(current);
    else mark(current);
  }
  $('inbox-open').onclick=toast.onclick=()=>open();
  $('dm-back').onclick=()=>current?open():back();
  log.onscroll=()=>{if(current) mark(current)};
  alerts.onchange=()=>{
    toast.hidden=true;
    try{localStorage.setItem(setting,String(alerts.checked))}
    catch{error('Could not save alerts on this device.')}
  };
  function init(key){
    reset();
    ready=false;
    rows=[];
    setting='hello.dm.alerts.'+key;
    try{alerts.checked=localStorage.getItem(setting)!=='false'}catch{}
  }
  return {update,open,reset,init};
}
