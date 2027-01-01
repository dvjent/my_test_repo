// Load the chat application only after the server confirms this browser session.
const gate=document.getElementById('age-gate');
const confirmAge=document.getElementById('confirm-age');
const terms=document.getElementById('read-terms');
const error=document.getElementById('age-error');
gate.addEventListener('cancel',event=>event.preventDefault());
function enter(){
  const script=document.createElement('script');
  script.src='/client.js';
  script.onload=()=>{
    document.querySelector('main').inert=false;
    gate.close();
  };
  script.onerror=()=>{error.textContent='Unable to load chat. Reload the page to try again.'};
  document.body.append(script);
}
async function checkAge(declare){
  if(declare && !terms.checked) return;
  terms.disabled=true;
  confirmAge.disabled=true;
  error.textContent='';
  try{
    if(declare){
      const response=await fetch('/age',{method:'POST',headers:{'X-Age-Declaration':'18+','X-Terms-Read':'yes','X-Snapshot-Terms':'history-v1'}});
      if(!response.ok) throw Error();
    }
    const status=await fetch('/age',{cache:'no-store'});
    if(!status.ok) throw Error();
    if((await status.json()).confirmed===true) return enter();
    if(declare) error.textContent='Please allow site cookies and try again.';
  }catch{
    error.textContent='Unable to check your session. Please try again.';
  }
  if(!gate.open) gate.showModal();
  terms.disabled=false;
  confirmAge.disabled=!terms.checked;
}
terms.onchange=()=>{confirmAge.disabled=!terms.checked};
confirmAge.onclick=()=>checkAge(true);
document.getElementById('leave-site').onclick=()=>location.replace('about:blank');
checkAge(false);
