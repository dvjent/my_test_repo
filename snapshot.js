// Capture locally. Account sync checks permissions separately.
export function thumbnail(video){
  const track=video.srcObject?.getVideoTracks()[0];
  const w=video.videoWidth,h=video.videoHeight,s=Math.min(w,h);
  if(!s || video.paused || video.readyState<2 || !track?.enabled ||
     track.muted || track.readyState!=='live' || document.hidden) return;
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=96;
  const ctx=canvas.getContext('2d');
  ctx.drawImage(video,(w-s)/2,(h-s)/2,s,s,0,0,96,96);
  // Disabled remote cameras can deliver a live track of black frames.
  if(!ctx.getImageData(0,0,96,96).data.some((v,i)=>i%4!==3 && v>16)) return;
  return canvas.toDataURL('image/jpeg',0.75);
}
