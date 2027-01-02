import {connections} from './contacts.js';
import {startSplash} from './splash.js';
import emojiRegex from 'emoji-regex';
import {routeManager} from './routing.js';
import {recovery,publishCamera,cameraPolicy} from './quality.js';
import {sampleCall} from './sampling.js';
import {multiPicker} from './country-picker.js';
import {capture,deviceControls,deviceSetup} from './devices.js';
import {publicTopics,topicKey,defaultTopicLimit,countries,genders,languages} from './topics.js';
import {Device} from 'mediasoup-client';
const $=id=>document.getElementById(id);
// Ask Firefox to suppress its own hover button. The site's layout picker
// uses CSS, so it does not need the browser's floating video window.
if(CSS.supports('-moz-appearance','none')){
  for(const video of document.querySelectorAll('video')) video.setAttribute('disablepictureinpicture','');
}
$('stage').addEventListener('contextmenu',event=>{
  if(!event.target.closest('button')) event.preventDefault();
});
const contacts=connections(session=>begin(session));
fetch('/guest').then(r=>r.json()).then(profile=>contacts.init(profile)).catch(()=>{});
const next=$('next');
const layouts=[...$('layouts').querySelectorAll('button[data-layout]')];
function selectLayout(name){
  if(!layouts.some(button=>button.dataset.layout===name)) name='pip';
  $('stage').dataset.layout=name;
  for(const button of layouts) button.setAttribute('aria-pressed',String(button.dataset.layout===name));
}
// Storage may be unavailable in private browsing. The controls still work in memory.
try{selectLayout(localStorage.getItem('hello.videoLayout'));}catch{}
for(const button of layouts){
  button.onclick=()=>{
    selectLayout(button.dataset.layout);
    try{localStorage.setItem('hello.videoLayout',button.dataset.layout);}catch{}
  };
}

const desktop=matchMedia('(min-width:801px) and (min-height:521px)');
const controls=$('controls');
$('play-remote').onclick=()=>{
  $('remote').play().catch(()=>{ /* Keep the button available for another attempt. */ });
};
const mouseHover=matchMedia('(pointer:fine) and (hover:hover)');
let controlsTimer;
function hideControls(){
  clearTimeout(controlsTimer);
  controls.classList.remove('revealed');
}
function revealControls(){
  if(desktop.matches && mouseHover.matches && !controls.classList.contains('touch')) return;
  clearTimeout(controlsTimer);
  controls.classList.add('revealed');
  controlsTimer=setTimeout(hideControls,3000);
}
// A hybrid tablet can keep :hover active after a tap. Restore hover on real mouse input.
$('video-panel').addEventListener('pointerdown',event=>{
  controls.classList.toggle('touch',event.pointerType==='touch');
});
$('video-panel').addEventListener('pointermove',event=>{
  if(event.pointerType==='mouse' && controls.classList.contains('touch')){
    controls.classList.remove('touch');
    hideControls();
  }
});
$('stage').addEventListener('click',event=>{
  if(!event.target.closest('button')) revealControls();
});
controls.addEventListener('pointerdown',revealControls);
controls.addEventListener('click',revealControls);
const closeEmojis=setupEmojiPicker();
function setupEmojiPicker(){
  const toggle=$('emoji-toggle'),picker=$('emoji-picker'),message=$('message');
  const status=$('emoji-status'),mount=$('emoji-mount');
  let generation=0;
  function close(){
    generation++;
    picker.hidden=true;
    toggle.setAttribute('aria-expanded','false');
    mount.replaceChildren();
    status.textContent='';
  }
  toggle.onclick=async()=>{
    if(!picker.hidden) return close();
    if(!desktop.matches || !mouseHover.matches || message.disabled) return;
    const opened=++generation;
    picker.hidden=false;
    toggle.setAttribute('aria-expanded','true');
    status.textContent='Loading emojis…';
    try{
      const {Picker,nativeData}=await import('/emoji-mart.js');
      if(opened!==generation) return;
      const mart=new Picker({
        data:nativeData,set:'native',locale:'en',dynamicWidth:true,autoFocus:true,
        theme:document.documentElement.classList.contains('dark')?'dark':'light',
        previewPosition:'none',skinTonePosition:'search',emojiButtonSize:36,emojiSize:26,
        onEmojiSelect({native}){
          if(opened!==generation || !native || message.disabled) return;
          const start=message.selectionStart,end=message.selectionEnd;
          if(message.value.length-(end-start)+native.length>message.maxLength){
            status.textContent='Message too long. Remove some text to add this emoji.';
            return;
          }
          message.setRangeText(native,start,end,'end');
          status.textContent='';
          message.dispatchEvent(new Event('input',{bubbles:true}));
        }
      });
      status.textContent='';
      mount.replaceChildren(mart);
    }catch{
      if(opened===generation) status.textContent='Could not load emojis. Close and reopen to retry.';
    }
  };
  picker.addEventListener('keydown',event=>{
    if(event.key==='Escape'){
      event.preventDefault();
      event.stopPropagation();
      close();
      message.focus();
    }
  },{capture:true});
  function dismiss(event){
    if(!picker.hidden && !picker.contains(event.target) && !toggle.contains(event.target)) close();
  }
  document.addEventListener('pointerdown',dismiss,true);
  document.addEventListener('focusin',dismiss);
  desktop.addEventListener('change',close);
  mouseHover.addEventListener('change',close);
  return close;
}
const backdrop=$('backdrop');
let paintTimer;
function updateBackdrop(){
  clearInterval(paintTimer);
  const ctx=backdrop.getContext('2d');
  if(!ctx) return;
  ctx.clearRect(0,0,backdrop.width,backdrop.height);
  if(!desktop.matches || !$('stage').classList.contains('paired')) return;
  // A tiny, infrequently sampled canvas supplies color behind the uncropped feeds.
  function paint(){
    const mode=$('stage').dataset.layout;
    const w=backdrop.width/(mode==='split'?2:1);
    const h=backdrop.height/(mode==='stacked'?2:1);
    ctx.clearRect(0,0,backdrop.width,backdrop.height);
    if(!$('stage').classList.contains('shielded') && $('remote').readyState>=2) ctx.drawImage($('remote'),0,0,w,h);
    if(mode!=='pip' && $('local').readyState>=2){
      ctx.save();
      const mirror=!$('local').classList.contains('unmirrored');
      ctx.translate(mirror?backdrop.width:backdrop.width-w,backdrop.height-h);
      if(mirror) ctx.scale(-1,1);
      ctx.drawImage($('local'),0,0,w,h);
      ctx.restore();
    }
  }
  paint();
  paintTimer=setInterval(paint,200);
}
desktop.addEventListener('change',updateBackdrop);
updateBackdrop();
new MutationObserver(updateBackdrop).observe($('stage'),{attributes:true,attributeFilter:['class','data-layout']});

// Some mobile keyboards shrink only the visual viewport.
function fitChat(){
  if(!document.body.classList.contains('in-call')) return;
  const view=window.visualViewport;
  if(view && view.scale!==1) return;
  document.body.style.setProperty('--visible',(view?.height ?? innerHeight)+'px');
  document.body.style.setProperty('--view-top',(view?.offsetTop ?? 0)+'px');
}
window.visualViewport?.addEventListener('resize',fitChat);
window.visualViewport?.addEventListener('scroll',fitChat);
window.addEventListener('resize',fitChat);

function setupChatDivider(){
  const handle=$('chat-divider'),main=handle.parentElement,panel=$('panel');
  const key='hello.portraitChatHeight';
  let preferred,drag;
  try{
    const stored=Number(localStorage.getItem(key));
    if(Number.isFinite(stored) && stored>0) preferred=stored;
  }catch{}

  // Clamp for the keyboard and rotation without overwriting the saved size.
  function limits(){
    const style=getComputedStyle(main);
    const space=main.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom)-parseFloat(style.rowGap);
    return [Math.min(120,Math.round(space*.4)),Math.max(Math.round(space*.42),space-210)];
  }
  function render(height=preferred){
    if(!handle.offsetHeight) return;
    const [min,max]=limits();
    const size=Math.max(min,Math.min(max,Math.round(height)));
    main.classList.toggle('chat-sized',height!=null);
    if(height!=null) main.style.setProperty('--chat-height',size+'px');
    const current=height==null?panel.offsetHeight:size;
    handle.setAttribute('aria-valuemin',Math.min(min,current));
    handle.setAttribute('aria-valuemax',Math.max(max,current));
    handle.setAttribute('aria-valuenow',current);
    handle.setAttribute('aria-valuetext',current+' pixels of chat');
    return size;
  }
  function save(height){
    preferred=render(height);
    try{localStorage.setItem(key,String(preferred));}catch{}
  }
  const observer=new ResizeObserver(()=>{if(!drag) render()});
  for(const node of [main,panel,handle]) observer.observe(node);
  handle.onpointerdown=e=>{
    if(drag || !e.isPrimary || e.button!==0) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,y:e.clientY,height:panel.offsetHeight};
  };
  handle.onpointermove=e=>{
    if(drag?.id===e.pointerId) render(drag.height+drag.y-e.clientY);
  };
  handle.onpointerup=e=>{
    if(drag?.id!==e.pointerId) return;
    if(handle.offsetHeight && drag.y!==e.clientY) save(drag.height+drag.y-e.clientY);
    drag=null;
    render();
  };
  handle.onlostpointercapture=e=>{
    if(drag?.id===e.pointerId){drag=null;render()}
  };
  handle.onkeydown=e=>{
    const [min,max]=limits();
    const targets={ArrowUp:panel.offsetHeight+16,ArrowDown:panel.offsetHeight-16,Home:min,End:max};
    if(!Object.hasOwn(targets,e.key)) return;
    e.preventDefault();
    save(targets[e.key]);
  };
}
setupChatDivider();

// Keep the latest message visible when the keyboard or typing row takes space.
const historyBox=$('messages');
let followLatest=true;
historyBox.addEventListener('scroll',()=>{
  followLatest=historyBox.scrollHeight-historyBox.scrollTop-historyBox.clientHeight<8;
});
new ResizeObserver(()=>{
  if(followLatest) historyBox.scrollTop=historyBox.scrollHeight;
}).observe(historyBox);

function appendChatText(container,text){
  let cursor=0;
  for(const {0:emoji,index} of text.matchAll(emojiRegex())){
    // Leave text-style symbols such as © alone unless presented as emoji.
    if(!/[\p{Emoji_Presentation}\uFE0F\u20E3]/u.test(emoji)) continue;
    if(index>cursor) container.append(text.slice(cursor,index));
    const span=document.createElement('span');
    span.className='message-emoji';
    span.textContent=emoji;
    container.append(span);
    cursor=index+emoji.length;
  }
  if(cursor<text.length) container.append(text.slice(cursor));
}

const live=setupLiveReactions();
function setupLiveReactions(){
  const toggle=$('live-toggle'),menu=$('live-menu'),effects=$('live-effects');
  const styles={
    '👍':['Thumbs up','rise'], '👏':['Applause','burst'], '❤️':['Love','heartbeat'],
    '😂':['Laugh','bounce'], '🎉':['Celebrate','party','confetti'],
    '🔥':['Fire','flame','ember'], '😍':['Adore','fountain','heart'],
    '😮':['Wow','expand','ray'], '😢':['Sad','rain','drop'], '😘':['Kiss','kiss','heart'],
    '🤣':['Hilarious','roll'], '👋':['Hello','wave'], '💯':['Perfect','zoom'],
    '🌹':['Rose','drift','petal'], '⭐':['Star','spiral','spark']
  };
  // The full picker can be taller than the chat when the phone keyboard opens.
  function positionMenu(){
    if(menu.hidden) return;
    const form=$('compose').getBoundingClientRect();
    const top=window.visualViewport?.offsetTop || 0;
    menu.style.left=Math.max(4,form.right-menu.offsetWidth-5)+'px';
    menu.style.top=Math.max(top+4,form.top-menu.offsetHeight-5)+'px';
  }
  new ResizeObserver(positionMenu).observe($('chat'));
  window.visualViewport?.addEventListener('resize',positionMenu);
  window.addEventListener('resize',positionMenu);
  function close(){
    menu.hidden=true;
    toggle.setAttribute('aria-expanded','false');
  }
  function dismiss(e){
    if(!menu.hidden && !toggle.contains(e.target) && !menu.contains(e.target)) close();
  }
  document.addEventListener('pointerdown',dismiss,true);
  document.addEventListener('focusin',dismiss);
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && !menu.hidden){
      e.preventDefault();
      close();
      toggle.focus({preventScroll:true});
    }
  });
  toggle.onclick=()=>{
    if(!menu.hidden) return close();
    closeEmojis();
    menu.hidden=false;
    positionMenu();
    toggle.setAttribute('aria-expanded','true');
    menu.firstElementChild?.focus({preventScroll:true});
  };
  function available(on){
    toggle.disabled=toggle.hidden=!on || !menu.childElementCount;
    if(toggle.hidden){
      close();
      effects.replaceChildren();
    }
  }
  function configure(choices=[],send){
    available(false);
    menu.replaceChildren();
    for(const emoji of choices){
      const button=document.createElement('button');
      button.type='button';
      button.textContent=emoji;
      button.title=styles[emoji]?.[0] || emoji;
      button.setAttribute('aria-label',button.title);
      button.onclick=()=>{
        close();
        toggle.focus({preventScroll:true});
        send(emoji);
      };
      menu.append(button);
    }
  }
  function show(emoji){
    if(toggle.hidden || !Object.hasOwn(styles,emoji)) return;
    const [,motion,accent]=styles[emoji];
    // Separate starting zones keep the three paths readable on narrow screens.
    const direction=Math.random()<0.5?-1:1;
    for(let i=0;i<3;i++){
      const item=document.createElement('span');
      item.textContent=emoji;
      item.style.left=(16+i*29+Math.random()*10)+'%';
      item.style.setProperty('--start',(13+Math.random()*10)+'%');
      item.style.setProperty('--sway',direction*(i===1?-1:1)*(25+Math.random()*24)+'%');
      item.style.setProperty('--period',(650+i*220+Math.random()*160)+'ms');
      item.style.setProperty('--lane',i-1);
      item.style.setProperty('--motion','reaction-'+motion);
      if(accent){
        for(let j=0;j<6;j++){
          const bit=document.createElement('i');
          bit.className=accent;
          bit.style.setProperty('--angle',(j*60+Math.random()*24)+'deg');
          bit.style.setProperty('--delay',(j*80)+'ms');
          item.append(bit);
        }
      }
      item.onanimationend=e=>{if(e.target===item) item.remove();};
      if(effects.childElementCount>=15) effects.firstElementChild.remove();
      effects.append(item);
      setTimeout(()=>item.remove(),3000);
    }
  }
  return {available,configure,show};
}

function messageReactions(log,send){
  const menu=$('reactions'),chat=$('chat');
  const lifecycle=new AbortController();
  const listen=(el,type,fn)=>el.addEventListener(type,fn,{signal:lifecycle.signal});
  let active,hold,origin,leave;
  function cancelHold(){
    clearTimeout(hold);
    origin=null;
  }
  function close(){
    cancelHold();
    clearTimeout(leave);
    menu.hidden=true;
    active=null;
  }
  function configure(emojis=[]){
    menu.replaceChildren();
    for(const emoji of emojis){
      const button=document.createElement('button');
      button.type='button';
      button.textContent=emoji;
      button.onclick=()=>{
        if(!active) return;
        const bubble=active;
        send(Number(bubble.dataset.sequence),bubble.dataset.own===emoji?'':emoji);
        const keyboard=menu.contains(document.activeElement) && button.matches(':focus-visible');
        close();
        if(keyboard) bubble.focus({preventScroll:true});
      };
      menu.append(button);
    }
  }
  function open(bubble,keyboard=false){
    if(!bubble.isConnected || !menu.childElementCount) return;
    close();
    closeEmojis();
    active=bubble;
    for(const button of menu.children)
      button.setAttribute('aria-pressed',String(button.textContent===bubble.dataset.own));
    menu.hidden=false;
    const frame=chat.getBoundingClientRect(),rect=bubble.getBoundingClientRect();
    const x=rect.left-frame.left+rect.width/2-menu.offsetWidth/2;
    const above=rect.top-frame.top-menu.offsetHeight-4;
    const y=above>=4?above:rect.bottom-frame.top+4;
    menu.style.left=Math.max(4,Math.min(x,chat.clientWidth-menu.offsetWidth-4))+'px';
    menu.style.top=Math.max(4,Math.min(y,chat.clientHeight-menu.offsetHeight-4))+'px';
    if(keyboard) menu.firstElementChild.focus({preventScroll:true});
  }
  function update({sequence,mine,emoji}){
    const bubble=log.querySelector('[data-sequence="'+sequence+'"]');
    if(!bubble) return;
    bubble.dataset[mine?'own':'partner']=emoji;
    bubble.querySelector('.reaction-strip')?.remove();
    const strip=document.createElement('div');
    strip.className='reaction-strip';
    for(const key of ['own','partner']){
      const value=bubble.dataset[key];
      if(!value) continue;
      const mark=document.createElement('span');
      mark.textContent=value;
      mark.className=key;
      mark.title=(key==='own'?'You':'Partner')+' reacted with '+value;
      mark.setAttribute('aria-label',mark.title);
      strip.append(mark);
    }
    if(strip.childElementCount) bubble.append(strip);
    if(followLatest) log.scrollTop=log.scrollHeight;
  }
  function later(){clearTimeout(leave);leave=setTimeout(close,280);}
  listen(log,'pointerover',e=>{
    const bubble=e.target.closest('.bubble:not(.mine)');
    if(menu.contains(document.activeElement) || !$('emoji-picker').hidden || !$('live-menu').hidden) return;
    if(e.pointerType==='mouse' && bubble && !bubble.contains(e.relatedTarget)) open(bubble);
  });
  listen(log,'pointerout',e=>{
    if(e.pointerType==='mouse' && active?.contains(e.target) && !active.contains(e.relatedTarget)) later();
  });
  listen(menu,'pointerenter',()=>clearTimeout(leave));
  listen(menu,'pointerleave',e=>{if(e.pointerType==='mouse') later();});
  listen(document,'pointerdown',e=>{if(!menu.contains(e.target) && !log.contains(e.target)) close();});
  listen(log,'pointerdown',e=>{
    close();
    const bubble=e.target.closest('.bubble:not(.mine)');
    if(!bubble || e.pointerType==='mouse' || !e.isPrimary) return;
    origin=e;
    hold=setTimeout(()=>open(bubble),450);
  });
  listen(log,'pointermove',e=>{
    if(origin && Math.hypot(e.clientX-origin.clientX,e.clientY-origin.clientY)>10) cancelHold();
  });
  for(const type of ['pointercancel','pointerup']) listen(document,type,cancelHold);
  listen(log,'contextmenu',e=>{if((origin || active) && e.target.closest('.bubble:not(.mine)')) e.preventDefault();});
  listen(log,'keydown',e=>{
    if(e.target.matches('.bubble:not(.mine)') && ['Enter',' '].includes(e.key)){
      e.preventDefault();
      open(e.target,true);
    }
  });
  listen(document,'keydown',e=>{
    if(active && e.key==='Escape'){
      e.preventDefault();
      const bubble=active;
      if(menu.contains(document.activeElement)) bubble.focus({preventScroll:true});
      close();
    }
  });
  listen(document,'focusin',e=>{if(!menu.contains(e.target) && e.target!==active) close();});
  listen(log,'scroll',close);
  listen(window,'resize',close);
  return {configure,close,update,destroy(){close();menu.replaceChildren();lifecycle.abort();}};
}

if(location.hash) history.replaceState(null,'','/');

const fields=['gender','seeking'];
const names=new Intl.DisplayNames(['en'],{type:'region'});
const regions=countries.map(code=>[code,names.of(code)]).sort((a,b)=>a[1].localeCompare(b[1]));
for(const [code,name] of regions) $('destination').add(new Option(name,code));
for(const id of ['gender','seeking']){
  for(const gender of genders) $(id).add(new Option(gender,gender));
}
const languageNames=new Intl.DisplayNames(['en'],{type:'language'});
const languageName=code=>code==='bn'?'Bangla':languageNames.of(code);
const picked=new Set();
const picker=$('language');
const languageOptions=[...languages].map(code=>[code,languageName(code)]).sort((a,b)=>a[1].localeCompare(b[1],'en'));
for(const [code,name] of languageOptions){
  picker.add(new Option(name,code));
}
picker.add(new Option('Any language','',true,true),0);
const destinations=new Set();
multiPicker('country',regions,destinations,()=>{countriesChanged();preferencesChanged()});
multiPicker('language',languageOptions,picked,()=>{showLanguages();preferencesChanged()});
function drawPicker(select,container,values,limit,name,labels,update){
  const full=values.size>=limit;
  select.options[0].text=labels[full?2:values.size?1:0];
  select.value='';
  select.disabled=full;
  for(const option of select.options) option.disabled=values.has(option.value);
  container.replaceChildren();
  for(const code of values){
    const chip=document.createElement('button');
    chip.type='button';
    chip.textContent=name(code)+' ×';
    chip.setAttribute('aria-label','Remove '+name(code));
    chip.onclick=()=>{
      values.delete(code);
      update();
      preferencesChanged();
      select.focus();
    };
    container.append(chip);
  }
}
function showLanguages(){
  drawPicker(picker,$('language-chips'),picked,languages.length,languageName,
    ['Any language','Add another language','All languages selected'],showLanguages);
  $('language-fallback').hidden=!picked.size;
}
picker.onchange=()=>{
  if(languages.includes(picker.value)) picked.add(picker.value);
  showLanguages();
};
function showCountries(){
  drawPicker($('destination'),$('country-chips'),destinations,countries.length,code=>names.of(code),
    ['Worldwide','Add another country','All countries selected'],countriesChanged);
  $('fallback').hidden=!destinations.size;
}
function countriesChanged(){
  showCountries();
  if(!enabled.language) return;
  picked.clear();
  for(const region of destinations){
    // Regional defaults are editable suggestions, not claims about callers.
    const likely=new Intl.Locale('und-'+region).maximize().language;
    const code=likely==='nb'?'no':likely;
    if(languages.includes(code)) picked.add(code);
  }
  showLanguages();
}
$('destination').onchange=()=>{
  const region=$('destination').value;
  if(countries.includes(region)) destinations.add(region);
  countriesChanged();
};
function choices(){
  return {...Object.fromEntries(fields.map(id=>[id,$(id).value])),worldwide:$('worldwide').checked,
    destinations:[...destinations],country:'auto',languages:[...picked],anyLanguage:$('any-language').checked};
}
function summarize(){
  const {worldwide,seeking} = choices();
  $('country-help').textContent=enabled.language
    ? 'Choose one or more countries, then edit the suggested languages below. Changing countries resets the suggestions.'
    : 'Choose one or more countries.';
  const selected=[];
  if(picked.size) selected.push((picked.size>5?picked.size+' languages':[...picked].map(languageName).join(', '))+($('any-language').checked?' → Any language':' only'));
  if(destinations.size) selected.push((destinations.size>5?destinations.size+' countries':[...destinations].map(code=>names.of(code)).join(', '))+(worldwide?' → Worldwide':' only'));
  if(seeking) selected.push(seeking);
  if(!selected.length && $('gender').value) selected.push('Preferences set');
  $('selected').textContent=selected.join(' · ');
}
let lookupNumber=0;
async function refreshCountry(){
  const number=++lookupNumber;
  if(!enabled.country) return;
  let label='Automatic · Unknown';
  try{
    const response=await fetch('/country',{cache:'no-store'});
    if(response.ok){
      const {country}=await response.json();
      if(countries.includes(country)) label='Automatic · '+names.of(country);
    }
  }catch{}
  if(number===lookupNumber && enabled.country) $('country').textContent=label;
}
$('open-filters').onclick=()=>{
  refreshCountry();
  $('preferences').showModal();
};
let topicLimit=defaultTopicLimit;
const activeTopics=()=>[...topics].slice(0,topicLimit || Infinity);
const full=()=>topicLimit>0 && topics.size>=topicLimit;
const preferenceKey='hello.matchPreferences.v1';
// Keep pre-existing private custom preferences out of public trends.
const legacyPrivate=new Set();
function readTopicPrivacy(saved){
  legacyPrivate.clear();
  const values=saved?.privateTopics ?? saved?.topics;
  if(Array.isArray(values)) for(const key of values.map(topicKey))
    if(key && !publicTopics.has(key)) legacyPrivate.add(key);
}
function restorePreferences(){
  try{
    const saved=JSON.parse(localStorage.getItem(preferenceKey));
    if(!saved || typeof saved!=='object') return;
    for(const [values,allowed,target] of [[saved.destinations,countries,destinations],[saved.languages,languages,picked]]){
      if(Array.isArray(values)) for(const code of values) if(allowed.includes(code)) target.add(code);
    }
    for(const field of fields) $(field).value=genders.includes(saved[field])?saved[field]:'';
    readTopicPrivacy(saved);
    if(Array.isArray(saved.topics)){
      for(const value of saved.topics){
        const key=topicKey(value);
        if(key) topics.add(key);
      }
    }
    $('worldwide').checked=saved.worldwide!==false;
    $('any-language').checked=saved.anyLanguage!==false;
    showCountries();
    showLanguages();
  }catch{} // Storage may be unavailable in private browsing.
}
function preferencesChanged(){
  summarize();
  savePreferences();
}
function savePreferences(){
  const {destinations,languages,worldwide,anyLanguage,gender,seeking}=choices();
  try{
    localStorage.setItem(preferenceKey,JSON.stringify({
      gender,seeking,topics:[...topics],privateTopics:[...topics].filter(key=>legacyPrivate.has(key)),
      destinations,languages,worldwide,anyLanguage
    }));
  }catch{}
}
$('preferences').onchange=preferencesChanged;
$('reset-filters').onclick=()=>{
  try{localStorage.removeItem(preferenceKey)}catch{}
  $('preferences').querySelector('form').reset();
  topics.clear();
  topicInput.value=$('topic-error').textContent='';
  drawTopics();
  destinations.clear();
  showCountries();
  picked.clear();
  showLanguages();
  summarize();
};
let enabled={};
function applyFilters(filters){
  if(!filters || Object.keys(filters).every(k=>filters[k]===enabled[k])) return;
  enabled=filters;
  $('open-filters').hidden=!filters.country && !filters.gender && !filters.language;
  if($('open-filters').hidden) $('preferences').close();
  for(const key of ['country','gender']){
    const group=$(key+'-fields');
    group.hidden=!filters[key];
    if(group.hidden) for(const select of group.querySelectorAll('select')){
      select.value='';
    }
  }
  $('language-fields').hidden=!filters.language;
  if(!filters.language){
    $('language-picker').close();
    picked.clear();
    $('any-language').checked=true;
    showLanguages();
  }
  if(!filters.country){
    $('country-picker').close();
    destinations.clear();
    showCountries();
    $('worldwide').checked=true;
    $('country').textContent='Automatic (IP)';
  }else{
    refreshCountry();
  }
  summarize();
  for(const el of document.querySelectorAll('#topics label,#topic-count,#topic-box,#topic-error,#topic-help')) el.hidden=!filters.topics;
  $('live-topics-tab').hidden=!filters.topics;
  $('setup-topics-tab').hidden=!filters.topics && $('open-filters').hidden;
  for(const prefix of ['setup','live']){
    if($(prefix+'-topics-tab').hidden && !$(prefix+'-topics').hidden) $(prefix+'-devices-tab').click();
  }
  if(!filters.topics){
    topics.clear();
    topicInput.value=$('topic-error').textContent='';
    drawTopics();
  }
}
const reading=$('reading'),translateButton=$('auto-translate');
let readingOptions='',preferred='',autoTranslate=false,sameCountry=false;
try{
  const saved=localStorage.getItem('hello.reading');
  preferred=localStorage.getItem('hello.translationLanguage') || saved || '';
  autoTranslate=Boolean(saved);
}catch{}
function translationTarget(){
  return autoTranslate && !sameCountry ? reading.value : '';
}
function renderTranslation(){
  $('translation-settings').hidden=!reading.value;
  $('translation-bar').hidden=!reading.value || sameCountry;
  translateButton.setAttribute('aria-pressed',String(Boolean(translationTarget())));
  translateButton.title=reading.value?'Translate incoming messages to '+languageName(reading.value):'';
}
function saveTranslationChoice(){
  preferred=reading.value;
  try{
    localStorage.setItem('hello.translationLanguage',preferred);
    localStorage.setItem('hello.reading',autoTranslate?preferred:'');
  }catch{}
  renderTranslation();
  syncTranslation?.();
}
let syncTranslation;
reading.onchange=saveTranslationChoice;
translateButton.onclick=()=>{
  autoTranslate=!autoTranslate;
  saveTranslationChoice();
};
function updateLanguages(codes=[]){
  const key=codes.join(',');
  if(key===readingOptions) return;
  readingOptions=key;
  const previous=translationTarget();
  reading.replaceChildren(...codes.map(c=>new Option(languageName(c),c)));
  const candidates=[preferred,...navigator.languages.map(tag=>tag.split('-')[0]),'en'];
  reading.value=candidates.find(c=>codes.includes(c)) || codes[0] || '';
  renderTranslation();
  if(previous!==translationTarget()) syncTranslation?.();
}
function animateGreeting(){
  const words=[
    ['en','Hello'],['es','Hola'],['fr','Bonjour'],['hi','नमस्ते'],['zh','你好'],['pt','Olá'],
    ['ar','مرحبًا'],['it','Ciao'],['ja','こんにちは'],['de','Hallo'],['bn','হ্যালো'],
    ['ko','안녕하세요'],['tr','Merhaba'],['he','שלום'],['ru','Привет'],['sw','Jambo'],
    ['el','Γεια σου'],['id','Halo'],['vi','Xin chào'],['th','สวัสดี'],['pl','Cześć'],['uk','Привіт']
  ];
  const button=$('greeting'), reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let index=0,paused=reduced.matches,timer;
  function fit(){
    for(const span of button.children){
      span.style.fontSize='';
      if(button.clientWidth && span.offsetWidth>button.clientWidth)
        span.style.fontSize=(button.clientWidth-1)/span.offsetWidth+'em';
    }
  }
  function change(){
    index=(index+1)%words.length;
    const old=button.firstElementChild,word=document.createElement('span');
    word.lang=words[index][0];
    word.dir='auto';
    word.textContent=words[index][1];
    button.append(word);
    fit();
    const frames=[{opacity:1,filter:'blur(0)',transform:'translateY(-50%) scale(1)'},
      {opacity:0,filter:'blur(7px)',transform:'translateY(-50%) scale(.85,1.18)'}];
    const timing={duration:650,easing:'ease-in-out',fill:'forwards'};
    old.animate(frames,timing).onfinish=()=>old.remove();
    word.animate(frames,{...timing,direction:'reverse',fill:'none'});
  }
  function schedule(){
    clearInterval(timer);
    button.title=paused?'Play greetings':'Pause greetings';
    button.setAttribute('aria-label','Hello · '+button.title);
    if(!paused && !document.hidden) timer=setInterval(change,3400);
  }
  button.onclick=()=>{paused=!paused;schedule()};
  reduced.onchange=()=>{paused=reduced.matches;schedule()};
  document.addEventListener('visibilitychange',schedule);
  new ResizeObserver(fit).observe(button);
  schedule();
}
animateGreeting();

let showOffers=false,offerVersion,loadedVersion,loadingVersion;
// Keep visibility accounting independent of presence updates and re-renders.
// Keep Stop and impression deduplication scoped to this history entry.
const restoredOffers=history.state?.stoppedOffers;
const restoreOffers=Array.isArray(restoredOffers);
const seenOffers=new Map(restoreOffers?restoredOffers:[]);
function rememberStop(){
  try{history.replaceState({...history.state,stoppedOffers:showOffers?[...seenOffers]:null},'')}catch{}
}
function trackButton(link,clicked=false){
  if(!showOffers || $('offers').hidden || !link.isConnected || (!clicked && document.hidden)) return;
  const {id,revision}=link.dataset;
  const previous=seenOffers.get(revision);
  if(previous && !clicked) return;
  const display=previous || crypto.randomUUID();
  if(!previous){
    seenOffers.set(revision,display);
    rememberStop();
  }
  const action=clicked?(previous?'click':'first-click'):'view';
  fetch('/affiliate-event',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:Number(id),revision,display,action,showCountry:true}),keepalive:true}).catch(()=>{});
}
const offerObserver=new IntersectionObserver(entries=>{
  for(const entry of entries) if(entry.intersectionRatio>=.5) trackButton(entry.target);
},{threshold:.5});
function observeOffers(){
  offerObserver.disconnect();
  if(showOffers && !document.hidden && !$('offers').hidden){
    for(const link of $('offer-list').children) offerObserver.observe(link);
  }
}
document.addEventListener('visibilitychange',observeOffers);
async function renderOffers(){
  const section=$('offers'),list=$('offer-list');
  section.hidden=!showOffers || loadedVersion!==offerVersion || !list.childElementCount;
  if(!showOffers || !offerVersion || loadedVersion===offerVersion || loadingVersion===offerVersion) return;
  const version=loadingVersion=offerVersion;
  try{
    const res=await fetch('/affiliates');
    if(!res.ok) throw Error();
    const offers=await res.json();
    if(version!==offerVersion) return;
    list.replaceChildren(...offers.map(({id,revision,label,url,image})=>{
      const a=document.createElement('a');
      a.dataset.id=id;
      a.dataset.revision=revision;
      a.onclick=()=>trackButton(a,true);
      a.onauxclick=e=>{if(e.button===1) trackButton(a,true)};
      a.href=url;
      a.target='_blank';
      a.rel='sponsored noopener noreferrer';
      if(image){
        const img=new Image();
        img.alt='';
        img.src=image;
        img.onerror=()=>img.remove();
        a.append(img);
      }
      const name=document.createElement('span');
      name.textContent=label;
      a.append(name);
      return a;
    }));
    loadedVersion=version;
    section.hidden=!showOffers || !offers.length;
    observeOffers();
  }catch{if(version===offerVersion) section.hidden=true}
  finally{if(loadingVersion===version) loadingVersion=null}
}
function offersVisible(visible){
  if(showOffers!==visible){
    seenOffers.clear();
    showOffers=visible;
    rememberStop();
  }
  renderOffers();
  observeOffers();
}

let updateSearchTopics;
function syncTrends(){
  const searching=!$('search-label').hidden;
  const buttons=$('trend-list').querySelectorAll('button');
  $('trending').hidden=!enabled.topics || searching || $('setup').hidden || !buttons.length;
  for(const button of buttons){
    const selected=topics.has(button.dataset.key);
    button.title=selected?'Already in your topics':'Add to your topics';
    button.disabled=!selected && full();
  }
  if(searching && $('priority-invite').hidden) $('intro').textContent=[$('selected').textContent,topics.size?'Shared topics first.':''].filter(Boolean).join(' ');
}
function showTrends(items){
  const list=$('trend-list');
  const focused=list.contains(document.activeElement) && document.activeElement.dataset.key;
  const existing=new Map([...list.children].map(el=>[el.dataset.key,el]));
  list.replaceChildren(...items.map(([label,count])=>{
    const prior=existing.get(topicKey(label));
    if(prior){
      prior.lastElementChild.textContent='('+count+')';
      return prior;
    }
    const chip=document.createElement('button'),total=document.createElement('small');
    const key=topicKey(label);
    chip.type='button';
    chip.dataset.key=key;
    chip.onclick=()=>{
      if(topics.has(key) || full()) return;
      legacyPrivate.delete(key);
      topics.add(key);
      $('topic-error').textContent='';
      savePreferences();
      drawTopics();
    };
    total.textContent='('+count+')';
    chip.append(label,total);
    return chip;
  }));
  if(!items.length){
    const empty=document.createElement('small');
    empty.textContent='No trending topics yet.';
    list.append(empty);
  }
  syncTrends();
  if(focused) [...list.children].find(el=>el.dataset.key===focused)?.focus({preventScroll:true});
}
// A presence reconnect must not count as user activity. Coalesce input events
// and send the age of the last interaction, never the input itself.
let lastInput=Date.now(), activityTimer, lastSent=0, sending=false, dirty=false;
async function sendActivity(){
  clearTimeout(activityTimer);
  activityTimer=null;
  if(!enabled.topics || presence.readyState!==EventSource.OPEN) return;
  if(sending){dirty=true;return}
  const age=Math.max(0,Date.now()-lastInput);
  if(age>=300000) return;
  sending=true;
  lastSent=Date.now();
  try{
    const keys=activeTopics().filter(key=>!legacyPrivate.has(key));
    const response=await fetch('/topic-activity',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({keys,age}),signal:AbortSignal.timeout(10000)
    });
    if(response.status>=500) throw Error();
  }catch{
    activityTimer=setTimeout(sendActivity,15000);
  }finally{
    sending=false;
    if(dirty){dirty=false;sendActivity()}
  }
}
function active(){
  lastInput=Date.now();
  if(!activityTimer) activityTimer=setTimeout(sendActivity,Math.max(0,15000-(lastInput-lastSent)));
}
for(const type of ['pointerdown','pointermove','keydown','wheel','touchstart','focus'])
  window.addEventListener(type,active,{passive:true});
document.addEventListener('visibilitychange',()=>{if(!document.hidden) active()});
let splashStarted=false;
const presence=new EventSource('/presence');
presence.addEventListener('friends',()=>contacts.sync());
presence.addEventListener('open',()=>contacts.sync());
let initialSnapshot=true;
presence.onopen=()=>{initialSnapshot=true};
presence.onmessage=({data})=>{
  const snapshot=JSON.parse(data);
  const {online,waiting,filters,translation}=snapshot;
  if(!splashStarted){
    splashStarted=true;
    startSplash($('art'),snapshot.splash);
  }
  offerVersion=snapshot.offerVersion;
  renderOffers();
  updateLanguages(translation);
  const limitChanged=topicLimit!==snapshot.personalCap;
  topicLimit=snapshot.personalCap ?? defaultTopicLimit;
  const resumed=initialSnapshot || !enabled.topics || limitChanged;
  initialSnapshot=false;
  applyFilters(filters);
  if(limitChanged){
    drawTopics(false);
    updateSearchTopics?.();
  }
  if(resumed && filters.topics) sendActivity();
  showTrends(snapshot.trending||[]);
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
const topics=new Set(), topicInput=$('topic');
let drawnTopics='';
function drawTopics(notify=true){
  const signature=JSON.stringify([...topics]);
  if(signature!==drawnTopics){
    drawnTopics=signature;
    if(notify){
      sendActivity();
      updateSearchTopics?.();
    }
  }
  $('chips').replaceChildren();
  for(const key of topics){
    const chip=document.createElement('button');
    chip.type='button';
    chip.textContent=key+' ×';
    chip.setAttribute('aria-label','Remove '+key);
    chip.onclick=()=>{
      topics.delete(key);
      savePreferences();
      $('topic-error').textContent='';
      drawTopics();
      topicInput.focus();
    };
    $('chips').append(chip);
  }
  syncTrends();
  $('topic-count').textContent=topics.size+' / '+(topicLimit || '∞');
  $('topic-overflow').hidden=!topicLimit || topics.size<=topicLimit;
  $('topic-overflow').textContent='Only the first '+topicLimit+' selected topics are active. The rest are saved.';
  topicInput.placeholder=topics.size?'Add another topic':'Try music, food or travel';
}
function addTopic(){
  const key=topicKey(topicInput.value);
  const error=$('topic-error');
  error.textContent='';
  if(!topicInput.value.trim()) return true;
  if(!key || (!topics.has(key) && full())){
    error.textContent=!key?'Use letters or numbers and up to 32 characters.':'Remove a topic before adding another.';
    topicInput.focus();
    return false;
  }
  if(!topics.has(key)) legacyPrivate.delete(key);
  topics.add(key);
  savePreferences();
  topicInput.value='';
  drawTopics();
  return true;
}
$('topics').onsubmit=e=>{
  e.preventDefault();
  addTopic();
  topicInput.focus();
};
topicInput.oninput=()=>$('topic-error').textContent='';
for(const id of ['setup-done','devices-done']){
  $(id).addEventListener('click',e=>{
    if(topicInput.getClientRects().length && !addTopic()) e.stopImmediatePropagation();
  },true);
}
restorePreferences();
drawTopics(false);
window.addEventListener('storage',e=>{
  if(e.key!==preferenceKey || !enabled.topics) return;
  try{
    const saved=JSON.parse(e.newValue);
    readTopicPrivacy(saved);
    const values=saved?.topics || [];
    if(!Array.isArray(values)) return;
    topics.clear();
    for(const key of values.map(topicKey)) if(key) topics.add(key);
    drawTopics(false);
    updateSearchTopics?.();
  }catch{}
});
function chatSwitch(id,initial,changed){
  const button=$(id),key='hello.'+id;
  let enabled=initial;
  try{
    const stored=localStorage.getItem(key);
    if(stored!==null) enabled=stored==='true';
  }catch{}
  button.setAttribute('aria-checked',String(enabled));
  button.onclick=()=>{
    enabled=!enabled;
    button.setAttribute('aria-checked',String(enabled));
    try{localStorage.setItem(key,String(enabled));}catch{}
    changed?.(enabled);
  };
  return ()=>enabled;
}

const elapsed=document.createElement('span');
elapsed.id='chat-elapsed';
elapsed.setAttribute('role','timer');
elapsed.setAttribute('aria-label','Chat duration');
let timerInterval,startedAt;
const timerEnabled=chatSwitch('chat-timer',false,refreshTimer);
function refreshTimer(){
  clearInterval(timerInterval);
  elapsed.remove();
  if(!timerEnabled() || startedAt===undefined || !$('badge').querySelector('.connected')) return;
  function tick(){
    const seconds=Math.floor((performance.now()-startedAt)/1000);
    const parts=[Math.floor(seconds/60)%60,seconds%60];
    if(seconds>=3600) parts.unshift(Math.floor(seconds/3600));
    elapsed.textContent=parts.map(n=>String(n).padStart(2,'0')).join(':');
  }
  tick();
  $('badge').append(elapsed);
  timerInterval=setInterval(tick,1000);
}

let syncAutoNext;
const autoNext=chatSwitch('auto-next',true,enabled=>syncAutoNext?.(enabled));
let soundContext;
const soundVolume=$('sound-volume');
try{
  const stored=localStorage.getItem('hello.sound-volume');
  if(stored!==null && /^([0-9]{1,2}|100)$/.test(stored)) soundVolume.value=stored;
}catch{}
function showVolume(){
  const percent=soundVolume.value+'%';
  $('sound-level').textContent=percent;
  soundVolume.setAttribute('aria-valuetext',percent);
}
showVolume();
soundVolume.oninput=()=>{
  showVolume();
  try{localStorage.setItem('hello.sound-volume',soundVolume.value);}catch{}
};
const sounds={
  connect:{from:540,to:810,duration:0.42,hold:0.16},
  disconnect:{from:660,to:330,duration:0.42,hold:0.16},
  message:{from:880,to:740,duration:0.30,hold:0.10}
};
for(const [name,sound] of Object.entries(sounds)){
  sound.enabled=chatSwitch(name+'-sound',false,on=>{if(on) notifySound(name);});
}
// The range commits on release, while input keeps the percentage live.
soundVolume.onchange=()=>notifySound('message',{preview:true});
async function enableAudio(preview=false){
  if(!soundVolume.valueAsNumber || (!preview && !Object.values(sounds).some(sound=>sound.enabled()))) return;
  try{
    if(!soundContext || soundContext.state==='closed'){
      soundContext=new (window.AudioContext || window.webkitAudioContext)();
    }
    const ctx=soundContext;
    if(ctx.state!=='running'){
      // A browser may defer resume until another gesture. Don't replay stale alerts.
      await Promise.race([ctx.resume(),new Promise(resolve=>setTimeout(resolve,750))]);
    }
    if(ctx.state==='running') return ctx;
  }catch{} // Playback restrictions should never interrupt a call.
}
function unlockSound(){
  if(soundContext?.state!=='running') enableAudio();
}
document.addEventListener('click',unlockSound,true);
document.addEventListener('keydown',unlockSound,true);
async function notifySound(name,{preview=false}={}){
  const {enabled,from,to,duration,hold}=sounds[name];
  if(!preview && !enabled()) return;
  const ctx=await enableAudio(preview);
  const peak=0.18*soundVolume.valueAsNumber/100;
  if(!ctx || (!preview && !enabled()) || !peak) return;
  const now=ctx.currentTime;
  const tone=ctx.createOscillator(), volume=ctx.createGain();
  const end=now+duration;
  tone.frequency.setValueAtTime(from,now);
  tone.frequency.exponentialRampToValueAtTime(to,end);
  volume.gain.setValueAtTime(0,now);
  volume.gain.linearRampToValueAtTime(peak,now+0.015);
  volume.gain.setValueAtTime(peak,now+hold);
  volume.gain.exponentialRampToValueAtTime(0.0001,end);
  tone.connect(volume).connect(ctx.destination);
  tone.start(now);
  tone.stop(end);
}

const toggle=$('stop');
const confirmStop=$('confirm-stop');
let askBeforeStop=true, confirmingStop=false;
try{askBeforeStop=localStorage.getItem('hello.confirmStop')!=='false';}catch{}
confirmStop.setAttribute('aria-checked',String(askBeforeStop));
confirmStop.onclick=()=>{
  cancelEscape();
  askBeforeStop=!askBeforeStop;
  confirmStop.setAttribute('aria-checked',String(askBeforeStop));
  try{localStorage.setItem('hello.confirmStop',String(askBeforeStop));}catch{}
  updateShortcutHints();
};
function showConfirmation(active){
  confirmingStop=active;
  toggle.querySelector('span').textContent=active?'Really?':'Stop';
  updateShortcutHints();
}
document.addEventListener('pointerdown',event=>{
  if(escapeTimer!==undefined || !toggle.contains(event.target)) cancelEscape();
});
let escapeTimer;
function cancelEscape(){
  clearTimeout(escapeTimer);
  escapeTimer=undefined;
  if(confirmingStop) showConfirmation(false);
}
desktop.addEventListener('change',cancelEscape);
mouseHover.addEventListener('change',cancelEscape);
window.addEventListener('keydown',event=>{
  if(event.key!=='Escape' && !(event.target===toggle && ['Enter',' '].includes(event.key))) cancelEscape();
  if(event.key!=='Escape' || event.repeat || event.isComposing || event.defaultPrevented ||
     event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
     !desktop.matches || !mouseHover.matches || toggle.disabled ||
     document.fullscreenElement || document.querySelector('dialog[open],main[inert]')) return;
  event.preventDefault();
  if(!$('emoji-picker').hidden) return closeEmojis();
  if(toggle.classList.contains('restart') || next.disabled || confirmingStop) return toggle.click();
  if(escapeTimer!==undefined){
    cancelEscape();
    next.click();
    return;
  }
  // Keep the current stream alive long enough to distinguish Next from Stop.
  escapeTimer=setTimeout(()=>{
    cancelEscape();
    toggle.click();
  },300);
});
function updateShortcutHints(){
  if(desktop.matches && mouseHover.matches){
    toggle.title=toggle.classList.contains('restart')?'Start (Esc)':confirmingStop?'Confirm stop (Esc)':'Stop (Esc)';
    next.title=confirmingStop?'Next':'Next (Double Esc)';
  }else{
    toggle.removeAttribute('title');
    next.removeAttribute('title');
  }
}
desktop.addEventListener('change',updateShortcutHints);
mouseHover.addEventListener('change',updateShortcutHints);
updateShortcutHints();
function setStopped(stopped){
  toggle.classList.toggle('restart',stopped);
  updateShortcutHints();
  toggle.querySelector('span').textContent=stopped?'Start':'Stop';
  toggle.disabled=false;
}
// Restore offers and keep the camera off, but start with the lobby greeting.
const lobbyDevices=deviceSetup(!restoreOffers);
if(restoreOffers){
  showOffers=true;
  renderOffers();
}
toggle.onclick=()=>begin();
async function begin(video){
  enableAudio();
  if(!isSecureContext || !navigator.mediaDevices){
    if(video) contacts.videoEnded(video,'Camera access unavailable.');
    $('alert').textContent='Open this page over HTTPS or localhost to use your camera and microphone.';
    return;
  }
  // Release the preview without collapsing the lobby while permission is pending.
  lobbyDevices.prepareCapture();
  if(video){
    offersVisible(false);
    lobbyDevices.hide();
    syncTrends();
  }
  toggle.disabled=true;
  $('alert').textContent='';
  $('badge').textContent='Connecting…';
  let local,releaseDevices,ws,current,pending,deviceReady,ended=false;
  let device,capabilities,joinTimer;
  if(video){
    next.hidden=true;
    $('stage').classList.add('private-call');
    status('Private call','Waiting for both cameras…','Connecting…');
    joinTimer=setTimeout(()=>finish('Call could not connect.'),45000);
    toggle.disabled=false;
    toggle.querySelector('span').textContent='Cancel';
    toggle.onclick=()=>finish('Call cancelled.');
  }

  const input=$('message'), log=$('messages');
  function sendReaction(op,data){
    const call=current;
    if(!call) return;
    rpc(op,data,call).then(reply=>{
      if(call===current && reply?.limited) $('alert').textContent='Too many reactions. Try again in a few seconds.';
    }).catch(()=>{});
  }
  const reactions=messageReactions(log,(sequence,emoji)=>sendReaction('reaction',{sequence,emoji}));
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
    closeEmojis();
    reactions.close();
    clearTimeout(idleTimer);
    showTyping(false);
    $('panel').classList.toggle('chatting',visible);
    document.body.classList.toggle('in-call',visible);
    if(visible) $('presence').before($('badge'));
    else $('block-skip').before($('badge'));
    if(visible) fitChat();
    $('chat').hidden=input.disabled=!visible;
    log.replaceChildren();
    input.value='';
    $('send').disabled=true;
    $('alert').textContent='';
  }
  syncTranslation=()=>{
    for(const pending of log.querySelectorAll('[data-translating]')) pending.remove();
    if(current) rpc('reading',translationTarget(),current).catch(()=>{});
  };
  function showTranslation(m){
    const line=log.querySelector('[data-translating="'+m.sequence+'"]');
    if(!line || m.target!==translationTarget()) return;
    delete line.dataset.translating;
    if(m.skip) return line.remove();
    line.replaceChildren();
    const label=document.createElement('small');
    label.textContent=m.error?'Translation unavailable':'Translated · '+languageName(m.target);
    line.append(label);
    if(!m.error){
      const text=document.createElement('div');
      text.dir='auto';
      text.lang=m.target;
      appendChatText(text,m.text);
      line.append(text);
    }
    if(followLatest) log.scrollTop=log.scrollHeight;
  }
  function showMessage({text,mine,target,sequence}){
    const bubble=document.createElement('div');
    bubble.className=mine?'bubble mine':'bubble';
    bubble.dataset.sequence=sequence;
    if(!mine){
      bubble.tabIndex=0;
      bubble.setAttribute('aria-keyshortcuts','Enter Space');
    }
    bubble.dir='auto';
    appendChatText(bubble,text);
    if(!mine && target && target===translationTarget()){
      const line=document.createElement('div');
      line.className='translated';
      line.dir='ltr';
      line.dataset.translating=sequence;
      line.textContent='Translating…';
      bubble.append(line);
    }
    reactions.close();
    // Text and emoji-only messages share one chronological history.
    log.append(bubble);
    if(log.childElementCount>100) log.firstElementChild.remove();
    followLatest=true;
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
  let previous, noticeTimer;
  const review=$('review'), who=$('who'), reason=$('reason'), block=$('block'), submit=$('submit-review');
  function updateAction(){
    submit.disabled=!reason.value && !block.checked;
    submit.textContent=reason.value ? (block.checked?'Report & block':'Report') : 'Block';
  }
  reason.onchange=block.onchange=updateAction;
  $('cancel').onclick=()=>review.close();
  const safety=$('safety');
  function setReportAvailable(available){
    safety.hidden=safety.disabled=!available;
  }
  safety.onclick=()=>{
    if(safety.disabled || !current) return;
    // Freeze the IDs in the options. Never retarget a form while it is open.
    who.replaceChildren();
    if(current) who.add(new Option('Current partner',current.id));
    if(previous) who.add(new Option('Previous partner',previous));
    reason.value='';
    block.checked=true;
    $('review-error').textContent='';
    updateAction();
    review.showModal();
  };
  const quickBlock=$('block-skip');
  quickBlock.onclick=async()=>{
    const call=current;
    if(!call || quickBlock.disabled) return;
    quickBlock.disabled=true;
    clearTimeout(call.blurTimer);
    call.blocking=true;
    shield(true);
    clearTimeout(noticeTimer);
    try{
      const result=await rpc('safety',{reason:null,block:true},null,call.id);
      if(!result?.ok) throw Error();
      if(!ended) $('notice').textContent='Partner blocked';
    }catch{
      if(!ended) $('notice').textContent='Block failed. Try Report / Block.';
      if(current===call){
        call.blocking=false;
        if(call.stopSampling) clearBlur(call);
      }
    }finally{
      quickBlock.disabled=false;
      if(!ended) noticeTimer=setTimeout(()=>$('notice').textContent='',3500);
    }
  };
  submit.onclick=async()=>{
    const id=Number(who.value);
    const data={reason:reason.value || null,block:block.checked};
    submit.disabled=who.disabled=reason.disabled=block.disabled=true;
    try{
      const result=await rpc('safety',data,null,id);
      if(!result?.ok) throw Error();
      if(ended) return;
      review.close();
      clearTimeout(noticeTimer);
      $('notice').textContent=data.reason ? (data.block?'Report sent · Partner blocked':'Report sent') : 'Partner blocked';
      noticeTimer=setTimeout(()=>$('notice').textContent='',3500);
    }catch{
      if(!ended) $('review-error').textContent='Could not submit. Close and check which partners are still available.';
    }finally{
      who.disabled=reason.disabled=block.disabled=false;
      updateAction();
    }
  };
  function shield(value){
    $('stage').classList.remove('clearing');
    $('stage').classList.toggle('shielded',value);
    $('remote').disablePictureInPicture=value;
    $('remote').disableRemotePlayback=value;
  }
  function clearBlur(call){
    // Start once at first playback. Buffering and ICE recovery keep the same match.
    $('stage').classList.add('clearing');
    call.blurTimer=setTimeout(()=>{
      if(current===call && !call.blocking) shield(false);
    },3000);
  }
  const waitLabel=$('wait-estimate');
  let waitInterval,waitingSince;
  function showEstimate(seconds){
    clearInterval(waitInterval);
    waitLabel.hidden=false;
    if(Number.isFinite(seconds)){
      const duration=seconds<90?seconds+' sec':Math.round(seconds/60)+' min';
      waitLabel.textContent='Estimated wait remaining · '+duration;
      return;
    }
    // With sparse traffic, show the actual time in queue instead of guessing.
    function elapsedWait(){
      const age=Math.floor((performance.now()-waitingSince)/1000);
      waitLabel.textContent='Waiting '+Math.floor(age/60)+':'+String(age%60).padStart(2,'0')+' · No estimate yet';
    }
    elapsedWait();
    waitInterval=setInterval(elapsedWait,1000);
  }
  // Sample only the existing outgoing camera while this specific review is active.
  let frameTimer;
  function endReview(){
    clearInterval(frameTimer);
  }
  function moderateCamera(m){
    const call=current;
    if(!call || call.id!==m.match || video || $('stage').classList.contains('private-call')) return;
    endReview();
    if(!m.on) return;
    const canvas=document.createElement('canvas'),camera=$('local');
    const edge=m.fps===5?192:480;
    const interval=m.fps===10?100:m.fps===5?200:250;
    frameTimer=setInterval(()=>{
      if(current!==call || ended || ws.readyState!==1) return endReview();
      const track=local?.getVideoTracks()[0];
      if(ws.bufferedAmount>96000 || !track?.enabled || track.muted ||
         track.readyState!=='live' || camera.readyState<2 || !camera.videoWidth) return;
      const scale=Math.min(1,edge/Math.max(camera.videoWidth,camera.videoHeight));
      const width=Math.round(camera.videoWidth*scale),height=Math.round(camera.videoHeight*scale);
      if(canvas.width!==width||canvas.height!==height){
        canvas.width=width;
        canvas.height=height;
      }
      canvas.getContext('2d').drawImage(camera,0,0,canvas.width,canvas.height);
      let data=canvas.toDataURL('image/jpeg',.63);
      if(data.length>96000)data=canvas.toDataURL('image/jpeg',.35);
      if(data.length<=96000)ws.send(JSON.stringify({op:'reviewFrame',match:call.id,key:m.key,data}));
    },interval);
  }
  function clearMatch(){
    endReview();
    hidePriority();
    clearInterval(waitInterval);
    waitLabel.hidden=true;
    cancelEscape();
    contacts.end();
    startedAt=undefined;
    live.configure();
    refreshTimer();
    setReportAvailable(false);
    quickBlock.hidden=true;
    clearTimeout(current?.blurTimer);
    if(document.pictureInPictureElement===$('remote')) document.exitPictureInPicture().catch(()=>{});
    $('panel').classList.remove('searching');
    $('search-label').hidden=$('trending').hidden=true;
    $('shared').textContent='';
    resetChat(false);
    const old=current;
    if(old){
      previous=old.id;
      if(review.open){
        for(const option of who.options){
          option.text=Number(option.value)===previous?'Previous partner':'Partner no longer available';
        }
      }
    }
    $('badge').querySelector('img')?.remove();
    current=null;
    sameCountry=false;
    old?.routing?.close();
    old?.recovery.close();
    $('badge').classList.remove('recovering');
    old?.stopSampling?.();
    clearTimeout(old?.timer);
    clearTimeout(old?.playPrompt);
    old?.pc?.close();
    old?.send?.close();
    old?.recv?.close();
    $('remote').srcObject=null;
    $('play-remote').hidden=true;
    $('remote').hidden=next.disabled=true;
    shield(false);
    $('stage').classList.remove('paired');
  }
  const card=$('priority-invite');
  let invitation,countdown;
  function hidePriority(){
    clearInterval(countdown);
    invitation=null;
    card.hidden=true;
    $('priority-avatar').replaceChildren();
  }
  function presentInvite(m){
    search();
    invitation=m;
    $('priority-name').textContent=contacts.inviteIdentity(m.contact,$('priority-avatar'));
    $('priority-accept').disabled=$('priority-decline').disabled=false;
    $('intro').textContent='Random matching paused for a friend invitation.';
    card.hidden=false;
    const until=Date.now()+m.remaining;
    function tick(){
      const left=Math.max(0,Math.ceil((until-Date.now())/1000));
      $('priority-time').textContent=left+'s';
      if(!left) $('priority-accept').disabled=true;
    }
    tick();
    countdown=setInterval(tick,500);
  }
  async function answer(accept){
    const offer=invitation;
    if(!offer || ended) return;
    $('priority-accept').disabled=$('priority-decline').disabled=true;
    try{
      await rpc('answerInvite',{invite:offer.invite,accept});
    }catch{if(invitation===offer) failed()}
    if(invitation===offer) $('priority-accept').disabled=$('priority-decline').disabled=false;
  }
  $('priority-accept').onclick=()=>answer(true);
  $('priority-decline').onclick=()=>answer(false);
  function search(){
    offersVisible(false);
    clearMatch();
    showWaitingLayout('');
    $('search-label').hidden=false;
  }
  function showWaitingLayout(badge){
    status('','',badge);
    $('panel').classList.add('searching','chatting');
    $('chat').hidden=false;
    syncTrends();
  }
  const onHide=()=>finish('You left the chat.',false);
  function finishMatch(reason){
    if(ended) return;
    finish(reason);
    const detail=document.createElement('span');
    detail.className='match-end-reason';
    detail.textContent=reason+' ';
    $('intro').replaceChildren(detail,'Press Start to match again.');
  }
  function finish(message,displayAds=true){
    if(ended) return;
    ended=true;
    clearTimeout(joinTimer);
    if(video){
      next.hidden=false;
      $('stage').classList.remove('private-call');
      displayAds=false;
    }
    updateSearchTopics=undefined;
    review.close();
    clearTimeout(noticeTimer);
    $('notice').textContent='';
    syncTranslation=undefined;
    syncAutoNext=undefined;
    reactions.destroy();
    window.removeEventListener('pagehide',onHide);
    clearMatch();
    pending?.reject(Error('Disconnected'));
    ws?.close();
    releaseDevices?.();
    local?.getTracks().forEach(t=>t.stop());
    hideControls();
    $('local').hidden=true;
    controls.classList.add('idle');
    offersVisible(displayAds);
    status(video?'Private call ended':'Chat ended',video?'Back to messages.':message,'Camera off');
    lobbyDevices.show();
    syncTrends();
    setStopped(true);
    toggle.onclick=()=>begin();
    if(video) contacts.videoEnded(video,message);
  }
  function report(call,data){
    if(call && current===call && ws?.readyState===WebSocket.OPEN)
      ws.send(JSON.stringify({op:'metrics',match:call.id,data}));
  }
  function failed(){
    report(current,'failed');
    finish(video?'Private call disconnected.':'Connection lost. Start a new chat to try again.');
  }
  function broken(){
    report(current,'failed');
    skip();
  }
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
    if(video) return failed();
    if(!current) return;
    const id=current.id;
    search();
    rpc('next',null,null,id).catch(failed);
  }
  next.onclick=skip;
  function connectionBadge(call,reconnecting){
    if(current!==call) return;
    call.reconnecting=reconnecting;
    live.available(!reconnecting && !!call.stopSampling);
    setReportAvailable(!reconnecting && !!call.stopSampling);
    const badge=$('badge');
    badge.classList.toggle('recovering',reconnecting);
    if(reconnecting){
      badge.textContent='Reconnecting…';
      refreshTimer();
      return;
    }
    if(!call.stopSampling){badge.textContent='Connecting…';return;}
    const label=document.createElement('span');
    label.className='connected';
    label.textContent='Connected';
    badge.replaceChildren(label);
    if(countries.includes(call.flag)){
      const flag=new Image();
      flag.src='/flags/'+call.flag+'.svg';
      flag.alt=flag.title='Partner’s approximate country · '+names.of(call.flag);
      flag.onerror=()=>flag.remove();
      badge.append(flag);
    }
    if(startedAt===undefined){
      contacts.begin(call.contact,()=>call.reconnecting?undefined:rpc('snapshot',null,call));
      startedAt=performance.now();
      notifySound('connect');
    }
    refreshTimer();
  }
  // Only the original offerer creates restart offers. Serialize with SDP and
  // candidate handling, including simultaneous requests from both browsers.
  function sendSignal(call,pc,description){
    if(pc!==call.pc) return;
    const {type,sdp}=description;
    const data={type,sdp};
    data.epoch=call.epoch??0;
    return rpc('signal',data,call);
  }
  function restartOffer(call){
    const pc=call.pc;
    call.setup=call.setup.then(async()=>{
      if(current!==call || call.pc!==pc || pc.signalingState!=='stable' ||
         performance.now()-call.lastOffer<3000) return;
      call.lastOffer=performance.now();
      call.routing.enableRelay();
      const offer=await pc.createOffer({iceRestart:true});
      if(current!==call || pc!==call.pc) return;
      await pc.setLocalDescription(offer);
      if(pc===call.pc) await sendSignal(call,pc,pc.localDescription);
    }).catch(()=>{if(current===call && pc===call.pc) broken()});
    return call.setup;
  }
  async function restartLink(call,link){
    if(current!==call) return;
    if(call.pc) return call.offerer?restartOffer(call):rpc('restart',{epoch:call.epoch??0},call);
    const iceParameters=await rpc('restart',link,call);
    if(current===call) await call[link].restartIce({iceParameters});
  }
  function bindPeer(call,pc){
    call.pc=pc;
    call.candidates=[];
    pc.onicecandidate=({candidate})=>{
      if(current!==call || pc!==call.pc || !candidate?.candidate) return;
      call.routing.candidate(candidate);
      rpc('signal',{type:'candidate',...candidate.toJSON(),epoch:call.epoch??0},call).catch(()=>{
        if(current===call && call.pc===pc) broken();
      });
    };
    pc.onconnectionstatechange=pc.oniceconnectionstatechange=()=>{
      if(current!==call || pc!==call.pc) return;
      call.routing.state();
      const ice=pc.iceConnectionState;
      const state=['disconnected','failed'].includes(ice)?ice:pc.connectionState||ice;
      call.recovery.state('peer',state);
    };
    pc.ontrack=({track})=>{
      if(current!==call || pc!==call.pc) return;
      call.stream.addTrack(track);
      playRemote(call);
    };
  }
  async function startPeer(call,match){
    call.routing=routeManager(match,()=>restartOffer(call),data=>rpc('probe',data,call),upgrade=>{
      if(current!==call) return;
      call.epoch=upgrade.id;
      call.lastOffer=-Infinity;
      call.outputs=upgrade.outputs;
      call.stream=upgrade.stream;
      bindPeer(call,upgrade.pc);
      call.recovery.state('peer',upgrade.pc.connectionState);
      playRemote(call);
    });
    const pc=call.routing.pc;
    bindPeer(call,pc);
    for(const track of local.getTracks()) call.outputs[track.kind]=pc.addTrack(track,local);
    if(match.offerer){
      await pc.setLocalDescription(await pc.createOffer());
      await sendSignal(call,pc,pc.localDescription);
    }
  }

  async function receiveSignal(call,signal){
    if(current!==call) return;
    const pc=call.pc;
    if(signal.type==='candidate'){
      if(!pc.remoteDescription) call.candidates.push(signal);
      else await pc.addIceCandidate(signal);
      return;
    }
    if(signal.type==='offer' && pc.remoteDescription) call.routing.enableRelay();
    await pc.setRemoteDescription(signal);
    if(signal.type==='answer') call.routing.answered();
    for(const ice of call.candidates.splice(0)) await pc.addIceCandidate(ice);
    if(signal.type==='offer'){
      await pc.setLocalDescription(await pc.createAnswer());
      await sendSignal(call,pc,pc.localDescription);
    }
  }
  async function setup(call,quality){
    if(!deviceReady){
      device=new Device();
      deviceReady=capabilities.then(routerRtpCapabilities=>device.load({routerRtpCapabilities}));
    }
    await deviceReady;
    for(const dir of ['recv','send']){
      const params=await rpc('transport',dir,call);
      const t=call[dir]=dir==='recv'?device.createRecvTransport(params):device.createSendTransport(params);
      t.on('connect',({dtlsParameters},ok,bad)=>rpc('connect',{direction:dir,dtlsParameters},call).then(ok,bad));
      t.on('connectionstatechange',state=>{if(current===call) call.recovery.state(dir,state)});
    }
    call.send.on('produce',({kind,rtpParameters},ok,bad)=>
      rpc('produce',{kind,rtpParameters},call).then(id=>ok({id}),bad));
    for(const track of local.getTracks()){
      if(call!==current) return;
      const options={track,stopTracks:false,disableTrackOnPause:false};
      if(track.kind==='video'){
        const mobile=navigator.userAgentData?.mobile || /Android|iPhone|iPad/i.test(navigator.userAgent) ||
          (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1) ||
          (!desktop.matches && matchMedia('(pointer:coarse)').matches);
        call.policy=cameraPolicy(quality,mobile,!!navigator.connection?.saveData);
        call.outputs.video=await publishCamera(call.send,options,call.policy);
      }else call.outputs.audio=await call.send.produce(options);
    }
  }
  async function consume(call,producerId){
    await call.setup;
    const params=await rpc('consume',{producerId,rtpCapabilities:device.rtpCapabilities},call);
    const consumer=await call.recv.consume(params);
    if(current!==call) return consumer.close();
    call.stream.addTrack(consumer.track);
    await rpc('resume',consumer.id,call);
    playRemote(call);
  }
  function playRemote(call){
    if(call.stream.getTracks().length!==2 || call!==current) return;
    const video=$('remote');
    if(video.srcObject===call.stream) return;
    video.srcObject=call.stream;
    video.onplaying=()=>{
      if(current!==call) return;
      clearTimeout(call.playPrompt);
      $('play-remote').hidden=true;
      clearTimeout(call.timer);
      if(!call.stopSampling){
        if(!call.blocking) clearBlur(call);
        report(call,'playing');
        call.stopSampling=sampleCall(call,data=>report(call,data),dir=>restartLink(call,dir),video);
      }
      $('stage').classList.add('paired');
      connectionBadge(call,!!call.reconnecting);
    };
    video.hidden=false;
    video.play().catch(error=>{
      if(error.name!=='NotAllowedError' || current!==call) return;
      // Track negotiation can race autoplay. Only prompt if playback stays paused.
      const check=()=>{
        if(current!==call || video.srcObject!==call.stream || !video.paused) return;
        $('play-remote').hidden=false;
        $('stage').classList.add('paired');
      };
      call.playPrompt=setTimeout(check,750);
    });
  }
  try{
    local=await capture();
    if(ended){local.getTracks().forEach(track=>track.stop());return}
    // Commit the stage and composer together, before the first socket reply.
    if(!video){
      lobbyDevices.hide();
      offersVisible(false);
      live.available(false);
      showWaitingLayout('Connecting…');
    }
    $('local').srcObject=local;
    $('local').hidden=false;
    hideControls();
    controls.classList.remove('idle');
    setStopped(false);
    if(video) toggle.querySelector('span').textContent='End call';
    toggle.onclick=()=>{
      if(video) return finish('Private call ended.');
      if(current && askBeforeStop && !confirmingStop) return showConfirmation(true);
      finishMatch('You stopped matching.');
    };
    window.addEventListener('pagehide',onHide,{once:true});
    releaseDevices=deviceControls(local,()=>current,finish,message=>{
      clearTimeout(noticeTimer);
      $('notice').textContent=message;
      noticeTimer=setTimeout(()=>$('notice').textContent='',3500);
    });
    refreshCountry();
    ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/random');
    ws.onclose=e=>{
      if(ended) return;
      if(e.code===4004){
        if(startedAt!==undefined) notifySound('disconnect');
        if(video) finish('Private call ended.');
        else finishMatch('Your partner left.');
      }
      else if(e.code===4010) finish('Matching temporarily suspended by a moderator.');
      else if(e.code===4003) finish('This browser has been banned from matching.');
      else failed();
    };
    ws.onmessage=({data})=>{
      if(ended) return;
      const m=JSON.parse(data);
      if(m.event==='moderating') return moderateCamera(m);
      if(m.event==='moderatorWarning'){
        $('warning-text').textContent=m.message;
        $('moderator-warning').showModal();
        return;
      }
      if(m.event==='friendInvite') return presentInvite(m);
      if(m.event==='friendAccepted'){
        if(invitation?.invite!==m.invite) return failed();
        video={invite:m.invite,id:m.id};
        clearMatch();
        next.hidden=true;
        $('stage').classList.add('private-call');
        toggle.querySelector('span').textContent='End call';
        status('Private call','Waiting for your friend…','Connecting…');
        return;
      }
      if(m.event==='forgetContact') return contacts.forget(m.key);
      // Automatic Next can rematch immediately. Local skips already cleared startedAt.
      if(startedAt!==undefined && (m.event==='waiting' || m.event==='matched')) notifySound('disconnect');
      if(m.event==='waiting'){
        search();
        waitingSince=performance.now()-(m.elapsed||0);
        showEstimate(m.seconds);
      }else if(m.event==='estimate'){
        if(!$('search-label').hidden) showEstimate(m.seconds);
      }else if(m.event==='matched'){
        offersVisible(false);
        clearMatch();
        status('Connecting…','We found a partner. Setting up video…','Connecting…');
        quickBlock.hidden=false;
        clearTimeout(joinTimer);
        next.disabled=!!video;
        resetChat(true);
        reactions.configure(m.reactions);
        live.configure(m.liveReactions,emoji=>sendReaction('liveReaction',{emoji}));
        const common=languages.includes(m.language)?[languageName(m.language)]:[];
        if(common.length || m.shared?.length){
          const shared=$('shared');
          shared.textContent='In common · '+common.join(' · ');
          if(m.shared?.length){
            const names=document.createElement('span');
            names.className='shared-topics';
            names.textContent=m.shared.join(' · ');
            if(common.length) shared.append(' · ');
            shared.append(names);
          }
        }
        const call=current={outputs:{},id:m.match,contact:m.contact,flag:m.flag,stream:new MediaStream(),
          offerer:m.offerer,lastOffer:-Infinity};
        shield(true);
        call.recovery=recovery(link=>restartLink(call,link),value=>connectionBadge(call,value),
          ()=>{if(current===call) broken()});
        sameCountry=m.sameCountry;
        renderTranslation();
        syncTranslation();
        call.timer=setTimeout(()=>{if(current===call) broken()},20000);
        call.setup=m.mode==='p2p'?startPeer(call,m):setup(call,m.quality);
        call.setup.catch(()=>{if(current===call) failed()});
      }else if(m.event==='probe'){
        if(current?.id===m.match) current.routing?.probe(m.probe);
      }else if(m.event==='restart'){
        if(current?.id===m.match && current.offerer) restartOffer(current);
      }else if(m.event==='signal'){
        const call=current;
        if(call?.id===m.match && call.pc){
          const pc=call.pc;
          call.setup=call.setup.then(()=>pc===call.pc && receiveSignal(call,m.signal));
          call.setup.catch(()=>{if(current===call && pc===call.pc) broken()});
        }
      }else if(m.event==='typing'){
        if(current && m.match===current.id) showTyping(m.active);
      }else if(m.event==='translation'){
        if(current && m.match===current.id) showTranslation(m);
      }else if(m.event==='liveReaction'){
        if(current && m.match===current.id) live.show(m.emoji);
      }else if(m.event==='reaction'){
        if(current && m.match===current.id) reactions.update(m);
      }else if(m.event==='chat'){
        if(current && m.match===current.id){
          if(!m.mine) showTyping(false);
          showMessage(m);
          if(!m.mine) notifySound('message');
        }
      }else if(m.event==='track'){
        const call=current;
        if(call?.id===m.match) consume(call,m.producerId).catch(()=>{if(current===call) failed()});
      }else pending?.reply(m);
    };
    await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
    updateSearchTopics=()=>rpc('topics',activeTopics()).catch(()=>{});
    syncAutoNext=enabled=>{
      if(ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({op:'autoNext',data:enabled}));
    };
    if(ended) return ws.close();
    capabilities=rpc(video?'joinPrivate':'join',{
      video,priorityEnabled:true,autoNext:video?false:autoNext(),topics:activeTopics(),reading:translationTarget(),...choices()
    });
    await capabilities;
  }catch(error){
    if(ended) return;
    if(video && !local) return finish('Check camera and microphone permissions and try again.');
    if(!local){
      lobbyDevices.show();
      syncTrends();
      toggle.disabled=false;
      $('badge').textContent='Camera off';
      $('alert').textContent=['OverconstrainedError','NotFoundError','NotReadableError'].includes(error.name)
        ?'Selected camera or microphone unavailable. Choose another input or use the defaults and retry.'
        :'Check camera and microphone permissions and try again.';
    }else failed();
  }
}
