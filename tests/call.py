"""Run against a local server with Playwright and Chromium installed."""
from playwright.sync_api import sync_playwright
import os
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    def visit(url):
        page=browser.new_page(viewport={'width':1100,'height':730})
        page.on('pageerror', lambda e:print(e,flush=True))
        page.on('console', lambda m:print(m.text[:140],flush=True) if m.type=='error' else None)
        page.add_init_script("""window.pcs=[];
          window.RTCPeerConnection=class extends RTCPeerConnection {
            constructor(...args){super(...args);window.pcs.push(this)}
          }""")
        page.goto(url)
        page.set_default_timeout(14000)
        page.click('#start')
        return page
    a=visit(os.getenv('APP_URL','http://localhost:3300'))
    a.wait_for_url('**/#*')
    b=visit(a.url)
    for page in [a,b]:
        page.wait_for_function("""async () => {
          const v=document.querySelector('#remote');
          return v.videoWidth>0 && v.currentTime>0 && v.srcObject.getAudioTracks().length===1
            && (await Promise.all(window.pcs.map(async pc=>[...(await pc.getStats()).values()])))
              .flat().some(r=>r.type==='inbound-rtp' && r.kind==='audio' && r.totalSamplesReceived>0);
        }""")
        print('Receiving audio and video',flush=True)
    c=visit(a.url)
    c.get_by_text('This call already has two people.').wait_for()
    for button,kind in [('mic','audio'),('cam','video')]:
        a.click('#'+button)
        assert not a.eval_on_selector('#local',"(v,k)=>v.srcObject.getTracks().find(t=>t.kind===k).enabled",kind)
        a.click('#'+button)
    a.click('#leave')
    b.get_by_text('Your guest left the call.').wait_for()
    for page in [a,b,c]:
        assert page.eval_on_selector('#local',"v=>v.srcObject.getTracks().every(t=>t.readyState==='ended')")
    print('Capacity, toggles and hang-up passed')
    browser.close()
