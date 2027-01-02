const moderationPage=location.pathname==='/admin/moderation';
const $=id=>document.getElementById(id);
const reasons={spam:'Spam or scam',sexual:'Sexual content',harassment:'Harassment or threats',underage:'Suspected minor',other:'Other violation'};
let page=0,version=0;
// Only real input renews the session. Coalesce bursts and preserve the last
// event's timestamp even when a background tab delays the timer.
let authenticated=false,lastInput=0,lastSent=0,activityTimer;
function sendActivity(){
  clearTimeout(activityTimer);
  activityTimer=null;
  const age=Date.now()-lastInput;
  if(!authenticated || age<0) return;
  lastSent=Date.now();
  fetch('/admin/api/activity',{method:'POST',keepalive:true,
    headers:{'Content-Type':'application/json'},body:JSON.stringify({age})})
    .then(res=>{if(res.status===401 && authenticated) signedIn(false);})
    .catch(()=>{}); // A transient network error is not a sign-out.
}
function recordInput(event){
  if(!authenticated || !event.isTrusted || document.hidden) return;
  lastInput=Date.now();
  if(lastInput-lastSent>=15000) sendActivity();
  else if(!activityTimer) activityTimer=setTimeout(sendActivity,15000-(lastInput-lastSent));
}
for(const type of ['pointerdown','pointermove','keydown','wheel','touchmove','input'])
  document.addEventListener(type,recordInput,{capture:true,passive:true});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden && activityTimer) sendActivity();
});
function signedIn(ok){
  if(!ok) closeModeration();
  const changed=authenticated!==ok;
  authenticated=ok;
  if(changed && !moderationPage) refreshPairs();
  if(changed&&ok&&!moderationPage) request('google-client').then(result=>{
    if(!result) return;
    $('google-client').value=result.id;
    $('save-google').disabled=$('google-client').disabled=result.fixed;
    $('google-status').textContent=result.id?'Configured':'Disabled until configured.';
  });
  if(!ok){
    clearTimeout(activityTimer);
    activityTimer=null;
    lastSent=0;
    $('idle-result').textContent='';
    timeoutEdited=false;
  }
  $('login').hidden=ok;
  $('dashboard').hidden=$('account').hidden=!ok||moderationPage;
  if(moderationPage && ok && changed){
    document.title='Live moderation · Admin';
    document.querySelector('main').hidden=true;
    mod.hidden=false;
    moderationTab('live-feeds');
  }
  $('recovery').hidden=$('update').hidden=true;
  if(!ok){
    blockVersion++;
    $('partner-blocks').open=false;
    $('block-list').replaceChildren();
    $('block-status').textContent='';
    topicVersion++;
    $('topic-cap').value=$('topic-cap-status').textContent='';
    capEdited=personalEdited=false;
    $('personal-cap').value=$('personal-result').textContent=$('rule-file').value='';
    resetImport();
    topicData={rules:[],active:[]};
    $('topic-list').replaceChildren();
    $('topic-result').textContent=$('topic-search').value=$('rule-text').value='';
    closeEditor();
    totalsRequest++;
    clearDaily();
    picker.replaceChildren();
    $('offer-rows').replaceChildren();
    version++;
    $('geo-ip').value=$('geo-result').textContent=$('geo-current').textContent='';
    $('rows').replaceChildren();
    $($('email').value?'password':'email').focus();
  }
}
async function request(action,data={}){
  $('status').className='';
  $('status').textContent='';
  try{
    const res=await fetch('/admin/api/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    if(res.ok) return await res.json();
    if(res.status===401){
      signedIn(false);
      if(action==='login') $('status').textContent='Incorrect email or password.';
      return;
    }
    if(action==='affiliate' || action==='topics') return;
    $('status').textContent=({
      400:action==='session-timeout'?'Enter a whole number from 1 to 1,440.':'Choose a different password with 12–128 characters.',
      410:'This link is invalid or expired. Request a new link.',
      422:'Incorrect current password.',
      429:'Too many attempts. Try again in a minute.',
      503:action==='forgot'?'Email recovery is unavailable. Contact the server operator.':'Admin access is not configured.'
    })[res.status]||'Request failed. Refresh and try again.';
  }catch{$('status').textContent='Connection lost. Please reload.';}
}
function element(tag,text){
  const el=document.createElement(tag);
  el.textContent=text;
  return el;
}
function card(row){
  const item=document.createElement('article'), info=document.createElement('div'), actions=document.createElement('div');
  actions.className='actions';
  info.append(element('b',reasons[row.reason]||'Other violation'));
  if(!row.reviewed && ['underage','harassment'].includes(row.reason)){
    const priority=element('em','Priority');
    priority.className='danger';
    info.append(priority);
  }
  if(row.banned || row.reviewed) info.append(element('em',row.banned?'Banned':'Reviewed'));
  info.append(element('small','#'+row.id+' · '+new Date(row.time).toLocaleString()+(row.blocked?' · Blocked by reporter':'')),
    element('small','Reported browser '+row.subject+' · '+row.reporters+' unique reporter'+(row.reporters===1?'':'s')),
    element('small','Reporter '+row.reporter));
  function action(op,label){
    const button=element('button',label);
    if(op==='ban') button.className='danger';
    button.onclick=async()=>{
      if(op!=='review' && !confirm(label+' '+row.subject+'?')) return;
      button.disabled=true;
      if(await request(op,{id:row.id})) await load();
      button.disabled=false;
    };
    actions.append(button);
  }
  if(!row.reviewed) action('review','Mark reviewed');
  if(row.banned) action('unban','Lift ban');
  else action('ban','Ban browser');
  item.append(info,actions);
  return item;
}
const filterKeys=['country','gender','language','topics'];
let personalEdited=false,capEdited=false,topicVersion=0,restrictedView=false,topicData={rules:[],active:[]};
function renderTopics(){
  const {rules,active}=topicData;
  $('topics-live').textContent='Active ('+active.length+')';
  $('topics-blocked').textContent='Restricted ('+rules.length+')';
  $('topics-live').setAttribute('aria-pressed',String(!restrictedView));
  $('topics-blocked').setAttribute('aria-pressed',String(restrictedView));
  const query=$('topic-search').value.trim().toLowerCase();
  const source=restrictedView?rules.map(rule=>[rule]):active;
  const rows=[];
  source.forEach(([label,count],index)=>{
    if(!label.toLowerCase().includes(query)) return;
    const row=document.createElement('div'),name=element('b',label);
    name.dir='auto';
    if(!restrictedView) name.append(element('small',count+' active'+(!topicData.cap || index<topicData.cap?' · Public':' · Outside limit')));
    const button=element('button',restrictedView?'Remove':'Restrict');
    if(!restrictedView) button.className='danger';
    button.onclick=()=>refreshTopics(restrictedView?'remove':'restrict',label);
    row.append(name,button);
    rows.push(row);
  });
  $('topic-list').replaceChildren(...(rows.length?rows:[element('small',query?'No matches.':restrictedView?'No restrictions.':'No active topics.')]));
}
async function refreshTopics(action,label,fromInput=false){
  const id=++topicVersion;
  const payload=action==='import'?{action,...label}:
    ['cap','personal'].includes(action)?{action,cap:label}:{action,label};
  const data=await request('topics',payload);
  if(id!==topicVersion || $('dashboard').hidden) return;
  if(!data){
    if(action==='personal'){
      $('personal-result').textContent='Could not save. Enter a nonnegative whole number.';
      return;
    }
    if(action==='import'){
      resetImport('Import failed. Refresh topics and preview again.');
      return;
    }
    if(action==='cap'){
      $('topic-cap-status').textContent='Could not save. Enter a nonnegative whole number.';
      return;
    }
    $('topic-result').textContent='Could not update topics. Check the word or phrase and try again.';
    return;
  }
  topicData=data;
  if(action==='personal'){
    personalEdited=false;
    $('personal-result').textContent=data.personalCap?'Personal limit saved. '+data.personalCap+' topics per person.':'Unlimited personal topics saved.';
  }
  if(!personalEdited) $('personal-cap').value=data.personalCap;
  if(action==='import') resetImport('Saved '+label.add.length+' additions and '+label.remove.length+' removals.');
  else if(action==='remove' || action==='restrict') resetImport();
  if(action==='cap'){
    $('topic-cap-status').textContent=data.cap?'Limit saved. Showing up to '+data.cap+'.':'Limit saved. Showing all eligible topics.';
    capEdited=false;
  }
  if(!capEdited) $('topic-cap').value=data.cap || '';
  if(action==='restrict' || action==='remove'){
    $('topic-result').textContent=(action==='remove'?'Removed restriction for “':'Restricted “')+label+'”.';
    if(fromInput && $('rule-text').value.trim()===label) $('rule-text').value='';
  }else $('topic-result').textContent='';
  renderTopics();
}
$('topic-cap').oninput=()=>{
  capEdited=true;
  $('topic-cap-status').textContent='';
};
$('topic-cap-form').onsubmit=async e=>{
  e.preventDefault();
  const input=$('topic-cap');
  const button=e.target.querySelector('button');
  input.disabled=button.disabled=true;
  try{await refreshTopics('cap',Number(input.value))}
  finally{input.disabled=button.disabled=false}
};
$('topic-rule').onsubmit=e=>{
  e.preventDefault();
  refreshTopics('restrict',$('rule-text').value.trim(),true);
};
$('topic-refresh').onclick=()=>refreshTopics();
$('topic-search').oninput=renderTopics;
for(const id of ['topics-live','topics-blocked']){
  $(id).onclick=()=>{
    restrictedView=id==='topics-blocked';
    $('topic-search').value='';
    renderTopics();
    refreshTopics();
  };
}
function displayFilters(filters){
  for(const key of filterKeys) $('allow-'+key).checked=filters[key];
}
$('save-filters').onclick=async()=>{
  $('save-filters').disabled=true;
  const values=Object.fromEntries(filterKeys.map(k=>[k,$('allow-'+k).checked]));
  const result=await request('filters',values);
  $('filter-status').textContent=result?'Filters saved.':'Refresh to check active filters.';
  $('save-filters').disabled=false;
};
let activeMode,applying=false;
const animation=$('splash'),saveAnimation=$('save-splash');
let savedAnimation;
animation.onchange=()=>{
  saveAnimation.disabled=animation.value===savedAnimation;
  $('splash-status').textContent='';
};
saveAnimation.onclick=async()=>{
  saveAnimation.disabled=animation.disabled=true;
  const result=await request('splash',{splash:animation.value});
  if(result) savedAnimation=result.splash;
  animation.disabled=false;
  animation.onchange();
  $('splash-status').textContent=result?'Animation saved.':'Could not save animation. Refresh and try again.';
};

const qualityForm=$('quality-form'),qualitySave=qualityForm.querySelector('button');
let qualityEdited=false;
function displayQuality(settings){
  if(!settings || qualityEdited) return;
  for(const key of ['profile','desktop','mobile','fps','adaptive','recovery'])
    $('vq-'+key).value=String(settings[key]);
  $('vq-adaptive').disabled=settings.profile==='stable';
  $('vq-recovery').disabled=!settings.adaptive;
  qualitySave.disabled=true;
}
qualityForm.oninput=()=>{
  qualityEdited=true;
  qualitySave.disabled=false;
  $('vq-status').textContent='';
  $('vq-adaptive').disabled=$('vq-profile').value==='stable';
  $('vq-recovery').disabled=$('vq-adaptive').value==='false';
};
$('vq-profile').onchange=()=>{
  $('vq-adaptive').value=String($('vq-profile').value!=='stable');
  const [desktop,mobile,fps]={stable:[480,480,30],high:[720,720,30],balanced:[720,480,24],economy:[360,360,15]}[$('vq-profile').value];
  $('vq-desktop').value=desktop;
  $('vq-mobile').value=mobile;
  $('vq-fps').value=fps;
  qualityForm.oninput();
};
qualityForm.onsubmit=async event=>{
  event.preventDefault();
  const value=key=>$('vq-'+key).value;
  const settings={profile:value('profile'),desktop:+value('desktop'),mobile:+value('mobile'),
    fps:+value('fps'),adaptive:value('adaptive')==='true',recovery:+value('recovery')};
  for(const input of qualityForm.elements) input.disabled=true;
  const result=await request('video-quality',settings);
  for(const input of qualityForm.elements) input.disabled=false;
  qualityEdited=!result;
  if(result) displayQuality(result);
  else qualityForm.oninput();
  $('vq-status').textContent=result?'Quality saved for new calls.':'Could not save quality. Try again.';
};
const routeForm=$('route-form'),saveRouting=routeForm.querySelector('button');
let routeEdited=false;
function displayRouting(settings){
  if(!settings || routeEdited) return;
  for(const key of ['delay','retry','capacity']) $('route-'+key).value=settings[key];
  saveRouting.disabled=true;
}
routeForm.oninput=()=>{
  routeEdited=true;
  saveRouting.disabled=false;
  $('route-status').textContent='';
};
routeForm.onsubmit=async event=>{
  event.preventDefault();
  saveRouting.disabled=true;
  const result=await request('routing',{delay:Number($('route-delay').value),
    retry:Number($('route-retry').value),capacity:Number($('route-capacity').value)});
  if(result){
    routeEdited=false;
    displayRouting(result);
    $('route-status').textContent='Routing saved for new matches.';
    request('connections').then(data=>{if(data) displayConnections(data)});
  }else{
    saveRouting.disabled=false;
    $('route-status').textContent='Could not save routing. Check the settings and try again.';
  }
};
function showMode(mode,turn){
  activeMode=mode;
  $('test-turn').disabled=!turn;
  $('mode').value=mode;
  $('mode').querySelector('[value=p2p]').disabled=!turn;
  $('apply').disabled=true;
  $('mode-status').textContent=!turn?'Mediasoup active. Set TURN_CREDENTIAL in the server .env and redeploy to enable P2P.':
    mode==='p2p'?'P2P active with TURN fallback.':'Mediasoup active. Applying P2P will test TURN first.';
}
$('mode').onchange=()=>{$('apply').disabled=activeMode===$('mode').value;};
const protocols=['udp','tcp'];
function indicator(source,protocol,value){
  const el=$(source+'-'+protocol);
  el.textContent=value;
  el.dataset.state=value==='Healthy'?'ok':['Pending','Testing…','Not tested'].includes(value)?'idle':'bad';
}
async function refreshHealth(){
  if($('dashboard').hidden) return;
  try{
    const response=await fetch('/turn-health',{cache:'no-store'});
    if(!response.ok) throw Error();
    const health=await response.json();
    const stale=health.checkedAt && Date.now()-Date.parse(health.checkedAt)>420000;
    for(const p of protocols) indicator('server',p,stale?'Stale':health[p]);
    $('turn-time').textContent=health.checkedAt?'Server checked '+new Date(health.checkedAt).toLocaleString()+' · Every 5 minutes':'Waiting for the first server check.';
    if(health.lastFailure) $('turn-time').textContent+=' Last failure '+new Date(health.lastFailure.checkedAt).toLocaleString()+'.';
  }catch{
    for(const p of protocols) indicator('server',p,'Unavailable');
    $('turn-time').textContent='Could not read the server check.';
  }
}
setInterval(refreshHealth,30000);

async function allocation(server){
  if(!server) return 'Missing URL';
  let pc,timer,lastCode;
  try{
    pc=new RTCPeerConnection({iceServers:[server],iceTransportPolicy:'relay'});
    const result=new Promise(resolve=>{
      timer=setTimeout(()=>resolve(lastCode?'ICE '+lastCode:'Timeout'),12000);
      pc.onicecandidateerror=e=>{lastCode=e.errorCode;};
      pc.onicecandidate=({candidate})=>{
        if(!candidate) resolve(lastCode?'ICE '+lastCode:'No relay');
        else if(candidate.type==='relay') resolve('Healthy');
      };
    });
    pc.createDataChannel('probe');
    await pc.setLocalDescription(await pc.createOffer());
    return await result;
  }catch{return 'Browser error';}
  finally{clearTimeout(timer);pc?.close();}
}
async function checkRelay(){
  $('test-turn').disabled=$('apply').disabled=$('mode').disabled=true;
  $('turn-result').textContent='Testing this browser’s connection…';
  for(const p of protocols) indicator('browser',p,'Testing…');
  try{
    const config=await request('turn-test');
    const results=await Promise.all(protocols.map(async p=>{
      const server=config?.iceServers.find(s=>s.urls.endsWith('transport='+p));
      const value=config?await allocation(server):'Config unavailable';
      indicator('browser',p,value);
      return value==='Healthy';
    }));
    $('turn-result').textContent=(results.every(Boolean)?'Both transports allocated a relay.':results.some(Boolean)?'One transport failed. Compare with the server check.':'Neither transport allocated a relay. Check the network and relay credentials.')+' '+new Date().toLocaleTimeString();
    return results.some(Boolean);
  }finally{
    $('test-turn').disabled=false;
    if(!applying){
      $('mode').disabled=false;
      $('mode').onchange();
    }
    refreshHealth();
  }
}
$('test-turn').onclick=checkRelay;
$('apply').onclick=async()=>{
  const mode=$('mode').value;
  applying=$('mode').disabled=$('apply').disabled=true;
  try{
    if(mode==='p2p'){
      $('mode-status').textContent='Testing TURN from this browser…';
      if(!await checkRelay()){
        $('mode-status').textContent='TURN allocation failed. Check the relay and firewall. Mode unchanged.';
        return;
      }
    }
    const result=await request('mode',{mode});
    if(result) showMode(result.mode,true);
    else $('mode-status').textContent='Refresh to check the active mode.';
  }catch{
    $('mode-status').textContent='Unable to test TURN in this browser. Mode unchanged.';
  }finally{
    applying=$('mode').disabled=false;
    $('mode').onchange();
  }
};
function showGeo(geo){
  if(!geo) return;
  const names=new Intl.DisplayNames(['en'],{type:'region'});
  const describe=entry=>[entry.country?names.of(entry.country)+' ('+entry.country+')':entry.reason,entry.family,entry.source].filter(Boolean).join(' · ');
  const date=t=>new Date(t).toISOString().slice(0,16).replace('T',' ')+' UTC';
  $('geo-current').textContent='Your connection · '+describe(geo.current);
  $('geo-db').textContent='IP Location DB · user-country · Built '+date(geo.build)+' · '+geo.state;
  $('geo-update').textContent=geo.nextCheck?
    (geo.lastCheck?'Last check this session · '+date(geo.lastCheck)+' · ':'')+'Monthly updates · Next check from '+date(geo.nextCheck):
    'Automatic updates run on the deployment server.';
  $('geo-result').textContent=geo.test?'Test result · '+describe(geo.test):'';
}
async function checkGeo(ip){
  const seq=version;
  $('geo-result').textContent='Checking…';
  const geo=await request('country-check',{ip});
  if(seq!==version || $('dashboard').hidden) return;
  if(geo) showGeo(geo);
  else $('geo-result').textContent='Could not complete lookup.';
}
$('geo-refresh').onclick=()=>checkGeo('');
$('geo-form').onsubmit=event=>{
  event.preventDefault();
  const ip=$('geo-ip').value;
  $('geo-ip').value='';
  checkGeo(ip);
};
async function load(){
  const seq=++version;
  const result=await request('reports',{filter:$('filter').value,page});
  if(!result || seq!==version) return;
  if(moderationPage)return signedIn(true);
  displayRouting(result.routing);
  displayQuality(result.videoQuality);
  displayConnections(result.connections);
  signedIn(true);
  if(!timeoutEdited) $('idle-minutes').value=result.idleMinutes;
  request('affiliates').then(displayOffers);
  refreshTopics();
  $('mail-status').textContent=result.recoveryConfigured?'Password recovery · SMTP configured':'Password recovery · SMTP setup required';
  displayFilters(result.filters);
  if(!animation.disabled && saveAnimation.disabled) animation.value=savedAnimation=result.splash;
  showGeo(result.geo);
  displayTranslation(result.translation);
  if(!applying && !$('mode').disabled) showMode(result.mode,result.turn);
  refreshHealth();
  if(page && !result.rows.length){page--;return load();}
  $('rows').replaceChildren(...result.rows.slice(0,25).map(card));
  $('empty').hidden=!!result.rows.length;
  $('page').textContent='Page '+(page+1);
  $('prev').disabled=!page;
  $('next').disabled=result.rows.length<=25;
}
$('login').onsubmit=async e=>{
  e.preventDefault();
  const password=$('password').value;
  $('password').value='';
  if(await request('login',{email:$('email').value,password})) load();
};
let timeoutEdited=false;
$('idle-minutes').oninput=()=>{
  timeoutEdited=true;
  $('idle-result').textContent='';
};
$('session-timeout').onsubmit=async event=>{
  event.preventDefault();
  const field=$('idle-minutes');
  const minutes=field.valueAsNumber;
  $('save-timeout').disabled=field.disabled=true;
  $('idle-result').textContent='';
  const result=await request('session-timeout',{minutes});
  $('save-timeout').disabled=field.disabled=false;
  if(!result) return;
  timeoutEdited=false;
  $('idle-result').textContent='Saved. You’ll be signed out after '+result.minutes+' minute'+(result.minutes===1?'':'s')+' of inactivity.';
};
$('save-google').onclick=async()=>{
  const id=$('google-client').value.trim();
  if(!/^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(id)){
    $('google-status').textContent='Enter a valid public Web client ID.';return;
  }
  if(!confirm('Use this Web client ID for Google sign-in?')) return;
  const result=await request('google-client',{id});
  $('google-status').textContent=result?'Saved. Reload the site to test sign-in.':'Could not save the client ID.';
};
$('logout').onclick=async()=>{if(await request('logout')) signedIn(false);};
$('filter').onchange=()=>{page=0;load();};
$('prev').onclick=()=>{page--;load();};
$('next').onclick=()=>{page++;load();};
$('refresh').onclick=load;
let resetToken=location.hash.match(/^#reset=([a-f0-9]{64})$/)?.[1];
if(location.hash) history.replaceState(null,'',location.pathname);
function success(message){
  $('status').className='success';
  $('status').textContent=message;
}
function showForm(id){
  $('status').textContent='';
  for(const name of ['account','dashboard','login','update','recovery']) $(name).hidden=name!==id;
  $('current-label').hidden=$('current').disabled=!!resetToken;
  $(id).querySelector('input:enabled').focus();
}
$('forgot').onclick=()=>{
  $('password').value='';
  $('recovery-email').value=$('email').value;
  showForm('recovery');
};
$('change').onclick=()=>showForm('update');
for(const button of document.querySelectorAll('#recovery .back,#update .back')){
  button.onclick=()=>{
    resetToken=null;
    $('update').reset();
    load();
  };
}
$('recovery').onsubmit=async event=>{
  event.preventDefault();
  const email=$('recovery-email').value;
  if(await request('forgot',{email})){
    $('email').value=email;
    signedIn(false);
    success('If that address matches the admin account, check your inbox for a reset link.');
  }
};
$('update').onsubmit=async event=>{
  event.preventDefault();
  const newPassword=$('new-password').value;
  if(newPassword!==$('confirm').value){
    $('status').className='';
    $('status').textContent='Passwords do not match.';
    return;
  }
  const ok=resetToken?await request('reset',{token:resetToken,newPassword}):
    await request('change',{password:$('current').value,newPassword});
  if(ok){
    resetToken=null;
    $('update').reset();
    signedIn(false);
    success('Password updated. Sign in with your new password.');
  }
};
if(resetToken) showForm('update');
else load();
// A link pasted into an already open admin page only changes the fragment.
window.addEventListener('hashchange',()=>{
  if(/^#reset=[a-f0-9]{64}$/.test(location.hash)) location.reload();
});

function displayTranslation(data,reset=true){
  if(!data) return;
  const names=new Intl.DisplayNames(['en'],{type:'language'});
  const health=!data.configured?'Set LIBRETRANSLATE_URL on the server to connect.':
    !data.checkedAt?'Ready to test.':(data.healthy?'Test passed':'Test failed')+' · '+new Date(data.checkedAt).toLocaleString()+
    (data.available.length?' · Available: '+data.available.map(c=>names.of(c)).join(', '):'');
  $('translation-health').textContent=(data.enabled?'On':'Off')+' · '+health;
  const warn=data.stale || data.healthy===false || data.probeMs>=2000 ||
    (data.healthy && data.targets.some(c=>!data.available.includes(c)));
  $('translation-health').dataset.warn=!!warn;
  if(data.checkedAt) $('translation-health').textContent+=' · '+data.probeMs+' ms'+
    (data.stale?' · Check overdue':data.probeMs>=2000?' · Slow':'')+
    (data.healthy && data.targets.some(c=>!data.available.includes(c))?' · Some selected languages unavailable':'');
  const date=t=>t?new Date(t).toLocaleString():'None';
  $('translation-events').textContent='Last failure · '+date(data.lastFailure)+' / Last slow request · '+date(data.lastSlow);
  const metrics=[
    ['In progress',data.active+' / '+data.concurrency],['Waiting',data.waiting+' / 12'],
    ['Last 60 seconds',data.used+' / '+data.rpm],['Provider requests',data.requests],
    ['Cache hits',data.hits],['Same language',data.bypassed],['Duplicates combined',data.merged],
    ['Queued',data.queued],['Queue expired',data.expired],['Limited',data.limited],
    ['Failed',data.failed],['Cancelled',data.cancelled],['Mean time',data.averageMs+' ms'],
    ['P95 · last 100',data.p95===null?'—':data.p95+' ms']
  ];
  $('translation-stats').replaceChildren(...metrics.map(([label,value])=>{
    const tile=document.createElement('div'),number=document.createElement('strong');
    number.textContent=value;
    tile.append(label,number);
    return tile;
  }));
  $('test-translation').disabled=!data.configured;
  $('translation-enabled').disabled=!data.configured;
  if(!reset) return;
  $('translation-enabled').checked=data.enabled;
  $('translation-rpm').value=data.rpm;
  $('translation-concurrency').value=data.concurrency;
  $('translation-targets').replaceChildren(...data.core.map(code=>{
    const label=document.createElement('label'),input=document.createElement('input');
    input.type='checkbox';
    input.value=code;
    input.checked=data.targets.includes(code);
    label.append(input,names.of(code));
    return label;
  }));
}
async function updateTranslation(test){
  const status=$('translation-result');
  const targets=[...document.querySelectorAll('#translation-targets input:checked')].map(i=>i.value);
  const rpm=Number($('translation-rpm').value);
  const concurrency=Number($('translation-concurrency').value);
  if(!test && (!Number.isInteger(concurrency) || concurrency<1 || concurrency>6)){
    status.textContent='Choose 1 to 6 simultaneous requests.';
    return;
  }
  if(!test && (!targets.length || !Number.isInteger(rpm) || rpm<1 || rpm>600)){
    status.textContent='Choose at least one language and a whole number from 1 to 600 requests per minute.';
    return;
  }
  $('save-translation').disabled=$('test-translation').disabled=true;
  status.textContent=test?'Testing with a sample sentence…':'Saving…';
  const data=await request(test?'translation-test':'translation',{targets,rpm,concurrency,enabled:$('translation-enabled').checked});
  $('save-translation').disabled=$('test-translation').disabled=false;
  if(!data){status.textContent='Refresh to check the current settings.';return}
  displayTranslation(data,!test);
  status.textContent=test?(data.healthy?'Translation verified. Settings unchanged.':'Check the service, key and installed models.'):
    data.saved?'Translation settings saved.':'Settings unchanged. Check the service and select only available languages.';
}
$('test-translation').onclick=()=>updateTranslation(true);
$('save-translation').onclick=()=>updateTranslation(false);

setInterval(async()=>{
  if(document.hidden || $('dashboard').hidden || $('save-translation').disabled) return;
  try{
    const res=await fetch('/admin/api/translation-status',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    if(res.status===401) return signedIn(false);
    if(!res.ok) throw Error();
    const data=await res.json();
    if(!$('save-translation').disabled && !$('dashboard').hidden) displayTranslation(data,false);
  }catch{
    $('translation-health').textContent='Live stats unavailable. Retrying in 15 seconds.';
    $('translation-health').dataset.warn=true;
  }
},15000);

let engagementDays=[],engagementTime;
function displayEngagement({at,online,waiting,active,connecting,days}){
  const live=$('live-stamp');
  live.classList.remove('stale');
  live.textContent='Updated '+new Date(at).toLocaleTimeString()+' · Every 15s';
  tiles('live-counts',[['Online',online],['Searching',waiting],['Connecting',connecting],['Live chats',active]]);
  const picker=$('activity-day'),selected=picker.value;
  engagementDays=days;
  engagementTime=at;
  const newest=days.at(-1).day;
  const format=day=>new Date(day*86400000).toLocaleDateString(undefined,{month:'short',day:'numeric',timeZone:'UTC'});
  if(picker.dataset.latest!==String(newest)){
    picker.dataset.latest=String(newest);
    picker.replaceChildren(...days.slice().reverse().map(row=>
      new Option(row.day===newest?'Today · UTC':format(row.day)+' · UTC',row.day===newest?'today':String(row.day))));
    if(days.some(row=>String(row.day)===selected)) picker.value=selected;
  }
  const max=Math.max(...days.map(row=>row.visitors),1);
  const history=activityTable(['Day','Visitors','Started','Connected'],days.slice().reverse().map(row=>
    [format(row.day),row.visitors,row.started,row.connected]));
  for(const row of history.tBodies[0].rows) row.cells[1].style.setProperty('--share',Number(row.cells[1].textContent)*100/max+'%');
  $('engagement-history').replaceChildren(history);
  showActivityDay();
}
function tiles(id,items){
  $(id).replaceChildren(...items.map(([label,value,note])=>{
    const tile=element('div',label);
    tile.append(element('strong',value.toLocaleString()));
    if(note) tile.append(element('small',note));
    return tile;
  }));
}
function activityTable(labels,rows){
  const table=document.createElement('table');
  const head=table.createTHead().insertRow();
  for(const label of labels) head.append(element('th',label));
  const body=table.createTBody();
  for(const values of rows){
    const tr=body.insertRow();
    for(const value of values) tr.insertCell().textContent=value;
  }
  return table;
}
function showActivityDay(){
  const row=engagementDays.find(d=>String(d.day)===$('activity-day').value) || engagementDays.at(-1);
  if(!row) return;
  const previous=engagementDays.find(d=>d.day===row.day-1);
  const count=(n,label)=>n+' '+label+(n===1?'':'s');
  const percent=(n,total)=>total?(100*n/total).toFixed(1)+'%':'—';
  function average(ms,n){
    if(!n) return '—';
    const seconds=ms/n/1000;
    if(seconds<60) return seconds.toFixed(1)+'s';
    const rounded=Math.round(seconds);
    return Math.floor(rounded/60)+'m '+rounded%60+'s';
  }
  tiles('visitor-flow',[
    ['Visitors',row.visitors,'Distinct browsers'],
    ['Started searching',row.started,percent(row.started,row.visitors)+' of visitors'],
    ['Connected',row.connected,percent(row.connected,row.started)+' of starters']
  ]);
  tiles('engagement-stats',[
    ['Peak online',row.peak,'Browsers'],
    ['Next-day return',percent(row.returned,previous?.visitors),previous?row.returned+' of '+count(previous.visitors,'prior visitor'):'No prior day'],
    ['Avg. wait',average(row.waitMs,row.matched),row.matched+(row.matched===1?' matched search':' matched searches')],
    ['Abandoned',percent(row.abandoned,row.matched+row.abandoned),row.abandoned+' of '+(row.matched+row.abandoned)+' searches'],
    ['Avg. chat',average(row.chatMs,row.chats),count(row.chats,'completed chat')],
    ['Skip rate',percent(row.skips,row.finished),row.skips+' of '+count(row.finished,'ended pair')],
    ['Quick skips',row.quick,'Under 10 seconds'],
    ['Total chat time',row.chatMs<60000?Math.round(row.chatMs/1000)+'s':Math.round(row.chatMs/60000).toLocaleString()+' min','Completed chats']
  ]);
  const peak=$('peak-info');
  const label='Peak browsers online by hour · UTC';
  peak.textContent=label;
  const chart=$('hourly-peak');
  const hours=row.day===engagementDays.at(-1).day?new Date(engagementTime).getUTCHours()+1:24;
  row.hourly.forEach((n,hour)=>{
    const bar=chart.children[hour]||element('span','');
    const title=String(hour).padStart(2,'0')+':00 UTC · '+n+' online at peak';
    bar.setAttribute('role','img');
    bar.setAttribute('aria-label',title);
    bar.tabIndex=hour<hours?0:-1;
    bar.style.height=n?100*n/row.peak+'%':'2px';
    bar.style.backgroundColor=n?'':'#ddd9ed';
    bar.style.visibility=hour<hours?'visible':'hidden';
    bar.onpointerenter=bar.onfocus=()=>peak.textContent=title;
    bar.onpointerleave=bar.onblur=()=>peak.textContent=label;
    if(!bar.parentNode) chart.append(bar);
  });
  $('audience').replaceChildren(...['country','device'].map(key=>{
    const rows=Object.entries(row[key]).sort((a,b)=>b[1].ms-a[1].ms).map(([label,item])=>[
      key==='country' && /^[A-Z]{2}$/.test(label)?regions.of(label):label,
      item.chats,average(item.ms,item.chats),item.ms>0 && item.ms<3000?'<0.1':(item.ms/60000).toFixed(1)]);
    return activityTable([key==='country'?'Country':'Device','Entries','Avg.','Min.'],rows);
  }));
  if(!row.chats) $('audience').replaceChildren(element('small','No completed chats for this day.'));
}
$('activity-day').onchange=showActivityDay;
let pairRequest;
function peerDevice(peer){
  const line=element('div',[peer.device,peer.browser,peer.os].map(value=>value||'Unknown').join(' · '));
  line.className='peer-device';
  return line;
}
const upgradeLabels={idle:'No checks yet',checking:'Checking Direct',waiting:'Awaiting peer confirmation',
  timeout:'Check timed out',failed:'Negotiation failed',media:'Media unavailable',cancelled:'Check cancelled',
  noCandidates:'No direct candidates',upgraded:'Direct upgrade completed'};
function renderPairs(pairs){
  $('pair-stamp').textContent='Updated '+new Date().toLocaleTimeString();
  const unit=(n,suffix)=>n==null?'—':n+suffix;
  const sfu=pairs.flatMap(pair=>pair.peers.filter(p=>p.sfu));
  const summary=$('sfu-summary');
  summary.hidden=!sfu.length;
  if(sfu.length){
    const paths=sfu.flatMap(p=>[p.up,p.down]).filter(Boolean);
    const sum=key=>sfu.reduce((n,p)=>n+(p[key]??0),0);
    const bandwidth=key=>sfu.every(p=>p[key]!=null)?sum(key)+' kbps':'—';
    const layers=sfu.map(p=>p.sfu.layer);
    const counts=[0,1,2].map(i=>layers.filter(l=>l===i).length);
    const freezes=sfu.filter(p=>p.freezes!=null);
    summary.textContent='SFU · '+sfu.length+' participants · Worker CPU '+unit(sfu[0].sfu.cpu,'%')+
      ' · Media in '+bandwidth('tx')+' / out '+bandwidth('rx')+
      ' · Legs UDP '+paths.filter(x=>x==='UDP').length+' / TCP '+paths.filter(x=>x==='TCP').length+
      ' / TURN '+paths.filter(x=>x.startsWith('TURN')).length+
      ' · Receiving L1 / L2 / L3 '+counts.join(' / ')+
      ' · Avg freezes '+(freezes.length?(sum('freezes')/freezes.length).toFixed(1):'—');
  }
  const cards=pairs.map(pair=>{
    const card=document.createElement('section');
    const header=element('header','#'+pair.id+' · '+(pair.mode==='p2p'?'P2P':'mediasoup'));
    header.append(element('span','Age '+pair.age+'s'));
    const grid=document.createElement('div');
    grid.className='peer-grid';
    pair.peers.forEach((peer,i)=>{
      const side=document.createElement('div');
      const path=peer.route==='turn'?'TURN':peer.route==='direct'?(pair.mode==='p2p'?'Direct':'To server'):peer.state;
      side.append(element('b',(i?'Peer B':'Peer A')+' · ID '+peer.id),
        element('span',' · '+path),peerDevice(peer),
        element('code','IP '+(peer.ip||'Unavailable')),
        element('code','RTT '+unit(peer.rtt,' ms')+' · Loss '+unit(peer.loss,'%')),
        element('code','RX '+unit(peer.rx,' kbps')+' · TX '+unit(peer.tx,' kbps')));
      if(peer.sfu){
        const s=peer.sfu;
        const layer=n=>n==null?'—':'L'+(n+1);
        const size=(w,h)=>w && h?w+'×'+h:'N/A';
        const fps=n=>n==null?'N/A':n+' fps';
        const network=peer.loss==null || peer.rtt==null?'N/A':
          peer.loss>=5 || peer.rtt>=450?'Poor':peer.loss>=2 || peer.rtt>=250?'Fair':'Good';
        const short=Math.min(peer.width,peer.height);
        const visual=!short || peer.fps==null?'N/A':peer.fps===0?'Stalled':
          short<360 || peer.fps<15?'Low':short>=640 && peer.fps>=25?'HD':'Standard';
        const rate=n=>n==null?'N/A':(n/1000).toFixed(2)+' Mbps';
        side.append(
          element('code','Network '+network+' · Video '+visual),
          element('code','Send '+(peer.up||s.sendProtocol||'—')+' · Receive '+(peer.down||s.recvProtocol||'—')),
          element('code',(peer.codec||'Video')+' TX '+unit(peer.videoKbps,' kbps')+' · '+(s.sending>1?s.sending+' layers':s.sending?'Single stream':'Starting')),
          element('code','Est. up '+rate(peer.upload)+' · Down '+rate(peer.download)),
          element('code','Profile '+s.profile+' · Target '+(({480:'640×480',720:'1280×720',360:'640×360'})[peer.target]||'N/A')),
          element('code','Camera '+size(peer.captureW,peer.captureH)+' · '+fps(peer.captureFps)),
          element('code','TX '+size(peer.txW,peer.txH)+' · '+fps(peer.txFps)),
          element('code','RX '+size(peer.width,peer.height)+' · '+fps(peer.fps)),
          element('code','Active encodings '+(peer.sendingNow??'N/A')+' · Decoder '+(peer.decoder||'N/A')),
          element('code','Tab '+(peer.background==null?'N/A':peer.background?'hidden':'visible')+
            ' · Playback '+(peer.paused==null?'N/A':peer.paused?'paused':'running')),
          element('code','Encoder limit '+(peer.reason==='cpu'?'CPU':peer.reason||'N/A')),
          element('code',s.profile==='stable'?'Simulcast off · Stable Quality':'Simulcast fallback '+(peer.fallback||'N/A')),
          element('code',s.layers===1?'Single stream received':'Receiving '+layer(s.layer)+' of '+(s.layers||'—')+' · Ceiling '+layer(s.preferred)),
          element('code','Transport score '+unit(s.score,'/10')+' · Jitter '+unit(peer.jitter,' ms')),
          element('code','Freezes '+unit(peer.freezes,'')+' · Frozen '+unit(peer.frozen,' s')+' · Pauses '+unit(peer.pauses,'')),
          element('code','Dropped frames '+unit(peer.dropped,'')+' · ICE restarts '+s.restarts));
      }
      if(pair.mode==='p2p' && peer.initial){
        const first=peer.initial==='turn'?'TURN':'Direct';
        const relay=peer.route==='turn'?' · Relay transport '+(peer.protocol||'unreported'):'';
        side.append(
          element('code','First '+first+' · Changes '+peer.changes+relay),
          element('code','Direct candidates '+(peer.candidates??'—')+' · STUN mapped '+(peer.srflx??'—')),
          element('code','Video TX '+unit(peer.videoKbps,' kbps')+' · '+(peer.codec||'Codec unavailable')),
          element('code','Checks '+(peer.attempts??'—')+' · Upgrades '+(peer.successes??'—')),
          element('code',(upgradeLabels[peer.result]||'No result')+(peer.next==null?'':' · Next check in ~'+peer.next+'s')));
      }
      grid.append(side);
    });
    card.append(header,grid);
    return card;
  });
  $('peer-list').replaceChildren(...(cards.length?cards:[element('small','No active pairs.')]));
}
const waitLanguages=new Intl.DisplayNames(['en'],{type:'language'});
function renderWaiting(waiting){
  $('waiting-stamp').textContent=$('pair-stamp').textContent;
  const cards=waiting.map(peer=>{
    const card=document.createElement('section');
    const header=document.createElement('header');
    const age=peer.age<60?peer.age+'s':Math.floor(peer.age/60)+'m '+peer.age%60+'s';
    header.append(element('b','Peer ID '+peer.id),element('span','Searching '+age));
    const fields=document.createElement('dl');
    function field(label,value){
      fields.append(element('dt',label),element('dd',value));
    }
    function preference(codes,names,fallback){
      if(!codes.length) return 'Any';
      const suffix=!fallback?'only':peer.flexible?'now open to all':'then any';
      return codes.map(code=>names.of(code)).join(', ')+' · '+suffix;
    }
    field('Country',peer.country?regions.of(peer.country):'Hidden or unavailable');
    field('Gender',peer.gender||'Unspecified');
    field('Seeking',peer.seeking||'Anyone');
    field('Match countries',preference(peer.destinations,regions,peer.worldwide));
    field('Languages',preference(peer.languages,waitLanguages,peer.anyLanguage));
    field('Topics',peer.topics.length?peer.topics.join(', '):'Any');
    card.append(header,peerDevice(peer),element('code','IP '+(peer.ip||'Unavailable')),fields);
    return card;
  });
  $('waiting-list').replaceChildren(...(cards.length?cards:[element('small','No peers waiting.')]));
}
let blockVersion=0;
async function loadBlocks(message=''){
  const version=++blockVersion;
  const status=$('block-status'),list=$('block-list');
  list.replaceChildren();
  status.textContent='Loading blocks…';
  const rows=await request('blocks');
  if(version!==blockVersion || !authenticated) return;
  if(!rows){status.textContent='Could not load blocks. Refresh to retry.';return;}
  status.textContent=message;
  if(!rows.length) list.append(element('small','No active partner blocks.'));
  for(const {id,expires,browsers} of rows){
    const card=document.createElement('article'),info=document.createElement('div');
    const names=browsers.map(({label})=>label).join(' ↔ ');
    info.append(element('b',names));
    for(const {label,peers} of browsers){
      const devices=peers.map(p=>'Peer ID '+p.id+' · '+[p.device,p.browser,p.os].join(' · '));
      info.append(element('small',label+' · '+(devices.join(' / ')||'Offline')));
    }
    info.append(element('small','Blocked '+new Date(expires-86400000).toLocaleString()+
      ' · Expires '+new Date(expires).toLocaleString()));
    const button=element('button','Unblock pair');
    button.onclick=async()=>{
      if(!confirm('Unblock '+names+'? These browsers may match again immediately.')) return;
      button.disabled=true;
      const result=await request('unblock',{id,expires});
      if(!authenticated || version!==blockVersion) return;
      if(!result){status.textContent='Could not verify removal. Refresh blocks to check.';return;}
      refreshPairs();
      await loadBlocks(result.removed?'Pair unblocked.':'Block expired, changed or already removed.');
    };
    card.append(info,button);
    list.append(card);
  }
}
$('partner-blocks').ontoggle=()=>{if($('partner-blocks').open && authenticated) loadBlocks();};
$('refresh-blocks').onclick=()=>loadBlocks();

async function refreshPairs(){
  pairRequest?.abort();
  if(!authenticated || document.hidden){
    $('waiting-list').replaceChildren();
    $('waiting-stamp').textContent='';
    $('sfu-summary').hidden=true;
    $('peer-list').replaceChildren();
    $('pair-stamp').textContent='';
    return;
  }
  const controller=pairRequest=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),4500);
  try{
    const res=await fetch('/admin/api/paired-peers',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({includeWaiting:true}),signal:controller.signal});
    if(controller.signal.aborted) return;
    if(res.status===401) return signedIn(false);
    if(!res.ok) throw Error();
    const {pairs,waiting}=await res.json();
    if(!controller.signal.aborted){
      renderPairs(pairs);
      renderWaiting(waiting);
    }
  }catch{
    if(controller===pairRequest && authenticated && !document.hidden){
      $('waiting-list').replaceChildren(element('small','Could not refresh queue. Retrying…'));
      $('waiting-stamp').textContent='';
      $('sfu-summary').hidden=true;
      $('peer-list').replaceChildren(element('small','Could not refresh pairs. Retrying…'));
      $('pair-stamp').textContent='';
    }
  }finally{clearTimeout(timeout)}
}
document.addEventListener('visibilitychange',refreshPairs);
setInterval(refreshPairs,5000);

function displayConnections({since,active,p2p:p,mediasoup:s,engagement,intervals,relay,capacity}){
  if(engagement) displayEngagement(engagement);
  const ratio=(a,b)=>b?(a*100/b).toFixed(1)+'%':'—';
  const rate=(bytes,ms)=>ms?Math.round(bytes*8/ms).toLocaleString()+' kbps':'—';
  const volume=n=>n>=1e9?(n/1e9).toFixed(2)+' GB':n>=1e6?(n/1e6).toFixed(2)+' MB':Math.round(n/1000)+' kB';
  const bytes=p.bytes+s.bytes,ms=p.ms+s.ms;
  const connected=p.connected+s.connected,turn=p.turn+s.turn,failed=p.failed+s.failed;
  const eligible=p.connected+p.failed;
  $('connection-time').textContent='Since '+new Date(since).toLocaleDateString()+' · '+active+' active · Updates every 15s';
  const metrics=[
    ['Direct-only P2P',ratio(p.direct,eligible),p.direct+' of '+eligible+' P2P outcomes'],
    ['Ever used TURN',ratio(turn,connected),turn+' of '+connected+' connected'],
    ['Setup failures',String(failed),p.failed+' P2P · '+s.failed+' mediasoup'],
    ['Dropped calls',String(p.dropped+s.dropped),'After connection'],
    ['Avg. bitrate',rate(bytes,ms),'Per sender'],
    ['Est. egress saved',ms?volume(p.saved):'—',ratio(p.saved,bytes)+' of sampled traffic']
  ];
  $('connection-stats').replaceChildren(...metrics.map(([label,value,detail])=>{
    const tile=element('div',label);
    tile.append(element('strong',value),element('small',detail));
    return tile;
  }));
  if(intervals){
    const {direct,turn:relayed,unknown}=intervals;
    const time=b=>b.ms<60000?Math.round(b.ms/1000)+'s':(b.ms/60000).toFixed(1)+' min';
    const label=(name,b)=>name+' '+time(b)+' / '+volume(b.bytes);
    $('route-time').textContent='P2P sender time and traffic since '+new Date(intervals.since).toLocaleDateString()+
      ' · '+[label('Direct',direct),label('TURN',relayed),label('Unclassified',unknown)].join(' · ');
  }
  if(relay){
    const load=capacity?relay.kbps/(10*capacity):0;
    $('relay-load').classList.toggle('high',load>=80);
    $('relay-load').textContent=(load>=80?'High estimated usage · ':'')+'Active TURN calls '+relay.calls+
      ' · Estimated media '+(relay.kbps/1000).toFixed(2)+' Mbps'+
      (capacity?' · '+load.toFixed(1)+'% of '+capacity+' Mbps budget':'')+
      (relay.missing?' · Incomplete samples for '+relay.missing+' peers':'');
  }
  $('connection-breakdown').textContent='TURN by mode · '+p.turn+' P2P / '+s.turn+' mediasoup · '+
    (p.unknown+s.unknown)+' unclassified routes · '+(p.endedEarly+s.endedEarly)+' early exits · '+(p.attempts+s.attempts)+' matches';
}
setInterval(async()=>{
  if(document.hidden || $('dashboard').hidden) return;
  try{
    const res=await fetch('/admin/api/connections',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    if(res.status===401) return signedIn(false);
    if(!res.ok) throw Error();
    const data=await res.json();
    if(!$('dashboard').hidden) displayConnections(data);
  }catch{
    $('live-stamp').classList.add('stale');
    $('live-stamp').textContent='Refresh failed · Showing last update';
    $('connection-time').textContent='Refresh failed. Retrying in 15 seconds.';
  }
},15000);

const editor=$('offer-editor'),fileInput=$('offer-file');
let editingId=0,iconData,iconJob=0;
function closeEditor(){
  iconJob++;
  editor.hidden=true;
  editor.reset();
  editingId=0;
  iconData=undefined;
  $('offer-icon').removeAttribute('src');
  $('offer-status').textContent='';
  $('save-offer').disabled=false;
}
function previewIcon(src){
  $('offer-icon').hidden=$('clear-icon').hidden=!src;
  if(src) $('offer-icon').src=src;
  else $('offer-icon').removeAttribute('src');
}
function editOffer(row={}){
  closeEditor();
  editingId=row.id||0;
  $('offer-label').value=row.label||'';
  $('offer-url').value=row.url||'';
  $('offer-live').checked=row.enabled??true;
  $('offer-label').oninput();
  previewIcon(row.image);
  editor.hidden=false;
  $('offer-label').focus();
}
$('offer-label').oninput=()=>$('offer-name').textContent=$('offer-label').value||'Button preview';
$('new-offer').onclick=()=>editOffer();
$('cancel-offer').onclick=closeEditor;
$('clear-icon').onclick=()=>{
  iconJob++;
  fileInput.value='';
  iconData=null;
  previewIcon(null);
  $('save-offer').disabled=false;
  $('offer-status').textContent='';
};
fileInput.onchange=async()=>{
  const file=fileInput.files[0];
  if(!file) return;
  const job=++iconJob;
  $('save-offer').disabled=true;
  $('offer-status').textContent='';
  try{
    if(file.size>5*1024**2 || !['image/png','image/jpeg','image/webp'].includes(file.type)) throw Error();
    const bitmap=await createImageBitmap(file);
    try{
      if(job!==iconJob) return;
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=128;
      const factor=128/Math.max(bitmap.width,bitmap.height);
      const w=bitmap.width*factor,h=bitmap.height*factor;
      canvas.getContext('2d').drawImage(bitmap,(128-w)/2,(128-h)/2,w,h);
      iconData=canvas.toDataURL('image/png');
      previewIcon(iconData);
    }finally{bitmap.close()}
  }catch{
    if(job===iconJob){
      fileInput.value='';
      $('offer-status').textContent='Choose a valid PNG, JPEG or WebP up to 5 MB.';
    }
  }finally{if(job===iconJob) $('save-offer').disabled=false}
};
function showOfferTotals(node,{impressions,clicks}){
  const ctr=impressions?(100*clicks/impressions).toFixed(2)+'%':'—';
  const values=[['Impressions',impressions.toLocaleString()],['Clicks',clicks.toLocaleString()],['CTR',ctr]];
  node.replaceChildren(...values.map(([label,value])=>{
    const cell=element('div',label);
    cell.append(element('strong',value));
    return cell;
  }));
}
let dailyReport;
const picker=$('daily-button');
function clearDaily(){
  dailyReport=null;
  $('daily').hidden=true;
  $('daily-bars').replaceChildren();
}
function setDaily(rows,period){
  const options=[new Option('All buttons',''),...rows.map(row=>new Option(row.label+' · #'+row.id,String(row.id)))];
  if(options.some((option,i)=>option.text!==picker.options[i]?.text || option.value!==picker.options[i]?.value) ||
     options.length!==picker.length){
    const selected=picker.value;
    picker.replaceChildren(...options);
    picker.value=rows.some(row=>String(row.id)===selected)?selected:'';
  }
  dailyReport={rows,period};
  $('daily').hidden=!rows.length;
  renderDaily();
}
function selectedRows(){
  return dailyReport.rows.filter(row=>!picker.value || picker.value===String(row.id));
}
function series(rows){
  const {start,end}=dailyReport.period;
  const days=new Map();
  let impressions=0,clicks=0;
  for(const row of rows){
    impressions+=row.impressions;
    clicks+=row.clicks;
    for(const [date,counts] of Object.entries(row.days)){
      const day=days.get(date)||{impressions:0,clicks:0};
      day.impressions+=counts.impressions;
      day.clicks+=counts.clicks;
      days.set(date,day);
      impressions-=counts.impressions;
      clicks-=counts.clicks;
    }
  }
  const iso=new Intl.DateTimeFormat('sv-SE',{timeZone:dailyReport.period.zone});
  const first=start===undefined?[...days.keys()].sort()[0]:iso.format(start*60000);
  const last=end===undefined?iso.format(new Date()):iso.format(end*60000-1);
  // Iterate ISO calendar dates independently of 23- and 25-hour days.
  const result=[];
  for(let t=Date.parse(first);t<=Date.parse(last);t+=86400000){
    const date=new Date(t).toISOString().slice(0,10);
    result.push({date,...(days.get(date)||{impressions:0,clicks:0})});
  }
  if(impressions || clicks) result.push({date:'Undated',impressions,clicks});
  return result;
}
const rate=day=>day.impressions?day.clicks*100/day.impressions:null;
const breakdown=$('breakdown'),rank=$('rank');
const groupLabels={date:'Date',device:'Device type',country:'Country'};
const regions=new Intl.DisplayNames(['en'],{type:'region'});
function grouped(rows){
  const dimension=breakdown.value;
  if(dimension==='date') return series(rows);
  const groups=new Map();
  let impressions=0,clicks=0;
  for(const row of rows){
    impressions+=row.impressions;
    clicks+=row.clicks;
    for(const item of row[dimension]){
      const key=item.category;
      if(!groups.has(key)){
        const label=dimension==='country' && key!=='Unknown'?regions.of(key):key;
        groups.set(key,{label,impressions:0,clicks:0});
      }
      const group=groups.get(key);
      group.impressions+=item.impressions;
      group.clicks+=item.clicks;
      impressions-=item.impressions;
      clicks-=item.clicks;
    }
  }
  const score=item=>rank.value==='ctr'?(rate(item)??-1):item[rank.value];
  const result=[...groups.values()].sort((a,b)=>score(b)-score(a)||b.impressions-a.impressions||a.label.localeCompare(b.label));
  if(impressions || clicks) result.push({label:'Unattributed',impressions,clicks,legacy:true});
  return result;
}
function renderDaily(){
  const byDate=breakdown.value==='date';
  rank.hidden=$('rank-label').hidden=byDate;
  $('group-name').textContent=groupLabels[breakdown.value];
  const data=grouped(selectedRows());
  if(byDate) data.reverse();
  const legacy=day=>day.date==='Undated'||day.legacy;
  const max=[0,0,100];
  const metrics=day=>[day.impressions,day.clicks,rate(day)];
  for(const day of data) if(!legacy(day)) metrics(day).forEach((n,i)=>max[i]=Math.max(n,max[i]));
  const bars=data.map(day=>{
    const tr=document.createElement('tr'),heading=element('th',day.date??day.label);
    heading.scope='row';
    tr.append(heading);
    metrics(day).forEach((n,i)=>{
      const cell=document.createElement('td');
      cell.style.setProperty('--value',legacy(day)?'0%':100*n/(max[i]||1)+'%');
      cell.append(element('span',n===null?'—':i===2?n.toFixed(2)+'%':n.toLocaleString()));
      tr.append(cell);
    });
    return tr;
  });
  $('daily-bars').replaceChildren(...bars);
  $('daily-scroll').hidden=!data.length;
  $('daily-export').disabled=!data.length;
  $('daily-note').textContent=data.length?
    'Each column has its own scale. '+(picker.value?'CSV includes this button.':'CSV lists each button separately.')+
    (data[0].date==='Undated'?' Undated counts predate daily tracking.':'')+
    (data.some(item=>item.legacy)?' Unattributed counts predate this breakdown.':'')+
    (byDate?'':breakdown.value==='country'?' Countries are approximate. Unknown includes hidden locations.':' Device types are estimated from browser information.'):'No activity recorded yet.';
}
picker.onchange=breakdown.onchange=rank.onchange=()=>{$('daily-scroll').scrollTop=0;renderDaily()};
$('daily-export').onclick=()=>{
  const lines=[[groupLabels[breakdown.value],'Time zone','Button ID','Button','Impressions','Clicks','CTR (%)']];
  for(const row of selectedRows()){
    // Treat spreadsheet formulas as text even when a label starts with whitespace.
    const label=/^[\s\u0000-\u001f]*[=+@\-]/.test(row.label)?"'"+row.label:row.label;
    for(const day of grouped([row])){
      lines.push([day.date??day.label,dailyReport.period.zone,row.id,label,day.impressions,day.clicks,rate(day)?.toFixed(2)??'']);
    }
  }
  const csv=lines.map(line=>line.map(value=>'"'+String(value).replaceAll('"','""')+'"').join(',')).join('\r\n');
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob(['\ufeff',csv,'\r\n'],{type:'text/csv;charset=utf-8'}));
  link.download='affiliate-'+breakdown.value+'-'+(picker.value||'all')+'-'+$('offer-range').value+'.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
};
let totalsRequest=0;
function offerPeriod(){
  const range=$('offer-range').value;
  if(range==='all'){
    $('offer-period').textContent='Daily history starts at first recorded activity · '+Intl.DateTimeFormat().resolvedOptions().timeZone;
    return {};
  }
  const now=new Date();
  const midnight=offset=>new Date(now.getFullYear(),now.getMonth(),now.getDate()+offset);
  const yesterday=range==='yesterday';
  const days=Number(range)||1;
  const start=midnight(yesterday?-1:1-days),end=midnight(yesterday?0:1);
  const format=new Intl.DateTimeFormat(undefined,{dateStyle:'medium'});
  $('offer-period').textContent=format.formatRange(start,new Date(end-1))+
    ' · '+format.resolvedOptions().timeZone;
  return {start:start.getTime()/60000,end:end.getTime()/60000};
}
async function refreshOfferTotals(clear=false){
  const seq=++totalsRequest,period={...offerPeriod(),daily:true,zone:Intl.DateTimeFormat().resolvedOptions().timeZone};
  if(clear){clearDaily();$('daily-scroll').scrollTop=0}
  const cells=$('offer-rows').querySelectorAll('.offer-totals');
  if(clear) for(const node of cells) node.textContent='Loading…';
  $('offer-sync').textContent='';
  if(!cells.length || $('dashboard').hidden) return;
  try{
    const res=await fetch('/admin/api/affiliate-stats',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(period)});
    if(res.status===401) return signedIn(false);
    if(!res.ok) throw Error();
    const rows=await res.json();
    if(seq!==totalsRequest || $('dashboard').hidden) return;
    setDaily(rows,period);
    for(const row of rows){
      const node=$('offer-totals-'+row.id);
      if(node) showOfferTotals(node,row);
    }
  }catch{
    if(seq!==totalsRequest) return;
    clearDaily();
    if(clear) for(const node of cells) node.textContent='—';
    $('offer-sync').textContent='Counts unavailable. Retrying in 15 seconds.';
  }
}
$('offer-range').onchange=()=>refreshOfferTotals(true);
setInterval(()=>{if(!document.hidden && !$('dashboard').hidden) refreshOfferTotals()},15000);
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden && !$('dashboard').hidden) refreshOfferTotals();
});
function displayOffers(rows){
  if(!rows || $('dashboard').hidden) return;
  const list=$('offer-rows');
  list.replaceChildren();
  if(!rows.length) list.append(element('small','No affiliate buttons yet.'));
  for(const row of rows){
    const line=document.createElement('div'),label=element('span',row.label);
    if(row.image){
      const icon=new Image();
      icon.alt='';
      icon.src=row.image;
      line.append(icon);
    }
    label.append(element('small',(row.enabled?'Published':'Hidden')+' · '+new URL(row.url).hostname));
    const edit=element('button','Edit'),remove=element('button','Delete');
    edit.onclick=()=>editOffer(row);
    remove.className='danger';
    remove.onclick=async()=>{
      if(!confirm('Delete “'+row.label+'”?')) return;
      const next=await request('affiliate',{id:row.id,remove:true});
      if(next){
        if(editingId===row.id) closeEditor();
        displayOffers(next);
      }
    };
    const totals=document.createElement('div');
    totals.className='offer-totals';
    totals.id='offer-totals-'+row.id;
    if($('offer-range').value==='all') showOfferTotals(totals,row);
    line.append(label,edit,remove,totals);
    list.append(line);
  }
  refreshOfferTotals(true);
}
editor.onsubmit=async event=>{
  event.preventDefault();
  const label=$('offer-label').value.trim(),url=$('offer-url').value.trim();
  try{
    const target=new URL(url);
    if(!label || target.protocol!=='https:' || target.username || target.password) throw Error();
  }catch{
    $('offer-status').textContent='Enter button text and an HTTPS link without login details.';
    return;
  }
  $('save-offer').disabled=true;
  const rows=await request('affiliate',{id:editingId,label,url,image:iconData,enabled:$('offer-live').checked});
  $('save-offer').disabled=false;
  if(!rows){$('offer-status').textContent='Could not save. Check the fields and try again.';return}
  closeEditor();
  displayOffers(rows);
  $('offer-status').textContent='Button saved.';
};

$('personal-cap').oninput=()=>{
  personalEdited=true;
  $('personal-result').textContent='';
};
$('personal-cap-form').onsubmit=async e=>{
  e.preventDefault();
  const input=$('personal-cap'),button=e.target.querySelector('button');
  input.disabled=button.disabled=true;
  try{await refreshTopics('personal',Number(input.value))}
  finally{input.disabled=button.disabled=false}
};
let pendingRules,previewId=0;
function resetImport(message=''){
  previewId++;
  pendingRules=null;
  $('apply-rules').hidden=true;
  $('rule-preview').textContent='';
  $('import-result').textContent=message;
}
$('rule-file').onchange=()=>resetImport();
$('preview-rules').onclick=async()=>{
  resetImport('Reading spreadsheet…');
  const id=previewId;
  try{
    const {preview}=await import('/topic-import.bundle.js');
    const result=await preview($('rule-file').files[0],topicData.rules);
    if(id!==previewId) return;
    const {add,remove}=result;
    if(!add.length && !remove.length) return resetImport('No changes needed.');
    pendingRules=result;
    $('import-result').textContent=add.length+' to add, '+remove.length+' to remove. Review before applying.';
    $('rule-preview').textContent=[...add.map(x=>'Add · '+x),...remove.map(x=>'Remove · '+x)].join('\n');
    $('apply-rules').hidden=false;
  }catch(error){if(id===previewId) resetImport(error.message)}
};
$('apply-rules').onclick=async()=>{
  if(!pendingRules) return;
  $('apply-rules').disabled=true;
  try{await refreshTopics('import',pendingRules)}
  finally{$('apply-rules').disabled=false}
};
$('export-rules').onclick=()=>{
  const csv=['Phrase,Action',...topicData.rules.map(rule=>'"'+rule+'",Add')].join('\r\n');
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
  link.download='topic-restrictions.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};

// Polling never renews the admin session.
const mod=$('moderation'),body17=$('mod-body'),modNote=$('mod-note');
let generation=0,lease,queueTimer;
function button17(label,click,cls=''){
  const b=element('button',label);
  b.className=cls;
  b.onclick=click;
  return b;
}
function releaseView(){
  generation++;
  clearTimeout(queueTimer);
  stopStream?.();
  stopStream=null;
  if(feedGrid){
    fetch('/admin/api/close-feeds',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({grid:feedGrid}),keepalive:true}).catch(()=>{});
    feedGrid=null;
  }
  if(lease){
    const {id,key}=lease;
    clearTimeout(lease.timer);
    lease=null;
    fetch('/admin/api/hide',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({id,key}),keepalive:true}).catch(()=>{});
  }
  body17.querySelector('img')?.remove();
  body17.querySelector('.screen + nav')?.remove();
}
function closeModeration(){
  releaseView();
  mod.hidden=true;
  document.querySelector('main').hidden=false;
  body17.replaceChildren();
  modNote.textContent='';
}
$('mod-close').onclick=()=>{location.assign('/admin')};
$('moderate').onclick=()=>{location.assign('/admin/moderation')};
for(const b of $('mod-tabs').children)b.onclick=()=>moderationTab(b.dataset.mode);
function resumeModeration(){
  if(!moderationPage||!authenticated||mod.hidden)return;
  if(document.hidden){
    releaseView();
    body17.replaceChildren();
  }else if(!body17.childElementCount){
    moderationTab($('mod-tabs').querySelector('[aria-pressed=true]')?.dataset.mode||'live-feeds');
  }
}
document.addEventListener('visibilitychange',resumeModeration);
window.addEventListener('pagehide',()=>{if(moderationPage){releaseView();body17.replaceChildren()}});
window.addEventListener('pageshow',e=>{if(e.persisted)resumeModeration()});
async function modRequest(action,data){
  try{
    const res=await fetch('/admin/api/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    if(res.status===401)signedIn(false);
    if(res.ok)return await res.json();
  }catch{}
  return null;
}
async function moderationTab(mode='live-queue',id,notice=''){
  releaseView();
  const seq=generation;
  body17.className='';
  body17.replaceChildren();
  modNote.textContent=notice||'Loading…';
  for(const b of $('mod-tabs').children)b.setAttribute('aria-pressed',b.dataset.mode===mode);
  if(mode==='live-feeds')return startFeeds(seq);
  const data=await modRequest(mode,{id});
  if(seq!==generation || mod.hidden)return;
  if(!data){modNote.textContent='Could not refresh. Try again.';return}
  const {rows}=data;
  if(mode==='live-queue'){
    modNote.textContent=notice||'Only active reported random chats can be viewed. Private calls are excluded.';
    const aside=document.createElement('aside');
    body17.append(aside);
    body17.className='split';
    if(!rows.length)aside.append(element('p','Queue clear'));
    for(const row of rows.sort((a,b)=>Number(b.live)-Number(a.live))){
      const b=button17(row.name,()=>review17(row,b));
      const reason=element('small',reasons[row.reason]||'Other violation');
      if(['underage','harassment'].includes(row.reason))reason.className='high';
      b.append(reason,element('small','#'+row.id+' · '+(row.live?'Live review available':'Report only')));
      aside.append(b);
    }
    queueTimer=setTimeout(()=>moderationTab(),8000);
    return;
  }
  if(mode==='restrictions'){
    modNote.textContent=notice||'Guest restrictions apply to this browser. Account restrictions follow the account.';
    if(!rows.length)body17.append(element('p','No active restrictions.'));
    for(const r of rows){
      const card=document.createElement('article'),info=element('b',r.name);
      info.append(element('small',r.scope+' · '+r.subject),element('small',r.until_ms?'Suspended until '+new Date(r.until_ms).toLocaleString():'Banned until lifted'));
      card.append(info,button17('Lift restriction',async()=>{
        if(!confirm('Restore matching for '+r.name+'?'))return;
        const ok=await modRequest('unban',{id:r.id});
        if(seq!==generation)return;
        moderationTab(mode,undefined,ok?'Restriction lifted.':'Refresh and try again.');
        if(ok)load();
      }));
      body17.append(card);
    }
    return;
  }
  modNote.textContent=(id?'User history · ':'')+'Latest 150 events · Local time';
  const filter=document.createElement('select');
  filter.setAttribute('aria-label','Filter audit log');
  for(const option of ['All','Access','Enforcement'])filter.add(new Option(option));
  const log=document.createElement('div');
  body17.append(filter,log);
  filter.onchange=()=>{
    log.replaceChildren();
    for(const r of rows){
      if(filter.value!=='All' && (filter.value==='Access')!==(r.action==='Viewer opened'))continue;
      const card=document.createElement('article'),info=element('b',r.action+' · '+r.subject);
      info.append(element('small',(r.report?'#'+r.report+' · '+reasons[r.reason]:'Live feeds')+' · '+r.actor+' · '+new Date(r.time).toLocaleString()));
      if(r.detail)info.append(element('small',r.detail));
      card.append(info);
      log.append(card);
    }
    if(!log.childElementCount)log.append(element('p','No matching events.'));
  };
  filter.onchange();
}
function review17(row,chosen){
  releaseView();
  const {id,name}=row;
  body17.className='split';
  body17.querySelector('section')?.remove();
  for(const b of body17.querySelectorAll('aside button'))b.classList.toggle('chosen',b===chosen);
  const panel=document.createElement('section'),screen=document.createElement('div'),info=document.createElement('article');
  body17.append(panel);
  const head=document.createElement('nav'),actions=document.createElement('div');
  actions.className='actions';
  head.append(element('b','Video viewer · '+name),button17('Queue',()=>moderationTab()));
  screen.className='screen';
  const summary=element('b',reasons[row.reason]);
  summary.append(element('small','#'+id+' · '+row.scope+' · '+row.warnings+' prior warnings'),element('small',new Date(row.time).toLocaleString()));
  info.append(summary,button17('History',()=>moderationTab('audit-log',id)));
  panel.append(head,screen,info,actions);
  modNote.textContent='No audio or recording.';
  function hide(label){
    releaseView();
    screen.replaceChildren(element('div',label));
    body17.classList.remove('expanded');
    if(row.live)screen.append(button17('View live video',watch));
  }
  async function watch(){
    releaseView();
    const seq=generation;
    const image=new Image(),stamp=element('span','Connecting…');
    image.alt='Reported participant';
    image.hidden=true;
    screen.replaceChildren(image,stamp);
    const expand=button17('Expand',()=>{
      expand.textContent=body17.classList.toggle('expanded')?'Collapse':'Expand';
    });
    const controls=document.createElement('nav');
    controls.append(expand,button17('Hide feed',()=>hide('Feed hidden')));
    screen.after(controls);
    async function poll(){
      const started=performance.now(),expanded=body17.classList.contains('expanded');
      const result=await modRequest(lease?'frame':'view',{id,key:lease?.key,expanded});
      if(seq!==generation)return;
      if(!result?.key){
        if(result?.ended)row.live=false;
        hide(result?.busy?'Another moderator is viewing.':result?.ended?'Review ended':'Video unavailable');
        return;
      }
      image.hidden=!result.frame;
      if(result.frame)image.src=result.frame;
      else image.removeAttribute('src');
      stamp.textContent=result.frame?'● LIVE · '+name:'Waiting for camera';
      lease={id,key:result.key,timer:setTimeout(poll,Math.max(0,(expanded?100:250)-(performance.now()-started)))};
    }
    poll();
  }
  async function decide(action,extra={}){
    releaseView();
    const seq=generation;
    actions.replaceChildren();
    screen.textContent='Applying decision…';
    const ok=await modRequest(action,{id,openOnly:true,...extra});
    if(seq!==generation)return;
    if(!ok)return moderationTab('live-queue',undefined,'Decision unavailable. Check the report and retry.');
    const result={ban:'Banned until lifted. Matching blocked.',review:'Dismissed without restriction.',warn:'Warning sent. Chat can continue.',suspend:'Suspended for '+extra.hours+' hours.'};
    screen.textContent=name+' · '+result[action];
    chosen.remove();
    actions.append(button17('Next report',()=>moderationTab()),button17('Bans',()=>moderationTab('restrictions')),button17('Audit log',()=>moderationTab('audit-log')));
    load();
  }
  if(!row.banned){
    if(row.live)actions.append(button17('Warn',()=>{
      const field=document.createElement('textarea');
      field.setAttribute('aria-label','Warning for '+name);
      field.maxLength=240;
      field.rows=3;
      field.value='Please follow our community rules. Further violations may result in a ban.';
      const send=button17('Send warning',()=>decide('warn',{message:field.value}));
      field.oninput=()=>{send.disabled=!field.value.trim()};
      actions.replaceChildren(field,send,button17('Cancel',()=>review17(row,chosen)));
      field.focus();
    }));
    actions.append(button17('Suspend',()=>{
      const select=document.createElement('select');
      select.setAttribute('aria-label','Suspension length');
      for(const [text,h] of [['1 hour',1],['24 hours',24],['7 days',168]])select.add(new Option(text,h));
      select.value='24';
      actions.replaceChildren(select,button17('Confirm suspension',()=>decide('suspend',{hours:+select.value})),button17('Cancel',()=>review17(row,chosen)));
    }));
  }
  actions.append(button17('Dismiss',()=>decide('review')));
  if(!row.banned)actions.append(button17('Instant ban',()=>decide('ban'),'instant'));
  hide(row.live?'Reported participant only':'No active feed for this report');
  window.scrollTo(0,0);
}


// Keep each participant's controls mounted across frame updates. A rematch
// always gets new handles, even when the same two users meet again.
let feedGrid,stopStream;
function startFeeds(seq){
  const grid=feedGrid=crypto.randomUUID();
  const pairs=new Map(),tilesByHandle=new Map();
  body17.className='feeds';
  const empty=element('p','Looking for active random chats…');
  body17.append(empty);
  let feedbackUntil=0;
  function feedback(message){
    feedbackUntil=Date.now()+4000;
    modNote.textContent=message;
  }
  function tile({handle,name}){
    const node=document.createElement('section'),image=new Image(),status=element('span','Waiting for video');
    const preview=button17('',()=>{
      const zoom=node.classList.toggle('zoom');
      preview.setAttribute('aria-expanded',String(zoom));
      preview.setAttribute('aria-label',(zoom?'Collapse ':'Expand ')+name);
      setZoom(zoom?handle:undefined);
      node.scrollIntoView({block:'nearest'});
    },'feed-preview');
    preview.setAttribute('aria-label','Expand '+name);
    preview.setAttribute('aria-expanded','false');
    image.alt='';
    image.hidden=true;
    preview.append(image,status);
    const actions=document.createElement('div');
    actions.className='feed-choices';
    node.append(element('b',name),preview,actions);
    let pending=false;
    async function decide(action,extra={}){
      if(pending||!node.isConnected||seq!==generation)return;
      pending=true;
      for(const button of actions.querySelectorAll('button'))button.disabled=true;
      const result=await modRequest(action,{grid,handle,...extra});
      if(seq!==generation)return;
      pending=false;
      if(result){
        feedback(name+' · '+({warn:'Warning sent',ban:'Banned until lifted',suspend:'Suspended'})[action]);
        if(action==='warn')buttons();
        load();
      }else{
        feedback('Action unavailable. Check the current match before retrying.');
        buttons();
      }
    }
    function buttons(){
      const cancel=button17('Cancel',buttons);
      actions.replaceChildren(button17('Warn',()=>{
        const text=document.createElement('textarea');
        text.maxLength=240;
        text.rows=4;
        text.setAttribute('aria-label','Warning for '+name);
        text.value='Please follow our community rules. Further violations may result in a ban.';
        const send=button17('Send warning',()=>decide('warn',{message:text.value}));
        text.oninput=()=>{send.disabled=!text.value.trim()};
        actions.replaceChildren(text,send,cancel);
        text.focus();
      }),button17('Suspend',()=>{
        const hours=document.createElement('select');
        hours.setAttribute('aria-label','Suspension for '+name);
        for(const [label,value] of [['1 hour',1],['24 hours',24],['7 days',168]])hours.add(new Option(label,value));
        hours.value='24';
        actions.replaceChildren(hours,button17('Confirm suspension',()=>decide('suspend',{hours:+hours.value})),cancel);
      }),button17('Instant ban',()=>decide('ban'),'instant'));
    }
    buttons();
    let lastFrame=0;
    function frame(src){
      if(!src)return;
      image.src=src;
      image.hidden=false;
      lastFrame=performance.now();
      status.textContent='● Live';
    }
    function update(member){
      if(member.frame)frame(member.frame);
      if(member.busy||!lastFrame||performance.now()-lastFrame>2200){
        image.hidden=true;
        image.removeAttribute('src');
        status.textContent=member.busy?'In review':'Waiting for video';
      }
      if(!pending)for(const button of actions.querySelectorAll('button'))button.disabled=!!member.busy;
    }
    const tile={node,update,frame,handle};
    tilesByHandle.set(handle,tile);
    return tile;
  }
  function renderRows(result){
    const rows=result?.rows||[];
    const present=new Set(rows.map(r=>r.members[0].handle));
    for(const [key,pair] of pairs)if(!present.has(key)){
      for(const t of pair.tiles)tilesByHandle.delete(t.handle);
      pair.node.remove();
      pairs.delete(key);
    }
    empty.hidden=rows.length>0;
    empty.textContent=result?'No active random chats. This view updates automatically.':'Connection lost. Retrying…';
    if(Date.now()>feedbackUntil)modNote.textContent='Random chats only · No audio or recording';
    for(const {members,seconds} of rows){
      const key=members[0].handle;
      if(!pairs.has(key)){
        const node=document.createElement('section'),label=element('small',''),tiles=members.map(tile);
        node.className='feed-pair';
        const group=document.createElement('div');
        group.className='feed-members';
        group.append(...tiles.map(t=>t.node));
        node.append(label,group);
        pairs.set(key,{node,label,tiles});
        body17.append(node);
      }
      const {label,tiles}=pairs.get(key);
      label.textContent='Connected · '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
      members.forEach((m,i)=>tiles[i].update(m));
    }
  }
  let controller,expanded,watchdog;
  stopStream=()=>{
    controller?.abort();
    clearTimeout(watchdog);
    clearTimeout(queueTimer);
  };
  function setZoom(handle){
    expanded=handle;
    connect();
  }
  async function connect(){
    if(seq!==generation||document.hidden)return;
    stopStream();
    controller=new AbortController();
    const {signal}=controller;
    const timeout=()=>{
      clearTimeout(watchdog);
      watchdog=setTimeout(()=>{
        if(signal.aborted||seq!==generation)return;
        controller.abort();
        poll();
      },3500);
    };
    timeout();
    try{
      const response=await fetch('/admin/api/feed-stream',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({grid,expanded}),signal});
      if(signal.aborted)return;
      if(response.status===401)return signedIn(false);
      if(!response.ok||!response.body)throw Error();
      const reader=response.body.getReader(),decoder=new TextDecoder();
      let buffer='';
      while(!signal.aborted){
        const {value,done}=await reader.read();
        if(signal.aborted||seq!==generation)return;
        if(done)break;
        buffer+=decoder.decode(value,{stream:true});
        const lines=buffer.split('\n');
        buffer=lines.pop();
        for(const line of lines){
          const msg=JSON.parse(line);
          if(msg.rows){
            timeout();
            renderRows(msg);
            if(expanded&&!body17.querySelector('.zoom'))return setZoom();
          }else tilesByHandle.get(msg.handle)?.frame(msg.frame);
        }
      }
    }catch{}
    if(signal.aborted||seq!==generation)return;
    clearTimeout(watchdog);
    controller.abort();
    poll();
  }
  // Fall back to regular requests behind proxies that buffer streaming responses.
  async function poll(){
    if(seq!==generation||document.hidden)return;
    const start=performance.now(),attempt=controller;
    const result=await modRequest('live-feeds',{grid,expanded});
    if(seq!==generation||attempt!==controller)return;
    renderRows(result);
    if(expanded&&!body17.querySelector('.zoom'))return setZoom();
    const interval=result?.rows.length?(expanded?100:200):1500;
    queueTimer=setTimeout(poll,Math.max(0,interval-(performance.now()-start)));
  }
  connect();
}
