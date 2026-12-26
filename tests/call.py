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
    url=os.getenv('APP_URL','http://localhost:3300')
    def waiting(page):
        page.get_by_text('Searching…',exact=True).wait_for()
        assert page.eval_on_selector('#remote','v=>!v.srcObject')
        assert page.is_hidden('#next')
    def connected(page):
        page.get_by_text('Connected',exact=True).wait_for()
        page.wait_for_function("""async () => {
          const v=document.querySelector('#remote');
          return v.videoWidth>0 && v.currentTime>0 && v.srcObject.getAudioTracks().length===1
            && (await Promise.all(window.pcs.filter(pc=>pc.connectionState==='connected')
              .map(async pc=>[...(await pc.getStats()).values()])))
              .flat().some(r=>r.type==='inbound-rtp' && r.kind==='audio' && r.totalSamplesReceived>0);
        }""")
        print('Receiving audio and video',flush=True)
    a=visit(url)
    waiting(a)
    b=visit(url)
    connected(a)
    connected(b)
    a.evaluate('window.original=document.querySelector("#remote").srcObject')
    a.click('#mic')
    a.click('#next')
    waiting(a)
    waiting(b)
    assert a.evaluate("original.getTracks().every(t=>t.readyState==='ended')")
    c=visit(url)
    connected(c)
    chosen,other=(a,b) if a.is_visible('#next') else (b,a)
    connected(chosen)
    waiting(other)
    c.click('#next')
    connected(other)
    connected(c)
    waiting(chosen)
    assert not a.eval_on_selector('#local','v=>v.srcObject.getAudioTracks()[0].enabled')
    a.click('#mic')
    a.click('#cam')
    assert not a.eval_on_selector('#local','v=>v.srcObject.getVideoTracks()[0].enabled')
    a.click('#cam')
    chosen.click('#leave')
    c.click('#leave')
    waiting(other)
    other.click('#leave')
    for page in [a,b,c]:
        assert page.eval_on_selector('#local',"v=>v.srcObject.getTracks().every(t=>t.readyState==='ended')")
    print('Random matching, Next, previous partner exclusion, toggles and hang-up passed')
    browser.close()
