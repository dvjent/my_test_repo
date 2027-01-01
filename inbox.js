// Drafts stay in this tab. Only Inbox preferences persist locally.
export function inbox({$,startVideo,name,avatar,saved,scope,sync,back}){
  const panel=$('book'),view=$('dm'),log=$('dm-log'),list=$('dm-list');
  const input=$('dm-input'),send=$('dm-form').querySelector('button');
  const badge=$('dm-total');
  let current,rows=[],calls=[],historyOpen=false,selected,reading=false;
  const missed=()=>calls.filter(c=>c.unread).length;
  const duration=seconds=>[Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
  const callLabel=c=>c.seconds===null?(c.incoming?'Missed video call':'No answer'):
    (c.incoming?'Incoming':'Outgoing')+' · '+duration(c.seconds);
  const find=id=>rows.find(row=>row.id===id);
  const bottom=()=>log.scrollHeight-log.scrollTop-log.clientHeight<24;
  const visible=t=>t===current && !t.jump && panel.open && !options.open && !document.hidden && bottom();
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
    clearTimeout(lookupTimer);
    lookupVersion++;
    if(manage.open) manage.close();
    if(current && find(current.id)){
      finishEdit(current);
      if(input.value) drafts.set(current.id,{body:input.value,reply:current.reply});
      else drafts.delete(current.id);
    }
    if(current){
      stopTyping(current);
      clearTimeout(current.expireTyping);
      setReply(current);
    }
    typing.hidden=true;
    typing.lastElementChild.textContent='';
    if(options.open) options.close();
    current=null;
    selected=null;
    historyOpen=false;
    $('call-avatar').replaceChildren();
    $('call-name').textContent=$('call-info').textContent='';
    $('call-detail').hidden=$('clear-calls').hidden=true;
    $('invite-avatar').replaceChildren();
    delete $('invite-avatar').dataset.user;
    confirming=false;
    $('video-invite').hidden=true;
    if(!panel.open){search.value='';onlyUnread=false}
    view.hidden=true;
    list.replaceChildren();
    log.replaceChildren();
    input.value='';
    $('inbox-open').hidden=false;
  }
  function renderCalls(){
    const chosen=calls.find(c=>c.seq===selected);
    $('dm-back').textContent=chosen?'‹ Calls':'‹ Connections';
    $('call-detail').hidden=!chosen;
    $('inbox-tabs').hidden=list.hidden=!!chosen;
    $('clear-calls').hidden=!!chosen||!calls.length;
    const contacts=saved();
    if(chosen){
      const row=find(chosen.id);
      avatar($('call-avatar'),row,contacts[row.key]);
      $('call-name').textContent=name(row);
      $('call-info').textContent=callLabel(chosen)+' · '+stamp(chosen.started);
      $('call-back').disabled=reading||!!video||!idle();
      $('call-hint').textContent=video?'An invitation is already pending.':!idle()?'Stop matching to call back.':'Sends a new invitation. Video starts only after acceptance.';
      return;
    }
    selected=null;
    if(!calls.length) list.textContent='No recent calls';
    const today=new Date(),yesterday=new Date();
    yesterday.setDate(today.getDate()-1);
    let day;
    for(const call of calls){
      const row=find(call.id),date=new Date(call.started);
      if(day!==date.toDateString()){
        day=date.toDateString();
        const heading=document.createElement('h3');
        heading.textContent=day===today.toDateString()?'Today':day===yesterday.toDateString()?'Yesterday':
          date.toLocaleDateString(undefined,{month:'short',day:'numeric'});
        list.append(heading);
      }
      const button=document.createElement('button');
      button.className='person';
      button.innerHTML='<b></b><span></span><time></time>';
      avatar(button.firstChild,row,contacts[row.key]);
      const label=button.children[1],sub=document.createElement('small');
      label.textContent=contacts[row.key]?.alias||row.name;
      sub.textContent=callLabel(call);
      if(call.incoming && call.seconds===null) sub.className='missed';
      label.append(sub);
      button.lastChild.textContent=date.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
      button.onclick=()=>{selected=call.seq;renderList();$('call-message').focus()};
      list.append(button);
    }
    if(missed() && !reading && !document.hidden){
      reading=true;
      sync({action:'calls-read',through:calls[0].seq}).finally(()=>{reading=false;if(selected) renderCalls()});
    }
  }
  const search=$('dm-search'),previews=$('dm-previews'),manage=$('dm-manage');
  const drafts=new Map();
  let prefs={},onlyUnread=false,lookupTimer,lookupVersion=0;
  const muted=id=>!!prefs.muted?.[id];
  function savePrefs(){
    try{localStorage.setItem('hello.inbox.'+scope(),JSON.stringify(prefs))}catch{}
  }
  function context(el,fn){
    let timer;
    const cancel=()=>clearTimeout(timer);
    el.oncontextmenu=e=>{e.preventDefault();cancel();fn()};
    el.onpointerdown=e=>{
      if(e.pointerType!=='touch') return;
      cancel();
      const x=e.clientX,y=e.clientY;
      el.onpointermove=p=>{if(Math.hypot(p.clientX-x,p.clientY-y)>10) cancel()};
      timer=setTimeout(()=>{if(el.isConnected) fn()},500);
    };
    el.onpointerup=el.onpointercancel=el.onpointerleave=cancel;
  }
  function settings(row){
    if(manage.open) return;
    $('dm-person').textContent=name(row);
    const toggle=(key,id,label)=>{
      const values=prefs[key]??={};
      const enabled=!!values[row.id];
      $(id).textContent=(enabled?'Un'+label.toLowerCase():label);
      $(id).onclick=()=>{
        manage.close();
        if(!find(row.id)) return;
        if(enabled) delete values[row.id];
        else values[row.id]=Date.now();
        savePrefs();
        renderList();
        sync();
      };
    };
    toggle('pins','dm-pin','Pin conversation');
    toggle('muted','dm-mute','Mute messages');
    manage.dataset.id=row.id;
    manage.showModal();
  }
  $('dm-dismiss').onclick=()=>manage.close();
  $('dm-all').onclick=()=>{onlyUnread=false;renderList()};
  $('dm-unread').onclick=()=>{onlyUnread=true;renderList()};
  search.oninput=()=>renderList(true);
  previews.onchange=()=>{prefs.previews=previews.checked;savePrefs();renderList()};
  function renderList(debounce=false){
    clearTimeout(lookupTimer);
    const version=++lookupVersion;
    $('messages-tab').setAttribute('aria-pressed',String(!historyOpen));
    $('calls-tab').setAttribute('aria-pressed',String(historyOpen));
    $('dm-tools').hidden=historyOpen;
    if(historyOpen){list.replaceChildren();return renderCalls()}
    $('dm-all').setAttribute('aria-pressed',String(!onlyUnread));
    $('dm-unread').setAttribute('aria-pressed',String(onlyUnread));
    const query=search.value.trim().toLowerCase();
    const contacts=saved(),pins=prefs.pins||{};
    const sorted=rows.filter(r=>!onlyUnread||r.unread).sort((a,b)=>(pins[b.id]||0)-(pins[a.id]||0));
    const draw=(results=[],empty='')=>{
      if(version!==lookupVersion) return;
      const offset=list.scrollTop;
      list.replaceChildren();
      for(const row of sorted){
        const title=contacts[row.key]?.alias||row.name;
        const byText=query && ![title,row.name].some(n=>n.toLowerCase().includes(query));
        const matches=results.filter(m=>m.id===row.id);
        for(const match of byText?matches:[null]){
          const entry=document.createElement('div'),button=document.createElement('button');
          entry.className='dm-entry';
          button.className='person';
          button.innerHTML='<b></b><span></span>';
          avatar(button.firstChild,row,contacts[row.key]);
          if(row.online){
            button.firstChild.className='dm-online';
            button.firstChild.dataset.status=row.status;
            button.firstChild.setAttribute('aria-label',row.status||'Online');
            button.firstChild.title=row.status||'Online';
          }
          const label=button.lastChild;
          label.textContent=title+(pins[row.id]?' 📌':'')+(muted(row.id)?' 🔕':'');
          const sub=document.createElement('small'),draft=drafts.get(row.id)?.body;
          const preview=!query&&previews.checked&&matches[0]?.seq===row.last?matches[0].body:'';
          sub.textContent=match?match.body:draft?'Draft'+(previews.checked?' · '+draft:''):
            preview||(row.updated?stamp(row.updated):'Start a conversation');
          sub.dir='auto';
          label.append(sub);
          if(row.unread&&!muted(row.id)){
            const count=document.createElement('strong');
            count.className='dm-count';
            count.textContent=row.unread+' new';
            button.append(count);
          }
          button.onclick=()=>{if(!manage.open) open(row.id,false,match?.seq)};
          const more=document.createElement('button');
          more.className='dm-menu';
          more.textContent='•••';
          more.setAttribute('aria-label','Manage '+title);
          more.onclick=()=>settings(row);
          context(button,more.onclick);
          entry.append(button,more);
          list.append(entry);
        }
      }
      if(!list.childElementCount) list.textContent=empty||(query?'No matches found.':onlyUnread?'You’re all caught up.':'Your mutual friends will appear here.');
      list.scrollTop=offset;
    };
    if(!sorted.length||(!query&&!previews.checked)) return draw();
    if(debounce||!list.childElementCount||!previews.checked) draw([],'Searching…');
    lookupTimer=setTimeout(async()=>{
      try{draw((await request({},'lookup',{query})).results)}
      catch{if(version===lookupVersion){draw();error('Could not load message text. Try again.')}}
    },debounce?220:0);
  }
  function open(id,showCalls=false,target){
    reset();
    error('');
    $('directory').hidden=$('inbox-open').hidden=$('contact-form').hidden=true;
    view.hidden=false;
    const row=find(id);
    $('book-title').textContent=row?name(row):'Inbox';
    $('dm-back').textContent=row?'‹ Inbox':'‹ Connections';
    historyOpen=showCalls && !row;
    $('inbox-note').textContent=historyOpen?'Mutual friends only · Up to 50 calls for 30 days.':
      'Mutual friends only · Messages expire after 30 days.';
    $('inbox-tabs').hidden=list.hidden=!!row;
    $('dm-tools').hidden=!!row||historyOpen;
    $('thread-calls').hidden=!row;
    $('dm-thread').hidden=!row;
    if(!panel.open) panel.showModal();
    $('dm-back').focus();
    if(row){
      const draft=drafts.get(id);
      current={id,items:[],last:0,read:0,jump:target,restore:draft?.reply};
      input.value=draft?.body||'';
      showTyping(row);
      send.disabled=false;
      load(current);
    }else renderList();
    renderVideo();
    if(!historyOpen || !reading) sync();
  }
  async function mark(t){
    if(!visible(t)||!t.last||t.read>=t.last||!find(t.id)?.unread) return;
    t.read=t.last;
    try{await request(t,'read',{through:t.read});sync()}
    catch{if(current===t) t.read=0}
  }
  const options=$('dm-options'),replyBar=$('dm-reply'),typing=$('dm-typing');
  const acknowledging=new Map();
  // An inbox update arriving in this browser is delivery. Opening the thread
  // at the latest message while visible is a separate read acknowledgement.
  function acknowledge(row){
    if(!row.pending || acknowledging.get(row.id)>=row.pending) return;
    acknowledging.set(row.id,row.pending);
    request(row,'delivered',{through:row.pending}).catch(()=>{
      if(acknowledging.get(row.id)===row.pending) acknowledging.delete(row.id);
    });
  }
  function stopTyping(t){
    if(!t?.typingAt) return;
    clearTimeout(t.idle);
    t.typingAt=0;
    request(t,'typing',{active:false}).catch(()=>{});
  }
  input.oninput=()=>{
    const t=current;
    if(!t || t.edit || !input.value.trim() || document.hidden) return stopTyping(t);
    if(!t.typingAt || Date.now()-t.typingAt>=2000){
      t.typingAt=Date.now();
      request(t,'typing',{active:true}).catch(()=>{});
    }
    clearTimeout(t.idle);
    t.idle=setTimeout(()=>stopTyping(t),2400);
  };
  input.onblur=()=>stopTyping(current);
  document.addEventListener('visibilitychange',()=>{if(document.hidden) stopTyping(current)});
  function showTyping(row){
    clearTimeout(current.expireTyping);
    typing.hidden=!row.typing;
    if(row.typing){
      typing.lastElementChild.textContent=name(row)+' is typing…';
      current.expireTyping=setTimeout(()=>{typing.hidden=true},row.typing);
    }
  }
  const exact=ms=>new Date(ms).toLocaleString();
  const clockTime=ms=>new Date(ms).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
  function setReply(t,msg){
    const pinned=bottom();
    t.reply=msg?.seq;
    replyBar.hidden=!msg;
    $('dm-quote-name').textContent=msg?'Replying to '+(msg.mine?'yourself':name(find(t.id))):'';
    $('dm-quote-text').textContent=msg?.body||'';
    if(pinned) log.scrollTop=log.scrollHeight;
  }
  function finishEdit(t){
    if(!t.edit) return;
    input.value=t.edit.draft;
    t.edit=null;
    send.textContent='Send';
    $('dm-unquote').setAttribute('aria-label','Cancel reply');
    setReply(t,t.items.find(m=>m.seq===t.reply&&!m.deleted));
  }
  function startEdit(t,msg){
    finishEdit(t);
    stopTyping(t);
    t.edit={msg:{...msg},draft:input.value};
    input.value=msg.body;
    send.textContent='Save';
    replyBar.hidden=false;
    $('dm-unquote').setAttribute('aria-label','Cancel edit');
    $('dm-quote-name').textContent='Editing your message';
    $('dm-quote-text').textContent=msg.body;
    input.focus();
    input.select();
    jump(t,msg.seq);
  }
  async function change(t,msg,op,data){
    try{
      await request(t,op,{through:msg.seq,...data});
      if(t!==current) return;
      if(op==='edit'&&t.edit?.msg===msg) finishEdit(t);
      load(t);
      sync();
    }catch{
      if(t===current){error('Could not update this message. Check the latest version and try again.');load(t)}
    }
  }
  function reactions(t,msg){
    const picker=$('dm-emojis');
    picker.replaceChildren();
    picker.hidden=!!(msg.mine||msg.deleted);
    if(picker.hidden) return;
    for(const emoji of ['❤️','😂','👍','😮','😢','🔥']){
      const button=document.createElement('button');
      button.textContent=emoji;
      button.setAttribute('aria-pressed',String(emoji===msg.reaction));
      button.onclick=()=>{options.close();change(t,msg,'react',{emoji:emoji===msg.reaction?null:emoji})};
      picker.append(button);
    }
  }
  $('dm-unquote').onclick=()=>{if(current.edit) finishEdit(current);else setReply(current);input.focus()};
  function inspect(t,msg){
    if(t!==current) return;
    if(options.open) return;
    t.inspect=msg.seq;
    reactions(t,msg);
    const edit=$('dm-edit');
    edit.hidden=!msg.mine||!!msg.deleted;
    edit.onclick=()=>{options.close();startEdit(t,msg)};
    const remove=$('dm-remove'),reply=$('dm-reply-action');
    $('dm-action-title').textContent=msg.mine?'Your message':name(find(t.id));
    const details=$('dm-details');
    details.textContent='Sent '+exact(msg.created);
    if(msg.mine && !msg.deleted){
      if(msg.delivered) details.textContent+='\nDelivered '+exact(msg.delivered);
      if(msg.seen) details.textContent+=msg.readAt?'\nRead '+exact(msg.readAt):'\nRead';
    }
    if(msg.edited) details.textContent+='\nEdited '+exact(msg.edited);
    reply.hidden=!!msg.deleted;
    reply.onclick=()=>{options.close();finishEdit(t);setReply(t,msg);input.focus()};
    remove.hidden=!msg.mine||!!msg.deleted;
    remove.disabled=false;
    remove.textContent='Delete';
    remove.onclick=()=>{
      $('dm-action-title').textContent='Delete this message?';
      details.textContent='This removes the text for both friends, including in quoted replies. You can’t undo this.';
      edit.hidden=reply.hidden=true;
      remove.textContent='Delete message';
      remove.onclick=async()=>{
        remove.disabled=true;
        try{
          await request(t,'delete',{through:msg.seq});
          if(t===current){options.close();load(t);sync()}
        }catch{
          if(t===current){options.close();error('Could not delete the message. Please try again.')}
        }
      };
    };
    options.showModal();
  }
  $('dm-cancel').onclick=()=>options.close();
  options.onclose=()=>{
    $('dm-emojis').replaceChildren();
    $('dm-edit').onclick=$('dm-reply-action').onclick=$('dm-remove').onclick=null;
    $('dm-action-title').textContent=$('dm-details').textContent='';
    if(current) mark(current);
  };
  function jump(t,seq){
    const target=$('dm-msg-'+seq);
    if(target){
      t.jump=null;
      target.scrollIntoView({block:'nearest'});
      mark(t);
      if(t.highlight) $('dm-msg-'+t.highlight)?.classList.remove('dm-highlight');
      clearTimeout(t.highlightTimer);
      t.highlight=seq;
      target.classList.add('dm-highlight');
      t.highlightTimer=setTimeout(()=>{
        t.highlight=null;
        if(t===current) $('dm-msg-'+seq)?.classList.remove('dm-highlight');
      },1800);
    }else if(t.more && t.items[0]?.seq>seq){
      t.jump=seq;
      load(t,true);
    }else{
      t.jump=null;
      error('Original message unavailable.');
    }
  }
  function messageRow(t,msg){
    const row=document.createElement('div'),bubble=document.createElement('p');
    const time=document.createElement('time'),more=document.createElement('button');
    row.className='dm-row'+(msg.mine?' dm-mine':'');
    row.id='dm-msg-'+msg.seq;
    if(t.highlight===msg.seq) row.classList.add('dm-highlight');
    if(msg.mine) bubble.className='outgoing';
    if(msg.deleted) bubble.classList.add('dm-deleted');
    if(msg.replyTo){
      const q=msg.quote,quote=document.createElement('button');
      quote.className='dm-quote';
      const who=document.createElement('strong'),excerpt=document.createElement('span');
      who.textContent=q?(q.mine?'You':name(find(t.id))):'Original message';
      excerpt.textContent=!q?'Unavailable':q.deleted?'Message deleted':q.body;
      quote.append(who,excerpt);
      quote.disabled=!q;
      quote.onclick=e=>{e.stopPropagation();jump(t,msg.replyTo)};
      bubble.append(quote);
    }
    const body=document.createElement('span');
    body.dir='auto';
    body.textContent=msg.deleted?'Message deleted':msg.body;
    time.dateTime=new Date(msg.created).toISOString();
    time.title=exact(msg.created);
    time.textContent=(msg.edited?'Edited · ':'')+clockTime(msg.created);
    if(msg.mine&&!msg.deleted) time.textContent+=msg.seen?'  ✓✓ Read':msg.delivered?'  ✓✓ Delivered':'  ✓ Sent';
    bubble.append(body,time);
    if(msg.reaction&&!msg.deleted){
      const reaction=document.createElement(msg.mine?'span':'button');
      reaction.className='dm-reaction';
      reaction.textContent=msg.reaction;
      if(!msg.mine){
        reaction.setAttribute('aria-label','Remove reaction '+msg.reaction);
        reaction.onclick=e=>{e.stopPropagation();change(t,msg,'react',{emoji:null})};
      }
      bubble.append(reaction);
    }
    context(bubble,()=>inspect(t,msg));
    more.className='dm-more';
    more.textContent='•••';
    more.setAttribute('aria-label','Message options · '+time.title);
    more.setAttribute('aria-haspopup','dialog');
    more.onclick=bubble.onclick=()=>inspect(t,msg);
    row.append(bubble,more);
    return row;
  }
  function render(t,pin,offset){
    const position=log.scrollTop;
    log.replaceChildren();
    if(t.more){
      const older=document.createElement('button');
      older.textContent='Earlier messages';
      older.onclick=()=>load(t,true);
      log.append(older);
    }
    if(!t.items.length) log.textContent='Say hello to '+name(find(t.id))+'.';
    let day;
    for(const msg of t.items){
      const date=new Date(msg.created);
      if(day!==date.toDateString()){
        day=date.toDateString();
        const divider=document.createElement('div');
        divider.className='dm-day';
        divider.textContent=day===new Date().toDateString()?'Today':date.toLocaleDateString();
        log.append(divider);
      }
      log.append(messageRow(t,msg));
    }
    if(t.edit && !t.items.some(m=>m.seq===t.edit.msg.seq&&!m.deleted)) finishEdit(t);
    if(!t.edit && (t.restore||t.reply)){
      const target=t.items.find(m=>m.seq===(t.restore||t.reply)&&!m.deleted);
      t.restore=null;
      setReply(t,target);
    }
    if(pin) log.scrollTop=log.scrollHeight;
    else log.scrollTop=offset?log.scrollHeight-offset:position;
    mark(t);
  }
  async function load(t,older=false){
    if(t.loading){t.again=true;return}
    t.loading=true;
    const before=older?t.items[0].seq:undefined;
    try{
      const page=await request(t,'thread',{before,since:t.revision,first:t.items.reduce((n,m)=>m.replyTo?Math.min(n,m.replyTo):n,t.items[0]?.seq)});
      if(t!==current) return;
      const pin=!older && (!t.last||bottom()||t.pin);
      const offset=older?log.scrollHeight-log.scrollTop:0;
      const first=page.messages[0]?.seq;
      if(!older){
        t.revision=page.revision;
        if(page.delta.length>100) t.items=[];
        else{
          const changes=new Map(page.delta.map(m=>[m.seq,m]));
          t.items=t.items.filter(m=>m.created>page.cutoff);
          for(const m of t.items){
            const change=changes.get(m.seq);
            if(change) Object.assign(m,change);
            if(m.deleted){m.body='';m.replyTo=null;m.quote=null}
            if(m.quote?.created<=page.cutoff) m.quote=null;
            if(m.quote && changes.has(m.replyTo)) Object.assign(m.quote,changes.get(m.replyTo));
          }
        }
      }
      // Keep earlier pages when the latest page overlaps them.
      if(older) t.items.unshift(...page.messages);
      else if(t.items.some(m=>m.seq===first) && page.more)
        t.items=[...t.items.filter(m=>m.seq<first),...page.messages];
      else {t.items=page.messages;t.more=page.more}
      if(older) t.more=page.more;
      t.pin=false;
      t.last=t.items.at(-1)?.seq||0;
      if(options.open && t.inspect && !t.items.some(m=>m.seq===t.inspect&&!m.deleted)) options.close();
      render(t,pin,offset);
    }catch{
      t.jump=null;
      if(t===current) error('Could not load messages. Reopen the inbox to retry.');
    }finally{
      t.loading=false;
      if(t===current && t.again){t.again=false;load(t)}
      else if(t===current && t.jump) jump(t,t.jump);
    }
  }
  $('dm-form').onsubmit=async e=>{
    e.preventDefault();
    const t=current,body=input.value.trim();
    if(!t||!body||send.disabled) return;
    if(t.edit){
      const {msg}=t.edit;
      send.disabled=true;
      error('');
      await change(t,msg,'edit',{body,edited:msg.edited});
      if(current===t) send.disabled=false;
      return;
    }
    if(t.retry?.body!==body || t.retry.replyTo!==t.reply)
      t.retry={body,replyTo:t.reply,token:crypto.randomUUID()};
    stopTyping(t);
    send.disabled=true;
    error('');
    try{
      await request(t,'post',t.retry);
      if(current!==t) return;
      if(input.value.trim()===body) input.value='';
      if(t.reply===t.retry.replyTo) setReply(t);
      t.retry=null;
      t.pin=true;
      load(t);
      sync();
    }catch{
      if(current===t) error('Could not confirm delivery. Wait a moment and try again.');
    }finally{if(current===t) send.disabled=false}
  };
  let priorityAfter=0;
  let video,authorization,confirming=false,expires,clock,outcome;
  const pending=()=>video?.incoming && !video.accepted && video.id;
  const idle=()=>!$('setup').hidden && !$('stop').disabled;
  function renderVideo(){
    const here=current && video?.id===current.id;
    $('review-invite').hidden=!video || !!here || video.accepted;
    $('review-invite').textContent=pending()?'Review video invitation':'View sent invitation';
    $('video-invite').hidden=!current || !!video || confirming || !idle();
    let status=current && outcome?.id===current.id?outcome.text:'';
    if(current && outcome?.ended && outcome.id===current.id){
      const call=calls.find(c=>c.id===current.id && c.seconds!==null && c.seq>outcome.after);
      if(call) status='Video call ended · '+duration(call.seconds);
    }
    $('video-status').textContent=status;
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
  async function confirmVideo(){
    if(!idle() || !current || (!confirming && !video)) return;
    const change=confirming?{action:'video-send',id:current.id}:
      {action:'video-accept',invite:video?.invite};
    $('video-confirm').disabled=$('video-cancel').disabled=true;
    try{await sync({...change,key:crypto.randomUUID()})}
    finally{$('video-confirm').disabled=$('video-cancel').disabled=false}
  }
  $('video-confirm').onclick=confirmVideo;
  function updateVideo(next){
    const previous=video;
    // The active matching tab handles priority invitations in its video panel.
    if(next?.priority) priorityAfter=calls[0]?.seq||0;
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
      const session={...authorization,id:video.id,after:calls[0]?.seq||0};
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
    outcome={id:session.id,text,ended:true,after:session.after??priorityAfter};
    if(find(session.id) && !document.hidden) open(session.id);
  }
  function update(state){
    const next=(state?.items||[]).filter(r=>r.state==='friends').sort((a,b)=>(b.updated||0)-(a.updated||0));
    if(state) updateVideo(state.video);
    const total=next.reduce((sum,r)=>sum+(muted(r.id)?0:r.unread||0),0);
    if(state){
      const ids=new Set(next.map(row=>row.id));
      let dirty=false;
      for(const group of [prefs.pins,prefs.muted]){
        for(const id of Object.keys(group||{})) if(!ids.has(id)){delete group[id];dirty=true}
      }
      if(dirty) savePrefs();
      for(const id of drafts.keys()) if(!ids.has(id)) drafts.delete(id);
      if(manage.open && !ids.has(manage.dataset.id)) manage.close();
    }
    rows=next;
    for(const row of rows) acknowledge(row);
    calls=(state?.calls||[]).filter(c=>find(c.id));
    const unseen=missed();
    $('calls-tab').textContent='Calls'+(unseen?' · '+unseen:'');
    $('messages-tab').textContent='Messages'+(total?' · '+total:'');
    const count=total+unseen+(pending()?1:0);
    badge.hidden=!count;
    badge.textContent=count>99?'99+':String(count);
    $('inbox-open').textContent='Inbox'+(total+unseen?' · '+(total+unseen):'');
    if(unseen) $('open-book').setAttribute('aria-label',$('open-book').getAttribute('aria-label')+', '+unseen+' missed calls');
    if(total) $('open-book').setAttribute('aria-label',$('open-book').getAttribute('aria-label')+', '+total+' unread messages');
    if(pending()) $('open-book').setAttribute('aria-label',$('open-book').getAttribute('aria-label')+', video invitation');
    renderVideo();
    if(view.hidden) return;
    if(!current) return renderList();
    const row=find(current.id);
    if(!row){
      reset();
      panel.close();
    }else{
      showTyping(row);
      if((row.last||0)!==current.last || (row.revision||0)!==current.revision) load(current);
      else mark(current);
    }
  }
  $('inbox-open').onclick=()=>open(null,missed()>0);
  $('messages-tab').onclick=()=>open();
  $('thread-calls').onclick=$('calls-tab').onclick=()=>open(null,true);
  $('call-message').onclick=()=>{
    const call=calls.find(c=>c.seq===selected);
    if(call) open(call.id);
  };
  $('call-back').onclick=async()=>{
    const call=calls.find(c=>c.seq===selected);
    if(!call || video || !idle()) return;
    open(call.id);
    confirming=true;
    outcome=null;
    renderVideo();
    await confirmVideo();
  };
  $('clear-calls').onclick=()=>{
    const through=calls[0]?.seq;
    if(through && confirm('Clear call history for this browser? Your messages, friendships and your friends’ histories will stay.'))
      sync({action:'calls-clear',through});
  };
  $('dm-back').onclick=()=>selected?open(null,true):current?open():back();
  log.onscroll=()=>{if(current) mark(current)};
  function init(key){
    reset();
    drafts.clear();
    prefs={};
    try{prefs=JSON.parse(localStorage.getItem('hello.inbox.'+key))||{}}catch{}
    previews.checked=!!prefs.previews;
    search.value='';
    onlyUnread=false;
    acknowledging.clear();
    rows=[];
    calls=[];
  }
  return {update,open,reset,init,muted,pending,missed,videoEnded,authorize(v,key){authorization={invite:v.invite,key}}};
}
