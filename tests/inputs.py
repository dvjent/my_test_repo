"""Expose two logical devices per kind backed by real browser synthetic capture tracks."""
from playwright.sync_api import expect

def devices(p):
    p.add_init_script("""(()=>{
      const md=navigator.mediaDevices, capture=md.getUserMedia.bind(md);
      md.enumerateDevices=async()=>['video','audio'].flatMap(k=>[1,2].map(n=>({
        deviceId:k+n,label:k+n,kind:k+'input'
      })));
      window.inputTrack=k=>document.getElementById('local').srcObject.getTracks().find(t=>t.kind===k);
      md.getUserMedia=async constraints=>{
        if(window.rejectOnce){
          const name=window.rejectOnce; window.rejectOnce=null;
          throw new DOMException('Device unavailable',name);
        }
        const stream=await capture({video:!!constraints.video,audio:!!constraints.audio});
        for(const t of stream.getTracks()){
          const c=constraints[t.kind];
          const id=c.deviceId?.exact||c.deviceId?.ideal||t.kind+(c.facingMode?.exact==='environment'?2:1);
          const settings=t.getSettings.bind(t);
          t.getSettings=()=>({...settings(),deviceId:id,facingMode:id==='video2'?'environment':'user'});
        }
        if(window.holdCapture) await new Promise(resolve=>{window.releaseCapture=resolve;window.held=stream;});
        return stream;
      };
    })()""")

def switches(p,mobile):
    p.evaluate("window.before=['video','audio'].map(inputTrack)")
    p.click('#stage')
    p.click('#mic')
    p.click('#cam')
    if mobile:
        p.evaluate("window.rejectOnce='NotReadableError'")
        p.click('#flip')
        p.wait_for_function("()=>inputTrack('video').getSettings().deviceId==='video2'")
    p.click('#open-devices')
    assert p.locator('#devices [role=tab]').first.inner_text()=='General'
    assert p.is_visible('#live-general')
    switch=p.get_by_role('switch',name='Dark mode')
    switch.click()
    expect(switch).to_have_attribute('aria-checked','true')
    switch.click()
    expect(switch).to_have_attribute('aria-checked','false')
    assert p.eval_on_selector('#devices','d=>d.scrollWidth<=d.clientWidth')
    p.click('#live-devices-tab')
    if not mobile:
        p.select_option('#video-input','video2')
    expect(p.locator('#video-input')).to_be_enabled()
    p.select_option('#audio-input','audio2')
    p.wait_for_function("()=>before.every(t=>t.readyState==='ended' && !inputTrack(t.kind).enabled)")
    expect(p.locator('#audio-input')).to_be_enabled()
    p.check('#mirror')
    p.evaluate("window.rejectOnce='NotAllowedError'")
    p.select_option('#audio-input','audio1')
    expect(p.locator('#device-status')).to_contain_text('Could not switch')
    expect(p.locator('#audio-input')).to_have_value('audio2')
    p.click('#devices-done')
    p.click('#stage')
    p.click('#mic')
    p.click('#cam')
    assert p.evaluate("""before.every(t=>{
      const now=inputTrack(t.kind);
      return now.enabled && now.getSettings().deviceId===t.kind+'2' &&
        (window.transports||[window.pc]).some(pc=>pc.getSenders().some(s=>s.track===now));
    })""")
    expect(p.locator('#badge')).to_have_text('Connected')
    print('Verified live camera and microphone replacement, mute and failed switch',flush=True)

def restart(p):
    p.reload()
    p.click('#stop')
    p.wait_for_function("""()=>document.querySelector('#local').srcObject &&
        ['audio','video'].every(k=>inputTrack(k).getSettings().deviceId===k+'2')""")
    assert p.is_checked('#mirror')
    p.click('#stage')
    p.evaluate('window.holdCapture=true')
    p.click('#flip')
    p.wait_for_function('()=>!!window.releaseCapture')
    p.click('#stop')
    p.evaluate('releaseCapture()')
    p.wait_for_function("()=>held.getTracks().every(t=>t.readyState==='ended')")
    print('Verified restored devices and Stop during capture',flush=True)
