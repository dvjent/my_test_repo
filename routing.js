// Both endpoints start with STUN. Only the original offerer starts ICE restarts.
// Leave TURN configured after fallback so a working relay remains available.
export function routeManager(match,restart,signal){
  const {iceServers,offerer,routing={}}=match;
  const stun=iceServers.filter(s=>/^stuns?:/.test(s.urls));
  const delay=routing.delay??2000;
  const retry=routing.retry??30;
  let directOnly=delay>0 && typeof RTCPeerConnection.prototype.setConfiguration==='function';
  const pc=new RTCPeerConnection({iceServers:directOnly?stun:iceServers});
  let fallback,check,probe,expiry,closed=false,connected=false,lastRoute;
  let attempts=0,remoteAttempt=0,candidates=0,mapped=false;
  function enableRelay(){
    clearTimeout(fallback);
    if(!directOnly) return;
    pc.setConfiguration({...pc.getConfiguration(),iceServers});
    directOnly=false;
  }
  function answered(){
    if(!directOnly || !offerer || connected || fallback!==undefined) return;
    fallback=setTimeout(()=>{
      if(!closed && !connected && directOnly && !['connected','completed'].includes(pc.iceConnectionState))
        restart();
    },delay);
  }
  function stopProbe(){
    clearTimeout(expiry);
    const old=probe;
    probe=null;
    old?.close();
  }
  function schedule(){
    if(!offerer || !retry || closed || lastRoute!=='turn' || attempts>=3 || check || probe) return;
    check=setTimeout(()=>{
      check=null;
      if(lastRoute==='turn' && pc.connectionState==='connected') run(++attempts);
      else schedule();
    },retry*1000*2**attempts);
  }
  // Short-lived data-only ICE test. No media, no application data and no
  // changes to the live connection unless direct connectivity is proven.
  async function run(id,offer){
    let test;
    const finish=()=>{
      if(probe!==test) return;
      stopProbe();
      schedule();
    };
    try{
      test=probe=new RTCPeerConnection({iceServers:stun});
      expiry=setTimeout(finish,12000);
      if(offerer){
        const channel=test.createDataChannel('direct-check');
        channel.onopen=()=>{
          if(test!==probe) return;
          finish();
          if(!closed && lastRoute==='turn' && pc.connectionState==='connected') restart(true);
        };
      }else await test.setRemoteDescription(offer);
      await test.setLocalDescription(offerer?await test.createOffer():await test.createAnswer());
      // Send one bounded, non-trickle description per side.
      if(test.iceGatheringState!=='complete') await new Promise(resolve=>{
        const timer=setTimeout(resolve,3000);
        test.onicegatheringstatechange=()=>{
          if(test.iceGatheringState==='complete'){clearTimeout(timer);resolve()}
        };
      });
      if(test!==probe) return;
      const {type,sdp}=test.localDescription;
      if(!sdp.includes('a=candidate:') || sdp.length>16384) return finish();
      await signal({id,type,sdp});
    }catch{finish()}
  }
  return {
    pc,answered,enableRelay,
    candidate(c){
      if(!c?.candidate) return;
      if(c.type==='srflx' || / typ srflx\b/.test(c.candidate)) mapped=true;
      if(c.type!=='relay' && !/ typ relay\b/.test(c.candidate)) candidates++;
    },
    state(){
      if(['connected','completed'].includes(pc.iceConnectionState) || pc.connectionState==='connected'){
        connected=true;
        clearTimeout(fallback);
      }
    },
    probe({id,type,sdp}){
      if(closed || !retry) return;
      if(!offerer && type==='offer' && id>remoteAttempt && !probe){
        remoteAttempt=id;
        run(id,{type,sdp});
      }else if(offerer && type==='answer' && id===attempts && probe?.signalingState==='have-local-offer'){
        const test=probe;
        test.setRemoteDescription({type,sdp}).catch(()=>{
          if(probe===test){stopProbe();schedule()}
        });
      }
    },
    sample(route){
      lastRoute=route;
      if(route==='turn') schedule();
      else if(offerer){clearTimeout(check);check=null;stopProbe()}
      return {attempts,mapped,candidates:Math.min(99,candidates)};
    },
    close(){
      closed=true;
      clearTimeout(fallback);
      clearTimeout(check);
      stopProbe();
    }
  };
}
