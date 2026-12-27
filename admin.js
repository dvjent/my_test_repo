const $=id=>document.getElementById(id);
const reasons={spam:'Spam or scam',sexual:'Sexual content',harassment:'Harassment or threats',underage:'Suspected minor',other:'Other violation'};
let page=0,version=0;
function signedIn(ok){
  $('login').hidden=ok;
  $('dashboard').hidden=$('logout').hidden=!ok;
  if(!ok){
    version++;
    $('rows').replaceChildren();
    $('password').focus();
  }
}
async function request(action,data={}){
  $('status').textContent='';
  try{
    const res=await fetch('/admin/api/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    if(res.ok) return await res.json();
    if(res.status===401){
      signedIn(false);
      if(action==='login') $('status').textContent='Incorrect password.';
      return;
    }
    $('status').textContent=({429:'Too many attempts. Try again in a minute.',503:'Admin access is not configured.'})[res.status]||'Request failed. Refresh and try again.';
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
const filterKeys=['country','gender','topics'];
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
function showMode(mode,turn){
  activeMode=mode;
  $('mode').value=mode;
  $('mode').querySelector('[value=p2p]').disabled=!turn;
  $('apply').disabled=true;
  $('mode-status').textContent=!turn?'Mediasoup active. Set TURN_CREDENTIAL in the server .env and redeploy to enable P2P.':
    mode==='p2p'?'P2P active with TURN fallback.':'Mediasoup active. Applying P2P will test TURN first.';
}
$('mode').onchange=()=>{$('apply').disabled=activeMode===$('mode').value;};
async function checkRelay(){
  const config=await request('turn-test');
  if(!config) return false;
  const pc=new RTCPeerConnection({iceServers:config.iceServers,iceTransportPolicy:'relay'});
  let timer;
  try{
    const result=new Promise(resolve=>{
      timer=setTimeout(()=>resolve(false),12000);
      pc.onicecandidate=({candidate})=>{
        if(!candidate || candidate.type==='relay') resolve(!!candidate);
      };
    });
    pc.createDataChannel('probe');
    await pc.setLocalDescription(await pc.createOffer());
    return await result;
  }finally{clearTimeout(timer);pc.close();}
}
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
async function load(){
  const seq=++version;
  const result=await request('reports',{filter:$('filter').value,page});
  if(!result || seq!==version) return;
  signedIn(true);
  displayFilters(result.filters);
  if(!applying) showMode(result.mode,result.turn);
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
  if(await request('login',{password})) load();
};
$('logout').onclick=async()=>{if(await request('logout')) signedIn(false);};
$('filter').onchange=()=>{page=0;load();};
$('prev').onclick=()=>{page--;load();};
$('next').onclick=()=>{page++;load();};
$('refresh').onclick=load;
load();
