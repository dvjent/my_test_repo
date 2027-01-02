"""Run against a local server with Playwright and Chromium installed."""
from age import enter_chat_site
from playwright.sync_api import sync_playwright
import os
from inputs import devices
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    def visit(url):
        page=browser.new_context(viewport={'width':1100,'height':730}).new_page()
        page.on('pageerror', lambda e:print(e,flush=True))
        page.on('console', lambda m:print(m.text[:140],flush=True) if m.type=='error' else None)
        page.add_init_script("""window.pcs=[];
          window.RTCPeerConnection=class extends RTCPeerConnection {
            constructor(...args){super(...args);window.pcs.push(this)}
          }""")
        enter_chat_site(page,url)
        page.set_default_timeout(14000)
        assert page.is_disabled('#next')
        page.get_by_role('button',name='Start',exact=True).click()
        return page
    url=os.getenv('APP_URL','http://localhost:3300')
    def waiting(page):
        page.locator('#search-label').wait_for()
        page.locator('#wait-estimate:not([hidden])').wait_for(state='attached')
        mobile=page.evaluate("matchMedia('(max-width:800px),(max-height:520px)').matches")
        assert page.is_hidden('#wait-estimate')==mobile
        assert page.is_hidden('#badge')
        assert page.is_hidden('#safety') and page.is_disabled('#safety')
        assert page.eval_on_selector('#remote','v=>!v.srcObject')
        assert page.is_visible('#local') and page.is_visible('#orb b')
        assert page.is_visible('#next') and page.is_disabled('#next')
        assert page.is_visible('#stop') and page.is_enabled('#stop')
        empty_chat(page)
        assert page.is_visible('#chat') and page.is_hidden('#trending')
        assert page.is_disabled('#message') and page.is_disabled('#send')
    def expect_typing(page,active=True):
        page.wait_for_function("text=>document.querySelector('#typing').textContent===text",
                               arg='Partner is typing…' if active else '',timeout=4500)
    def empty_chat(page):
        assert page.inner_text('#typing')==''
        assert page.locator('#messages .bubble').count()==0
        assert page.input_value('#message')==''
    def message(sender,receiver,text,enter=False):
        sender.fill('#message',text)
        expect_typing(receiver)
        if enter: sender.press('#message','Enter')
        else: sender.click('#send')
        expect_typing(receiver,False)
        for page,selector in [(sender,'.mine'),(receiver,'.bubble:not(.mine)')]:
            page.locator('#messages '+selector).filter(has_text=text).first.wait_for(timeout=3000)
            assert page.locator('#messages img').count()==0
    def connected(page):
        page.get_by_text('Connected',exact=True).wait_for()
        assert page.is_hidden('#wait-estimate')
        page.wait_for_function("""async () => {
          const v=document.querySelector('#remote');
          return v.videoWidth>0 && v.currentTime>0 && v.srcObject.getAudioTracks().length===1
            && (await Promise.all(window.pcs.filter(pc=>pc.connectionState==='connected')
              .map(async pc=>[...(await pc.getStats()).values()])))
              .flat().some(r=>r.type==='inbound-rtp' && r.kind==='audio' && r.totalSamplesReceived>0);
        }""")
        print('Receiving audio and video',flush=True)
    def counts(page,online,queued):
        page.wait_for_function("""([online,queued])=>
          document.querySelector('#online').textContent===String(online) &&
          document.querySelector('#waiting').textContent===String(queued)""",arg=[online,queued])
    # Exercise Chromium's actual device chooser. The logical input fixtures
    # below emulate requested IDs and cannot detect ignored ideal constraints.
    sources=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream=device-count=3'])
    for width in [1100,375]:
        page=sources.new_page(viewport={'width':width,'height':740},permissions=['camera','microphone'])
        enter_chat_site(page,url)
        page.wait_for_selector('#setup-video option:nth-child(4)',state='attached')
        ids=page.locator('#setup-video option').evaluate_all('options=>options.map(o=>o.value)')
        page.wait_for_function("()=>document.querySelector('#preview-feed').readyState>=2")
        page.click('#setup-gear')
        page.click('#setup-devices-tab')
        assert page.is_visible('#setup-dialog')
        page.wait_for_function("()=>document.querySelector('#mini-feed').readyState>=2")
        for i in [2,3,1,2]:
            page.select_option('#setup-video',ids[i])
            page.wait_for_function("""id=>{
                const v=document.querySelector('#preview-feed');
                return v.readyState>=2 && document.querySelector('#mini-feed').srcObject===v.srcObject && v.srcObject?.getVideoTracks()[0].getSettings().deviceId===id
            }""",arg=ids[i],timeout=10000)
        page.click('#setup-done')
        page.click('#stop')
        waiting(page)
        assert page.eval_on_selector('#local','v=>v.srcObject.getVideoTracks()[0].getSettings().deviceId')==ids[2]
        page.click('#stop')
        counts(page,1,0)
        page.close()
    sources.close()
    print('Verified three Chromium cameras in preview and selected camera at Start')
    for width,height in [(320,568),(1100,730)]:
        setup=browser.new_page(viewport={'width':width,'height':height},has_touch=True)
        devices(setup)
        enter_chat_site(setup,url)
        setup.click('#setup-gear')
        assert setup.locator('#setup-dialog [role=tab]').all_text_contents()==['General','Devices','Topics','Chat']
        assert setup.is_visible('#setup-general')
        setup.press('#setup-general-tab','ArrowLeft')
        assert setup.is_visible('#setup-chat') and setup.is_checked('#confirm-stop')
        setup.click('#confirm-stop')
        setup.press('#setup-chat-tab','ArrowRight')
        assert setup.is_visible('#setup-general') and setup.is_hidden('#confirm-stop')
        switch=setup.get_by_role('switch',name='Dark mode')
        assert switch.get_attribute('aria-checked')=='false'
        switch.click()
        assert setup.evaluate("getComputedStyle(document.documentElement).colorScheme==='dark'")
        setup.reload()
        assert setup.evaluate("getComputedStyle(document.documentElement).colorScheme==='dark'")
        setup.click('#setup-gear')
        assert setup.is_visible('#setup-general')
        assert switch.get_attribute('aria-checked')=='true'
        setup.click('#setup-chat-tab')
        assert not setup.is_checked('#confirm-stop')
        setup.click('#confirm-stop')
        setup.click('#setup-general-tab')
        switch.click()
        setup.click('#setup-done')
        setup.evaluate("""()=>{
          const md=navigator.mediaDevices, capture=md.getUserMedia.bind(md);
          window.testTracks=[];
          md.getUserMedia=async constraints=>{
            const stream=await capture(constraints);
            if(!constraints.video) testTracks.push(...stream.getAudioTracks());
            return stream;
          };
        }""")
        assert setup.get_attribute('#mic-level','aria-valuenow')=='0'
        setup.wait_for_function("()=>document.querySelector('#preview-feed').readyState>=2")
        assert setup.eval_on_selector('#preview-feed','v=>v.srcObject.getAudioTracks().length===0')
        assert setup.is_hidden('#sources')
        setup.click('#setup-gear')
        setup.click('#setup-devices-tab')
        assert setup.eval_on_selector('#setup-dialog','el=>el.scrollWidth<=el.clientWidth')
        setup.wait_for_function("()=>document.querySelector('#mini-feed').readyState>=2")
        assert setup.evaluate("document.querySelector('#mini-feed').srcObject===document.querySelector('#preview-feed').srcObject")
        setup.click('#mini-preview')
        setup.click('#setup-done')
        setup.click('#setup-gear')
        setup.click('#setup-devices-tab')
        assert setup.is_hidden('#mini-feed')
        setup.click('#mini-preview')
        setup.wait_for_function("()=>document.querySelector('#mini-feed').readyState>=2")
        setup.evaluate("window.dialogTrack=document.querySelector('#mini-feed').srcObject.getVideoTracks()[0]")
        setup.click('#setup-mirror')
        assert setup.eval_on_selector('#mini-feed',"v=>v.classList.contains('mirror')===document.querySelector('#setup-mirror').checked")
        setup.click('#setup-done')
        setup.wait_for_function("()=>dialogTrack.readyState==='ended'")
        setup.click('#setup-gear')
        setup.click('#setup-devices-tab')
        setup.evaluate("window.rejectOnce='NotAllowedError'")
        setup.click('#test-mic')
        setup.wait_for_selector('#setup-status:not(:empty)')
        assert setup.get_attribute('#test-mic','aria-pressed')=='false'
        setup.click('#test-mic')
        setup.wait_for_function("()=>+document.querySelector('#mic-level').getAttribute('aria-valuenow')>0")
        setup.select_option('#setup-audio','audio2')
        setup.wait_for_function("""()=>testTracks.length===2 && testTracks[0].readyState==='ended' &&
          testTracks[1].getSettings().deviceId==='audio2' && document.querySelector('#test-mic').textContent==='Stop test'""")
        setup.click('#test-mic')
        assert setup.evaluate("testTracks.every(t=>t.readyState==='ended')")
        assert setup.get_attribute('#mic-level','aria-valuenow')=='0'
        setup.evaluate("window.holdCapture=true")
        setup.click('#test-mic')
        setup.wait_for_function("()=>!!window.releaseCapture")
        setup.click('#test-mic')
        setup.evaluate("window.holdCapture=false;releaseCapture()")
        setup.wait_for_function("()=>held.getAudioTracks()[0].readyState==='ended'")
        setup.select_option('#setup-video','video2')
        setup.select_option('#setup-audio','audio2')
        setup.check('#setup-mirror')
        setup.click('#setup-done')
        setup.click('#preview')
        setup.wait_for_function("()=>document.querySelector('#preview-feed').readyState>=2")
        assert setup.evaluate('''()=>{
          window.previewStream=document.querySelector('#preview-feed').srcObject;
          return previewStream.getAudioTracks().length===0 &&
            previewStream.getVideoTracks()[0].getSettings().deviceId==='video2';
        }''')
        counts(setup,1,0)
        setup.click('#preview')
        assert setup.evaluate("previewStream.getVideoTracks()[0].readyState==='ended'")
        setup.reload()
        setup.wait_for_function("()=>document.querySelector('#setup-audio').value==='audio2'")
        setup.wait_for_function("()=>document.querySelector('#preview-feed').readyState>=2")
        setup.evaluate("window.previewStream=document.querySelector('#preview-feed').srcObject")
        setup.click('#setup-gear')
        setup.click('#setup-devices-tab')
        setup.click('#test-mic')
        setup.wait_for_function("()=>document.querySelector('#test-mic').textContent==='Stop test'")
        counts(setup,1,0)
        setup.keyboard.press('Escape')
        setup.wait_for_function("()=>document.querySelector('#test-mic').getAttribute('aria-pressed')==='false'")
        assert setup.evaluate("previewStream.getVideoTracks()[0].readyState==='live'")
        setup.click('#stop')
        waiting(setup)
        def controls_visible(visible):
            setup.wait_for_function("value=>getComputedStyle(document.querySelector('#controls')).opacity===value",
                                    arg='1' if visible else '0',timeout=4500)
        controls_visible(False)
        setup.tap('#stage')
        controls_visible(True)
        setup.wait_for_timeout(1700)
        setup.tap('#mic')
        setup.wait_for_timeout(1500)
        assert setup.eval_on_selector('#controls',"el=>getComputedStyle(el).opacity==='1'")
        controls_visible(False)
        assert setup.is_hidden('#setup')
        assert setup.get_attribute('#test-mic','aria-pressed')=='false'
        assert setup.evaluate('''previewStream.getVideoTracks()[0].readyState==='ended' &&
          ['video','audio'].every(k=>inputTrack(k).getSettings().deviceId===k+'2')''')
        setup.click('#stop')
        setup.wait_for_selector('#setup')
        assert setup.is_hidden('#preview-feed')
        setup.click('#setup-gear')
        setup.click('#setup-devices-tab')
        setup.wait_for_function("()=>document.querySelector('#mini-feed').readyState>=2")
        setup.click('#setup-done')
        setup.wait_for_function("()=>!document.querySelector('#preview-feed').srcObject")
        counts(setup,1,0)
        setup.close()
    print('Mic levels, source switching, cancellation, local preview, joining and Stop passed')
    lobby=browser.new_page()
    enter_chat_site(lobby,url)
    counts(lobby,1,0)
    idle=browser.new_page(viewport={'width':375,'height':740},has_touch=True,is_mobile=True)
    enter_chat_site(idle,url)
    counts(idle,2,0)
    counts(lobby,2,0)
    idle.close()
    counts(lobby,1,0)
    assert lobby.is_hidden('#title')
    for width,height in [(412,720),(360,630),(320,568),(375,380)]:
        lobby.set_viewport_size({'width':width,'height':height})
        lobby.click('#stage')
        assert lobby.is_hidden('#layouts')
        assert lobby.is_visible('#preview') and lobby.is_visible('#setup-gear')
        assert lobby.evaluate("""document.querySelector('.hint').getBoundingClientRect().bottom <=
                                 document.querySelector('footer').getBoundingClientRect().top""")
        assert lobby.eval_on_selector('#art','el=>el.getBoundingClientRect().height>=60')
        assert lobby.eval_on_selector('#setup','el=>el.scrollWidth<=el.clientWidth')
        if height>=568:
            assert lobby.evaluate('document.documentElement.scrollHeight<=innerHeight+1'),(width,height)
    initial={}
    for width in [1100,375,320]:
        lobby.set_viewport_size({'width':width,'height':740})
        assert lobby.is_hidden('#next') and lobby.is_disabled('#next')
        assert lobby.get_by_role('button',name='Start',exact=True).count()==1
        assert lobby.eval_on_selector('#stop','b=>b.scrollWidth<=b.clientWidth')
        initial[width]=lobby.locator('#stop').bounding_box()
    a=visit(url)
    waiting(a)
    # A second tab shares the same anonymous identity. Independent browser
    # contexts below must still be able to match from the same loopback IP.
    duplicate=a.context.new_page()
    duplicate.set_viewport_size({'width':375,'height':800})
    enter_chat_site(duplicate,url)
    assert duplicate.locator('#stop[title],#next[title]').count()==0
    duplicate.keyboard.press('Escape')
    assert duplicate.is_visible('#setup-gear')
    # Hold camera startup and signaling separately so transient layouts are observable.
    duplicate.evaluate("""() => {
      const media=navigator.mediaDevices, capture=media.getUserMedia.bind(media);
      const camera=new Promise(resolve=>window.resumeCamera=resolve);
      media.getUserMedia=options=>camera.then(()=>capture(options));
      const server=new Promise(resolve=>window.resumeServer=resolve);
      window.WebSocket=class extends WebSocket {
        set onmessage(handle){super.onmessage=event=>server.then(()=>handle(event))}
      };
    }""")
    def geometry():
        return duplicate.evaluate("""() => ['stage','panel','stop','next','message','live-toggle','send'].map(id=>{
          const {x,y,width,height}=document.getElementById(id).getBoundingClientRect();
          return [x,y,width,height];
        })""")
    lobby_layout=geometry()
    duplicate.click('#stop')
    assert geometry()==lobby_layout
    duplicate.evaluate('resumeCamera()')
    duplicate.wait_for_selector('#local')
    opening_layout=geometry()
    duplicate.evaluate('resumeServer()')
    counts(a,2,2)
    waiting(a)
    waiting(duplicate)
    assert geometry()==opening_layout
    duplicate.close()
    counts(a,2,1)
    def mobile_row():
        return [a.locator('#'+name).bounding_box() for name in ('stop','next','message','live-toggle','send')]
    waiting_rows={}
    for width in [320,375,615,1100]:
        a.set_viewport_size({'width':width,'height':740})
        for layout in ['stacked','split','pip']:
            a.click('#stage')
            a.click('#layouts [data-layout='+layout+']')
            own=a.locator('#local').bounding_box()
            for surface in ['#orb','#local']:
                assert a.eval_on_selector(surface,"el=>getComputedStyle(el).backgroundColor") == 'rgb(239, 237, 248)'
            assert a.eval_on_selector('#search-label',"el=>getComputedStyle(el).color") == 'rgb(40, 36, 55)'
            core=a.locator('#orb b').bounding_box()
            label=a.locator('#search-label').bounding_box()
            if layout=='pip' and width<=800:
                assert label['y']+label['height']<=own['y'] or label['x']>=own['x']+own['width']
            assert label['y']>core['y']+core['height']
            stage=a.locator('#stage').bounding_box()
            for pos,size,mode in [('x','width','split'),('y','height','stacked')]:
                extent=(stage[size]-2)/2 if layout==mode else stage[size]
                if pos=='x':
                    for item in [core,label]:
                        assert abs(stage[pos]+extent/2-item[pos]-item[size]/2)<1
                assert stage[pos]<=label[pos] and label[pos]+label[size]<=stage[pos]+extent+1
                if mode==layout: assert own[pos]>=stage[pos]+extent
            if width in (320,375):
                assert a.is_disabled('#live-toggle')
                if width not in waiting_rows: waiting_rows[width]=mobile_row()
                assert mobile_row()==waiting_rows[width]
    counts(lobby,2,1)
    b=visit(url)
    connected(a)
    assert a.is_hidden("#orb")
    connected(b)
    counts(lobby,3,0)
    counts(b,3,0)
    for width in [1100,375,320]:
        a.set_viewport_size({'width':width,'height':740})
        a.wait_for_selector('#video-overlay #mic')
        stage=a.locator('#stage').bounding_box()
        local=a.locator('#local').bounding_box()
        mic=a.locator('#mic').bounding_box()
        stop=a.locator('#stop').bounding_box()
        nxt=a.locator('#next').bounding_box()
        if width>800: assert stop['width']==initial[width]['width']
        assert stop['y']==nxt['y'] and stop['x']+stop['width']<nxt['x']
        if width>800:
            assert 0<nxt['y']-stage['y']-stage['height']<=16
            assert abs(nxt['x']+nxt['width']-stage['x']-stage['width'])<1
        else:
            field=a.locator('#message').bounding_box()
            assert mobile_row()==waiting_rows[width]
            assert field['height']==48 and abs(field['y']+field['height']/2-stop['y']-stop['height']/2)<1
            assert 0<field['x']-nxt['x']-nxt['width']<=4
            assert abs(stop['x']-stage['x']-5)<1
        assert a.is_enabled('#next')
        badge=a.locator('#badge').bounding_box()
        assert a.locator('header > #badge .quality').count()==0
        assert a.is_visible('#emoji-toggle')==(width>800)
        assert abs(badge['x']+badge['width']/2-width/2)<1
        assert a.locator('#badge .connected').bounding_box()['width']<=1
        below=a.locator('#chat h2' if width>800 else '#messages').bounding_box()
        assert badge['y']+badge['height']<=below['y']
        a.click('#safety')
        assert a.eval_on_selector('#review','d=>d.scrollWidth<=d.clientWidth')
        assert a.inner_text('#who')=='Current partner'
        a.click('#cancel')
        assert 0<local['x']-stage['x']<=17
        assert 0<stage['y']+stage['height']-local['y']-local['height']<=17
        gear=a.locator('#open-devices').bounding_box()
        if width>800:
            assert 0<stage['x']+stage['width']-gear['x']-gear['width']<=20
            assert 0<stage['y']+stage['height']-gear['y']-gear['height']<=20
            a.mouse.move(0,0)
            a.wait_for_function("()=>getComputedStyle(document.querySelector('#controls')).opacity==='0'")
            a.hover('#stage')
            a.wait_for_function("()=>getComputedStyle(document.querySelector('#controls')).opacity==='1'")
            a.hover('#open-devices')
            a.mouse.move(0,0)
            a.wait_for_function("()=>getComputedStyle(document.querySelector('#controls')).opacity==='0'")
        else:
            assert 0<stage['x']+stage['width']-gear['x']-gear['width']<=16
            assert 0<stage['y']+stage['height']-gear['y']-gear['height']<=16
            a.click('#stage')
            a.wait_for_function("()=>getComputedStyle(document.querySelector('#controls')).opacity==='1'")
        assert a.evaluate('document.documentElement.scrollWidth<=innerWidth')
    a.evaluate('window.streams=[document.querySelector("#remote").srcObject,document.querySelector("#local").srcObject]')
    assert a.locator('#controls #layouts button').count()==3
    assert a.is_hidden('#title')
    for width,height in [(2048,1180),(1440,1000),(1366,768),(801,521),(375,812),(320,640),(844,390),(375,430),(667,375)]:
        a.set_viewport_size({'width':width,'height':height})
        desktop=width>800 and height>520
        a.wait_for_selector('#video-overlay #mic')
        anchors=['#chat','#compose','#mic','#cam','#stop','#next','#stage']
        fixed=[a.locator(s).bounding_box() for s in anchors]
        for layout in ['stacked','split','pip'] if desktop else ['stacked','split']:
            a.click('#stage')
            a.click('#layouts [data-layout='+layout+']')
            stage=a.locator('#stage').bounding_box()
            remote=a.locator('#remote').bounding_box()
            own=a.locator('#local').bounding_box()
            assert a.eval_on_selector_all('#remote' if layout=='pip' else 'video',"vs=>vs.every(v=>getComputedStyle(v).objectFit==='contain')")
            assert a.evaluate('document.documentElement.scrollWidth<=innerWidth')
            if desktop and layout=='pip':
                assert abs(own['height']-own['width']*0.75)<1,own
            if layout!='pip':
                axis,size=('y','height') if layout=='stacked' else ('x','width')
                assert abs(own[size]-remote[size])<1
                assert abs(own[axis]-remote[axis]-remote[size]-2)<1
            if desktop:
                assert fixed==[a.locator(s).bounding_box() for s in anchors],(width,height,layout)
                assert stage['width']>width*.55 and stage['height']>height*.65,stage
                if width>=1800:
                    assert fixed[0]["width"]>=590, fixed[0]
                assert a.evaluate('document.documentElement.scrollHeight<=innerHeight')
            assert a.is_hidden('#backdrop')
            for feed in ['#remote','#local']:
                assert a.eval_on_selector(feed,"v=>getComputedStyle(v).backgroundColor") == 'rgb(239, 237, 248)'
            if desktop:
                a.evaluate("document.documentElement.classList.add('dark')")
                try:
                    assert a.is_visible('#backdrop')
                finally:
                    a.evaluate("document.documentElement.classList.remove('dark')")
            for selector in ['#message','#send','#stop','#next','#mic','#cam','#safety']:
                assert a.eval_on_selector(selector,'b=>{const r=b.getBoundingClientRect();return r.height>0 && r.top>=0 && r.bottom<=innerHeight && r.right<=innerWidth}'),(width,height,selector,a.locator(selector).bounding_box())
            box=a.locator('#chat').bounding_box()
            if width>800:
                video=a.locator('#video-panel').bounding_box()
                assert video['x']+video['width']<=box['x'],(video,box)
                assert abs(box['y']-video['y'])<1 and abs(box['height']-video['height'])<1,(box,video)
            if not desktop:
                footer=a.locator('footer').bounding_box()
                assert footer and footer['y']+footer['height']<=height+1
                stop=a.locator('#stop').bounding_box()
                assert stop['y']+stop['height']<=footer['y']
                if height>=width:
                    assert abs(box['x']-stage['x'])<1 and abs(box['width']-stage['width'])<1
                    field=a.locator('#message').bounding_box()
                    assert abs(field['y']+field['height']/2-stop['y']-stop['height']/2)<1
                    mic=a.locator('#mic').bounding_box()
                    assert mic['y']+mic['height']<=stage['y']+stage['height']
            assert a.evaluate('streams.every((s,i)=>s===document.querySelectorAll("video")[i].srcObject)')
        print('Docked chat passed',width,height,flush=True)
    a.set_viewport_size({'width':375,'height':812})
    a.wait_for_function('()=>document.body.offsetHeight===812')
    divider=a.locator('#chat-divider')
    handle=divider.bounding_box()
    x,y=handle['x']+handle['width']/2,handle['y']+handle['height']/2
    chat_height=lambda: a.locator('#panel').bounding_box()['height']
    before_drag=chat_height()
    a.mouse.move(x,y)
    a.mouse.down()
    a.mouse.move(x,y+40,steps=5)
    a.mouse.up()
    assert abs(chat_height()-before_drag+40)<2
    assert int(a.evaluate("localStorage.getItem('hello.portraitChatHeight')"))==round(chat_height())
    divider.press('ArrowUp')
    assert abs(chat_height()-before_drag+24)<2
    def check_reaction_grid(page):
        page.click('#live-toggle')
        buttons=page.locator('#live-menu button')
        assert buttons.all_text_contents()==['👍','👏','❤️','😂','🎉','🔥','😍','😮','😢','😘','🤣','👋','💯','🌹','⭐']
        assert buttons.evaluate_all('''buttons=>{
          const boxes=buttons.map(b=>b.getBoundingClientRect());
          return new Set(boxes.map(r=>r.x)).size===5 && new Set(boxes.map(r=>r.y)).size===3 &&
            boxes.every((r,i)=>document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===buttons[i]);
        }''')
        page.keyboard.press('Escape')
        assert page.is_hidden('#live-menu') and page.is_enabled('#next')
    a.focus('#message')
    a.evaluate('''()=>{
      const log=document.querySelector('#messages');
      log.textContent='long conversation '.repeat(150);
      log.scrollTop=log.scrollHeight;
      Object.defineProperty(visualViewport,'height',{value:350,configurable:true});
      visualViewport.dispatchEvent(new Event('resize'));
    }''')
    for selector in ['#send','#stop','footer']:
        assert a.eval_on_selector(selector,'s=>s.getBoundingClientRect().bottom<=350')
    assert a.eval_on_selector('#messages','m=>m.scrollHeight>m.clientHeight')
    check_reaction_grid(a)
    a.evaluate('''()=>{
      document.querySelector('#messages').replaceChildren();
      delete visualViewport.height;
      visualViewport.dispatchEvent(new Event('resize'));
    }''')
    a.click('#stage')
    a.click('#layouts [data-layout=pip]')
    a.set_viewport_size({'width':1100,'height':730})
    a.fill('#message','Hi there')
    a.eval_on_selector('#message','el=>el.setSelectionRange(2,2)')
    a.click('#emoji-toggle')
    a.fill('#emoji-picker input','wave')
    a.click('#emoji-picker button[aria-label="👋"]')
    assert a.input_value('#message')=='Hi👋 there'
    picker=a.locator('#emoji-picker').bounding_box()
    assert picker['y']+picker['height']<a.locator('#compose').bounding_box()['y']
    a.fill('#emoji-picker input','joy')
    a.locator('#emoji-picker button[aria-label="😂"]').first.click()
    assert a.input_value('#message')=='Hi👋😂 there'
    assert a.is_visible('#emoji-picker')
    a.click('#message')
    assert a.is_hidden('#emoji-picker')
    a.fill('#message','private draft')
    expect_typing(b)
    expect_typing(a,False)
    assert 'private draft' not in b.inner_text('body')
    expect_typing(b,False)
    message(a,b,'Hello 👋',True)
    message(b,a,'<img src=x onerror=alert(1)>')
    message(a,b,'🥳🥲🫣😶‍🌫️',True)
    assert b.evaluate("""async () => {
        const faces=await document.fonts.load('16px "Chat Emoji"', '🥲🫣');
        return faces.length===1 && faces[0].status==='loaded';
    }""")
    for page in [a,b]:
        assert page.eval_on_selector('#messages',"""log=>{
            const last=log.lastElementChild;
            const emojis=last.querySelectorAll('.message-emoji');
            return emojis.length===4 && [...emojis].every(e=>getComputedStyle(e).fontSize==='26px') &&
                getComputedStyle(last).fontSize==='16px' &&
                last.textContent==='🥳🥲🫣😶‍🌫️' && last.getBoundingClientRect().top>=
                last.previousElementSibling.getBoundingClientRect().bottom;
        }""")
    own=a.locator('#messages .mine').last
    target=a.locator('#messages .bubble:not(.mine)').last
    a.click('#emoji-toggle')
    a.locator('#messages .bubble').first.dispatch_event('pointerover',{'pointerType':'mouse'})
    assert a.is_visible('#emoji-picker') and a.is_hidden('#reactions')
    a.click('#emoji-toggle')
    a.hover('#stage')
    own.hover()
    assert a.is_hidden('#reactions')
    assert own.get_attribute('aria-keyshortcuts') is None
    target.hover()
    a.locator('#reactions button').first.click()
    b.locator('#messages .mine').last.locator('.reaction-strip').filter(has_text='❤️').wait_for()
    target.locator('.reaction-strip .own').wait_for()
    a.hover('#stage')
    target.press('Enter')
    a.locator('#reactions button[aria-pressed=true]').press('Enter')
    b.locator('#messages .reaction-strip').wait_for(state='detached')
    # Live reactions reach both videos without adding a chat message.
    before=a.locator('#messages .bubble').count()
    check_reaction_grid(a)
    a.click('#live-toggle')
    a.click('#live-menu button[aria-label="Celebrate"]')
    for page in [a,b]:
        burst=page.locator('#live-effects span').filter(has_text='🎉')
        burst.nth(2).wait_for(timeout=2000)
        assert burst.count()==3
        assert burst.evaluate_all("items=>new Set(items.map(i=>i.style.left)).size===3")
        assert page.locator('#messages .bubble').count()==before
        page.fill('#message','unsent draft')
    expect_typing(a)
    expect_typing(b)
    a.evaluate('window.original=document.querySelector("#remote").srcObject')
    a.hover('#stage')
    a.click('#mic')
    assert a.get_attribute('#stop','title')=='Stop (Esc)'
    a.keyboard.press('Escape')
    a.get_by_role('button',name='Really?',exact=True).wait_for()
    assert a.is_enabled('#next')
    a.click('#message')
    assert a.inner_text('#stop')=='Stop'
    assert a.get_attribute('#next','title')=='Next (Double Esc)'
    before=a.locator('#next').bounding_box()
    a.keyboard.press('Escape')
    a.keyboard.press('Escape')
    waiting(a)
    waiting(b)
    assert before==a.locator('#next').bounding_box()
    counts(lobby,3,2)
    assert a.evaluate("original.getTracks().every(t=>t.readyState==='ended')")
    c=visit(url)
    connected(c)
    chosen,other=(a,b) if a.is_enabled('#next') else (b,a)
    connected(chosen)
    chosen.click('#safety')
    chosen.select_option('#who',label='Previous partner')
    chosen.uncheck('#block')
    assert chosen.is_disabled('#submit-review')
    chosen.select_option('#reason','spam')
    chosen.click('#submit-review')
    chosen.get_by_text('Report sent',exact=True).wait_for()
    counts(lobby,4,1)
    waiting(other)
    empty_chat(chosen)
    empty_chat(c)
    message(c,chosen,'Second chat')
    empty_chat(other)
    chosen.fill('#message','old match')
    expect_typing(c)
    empty_chat(other)
    c.click('#next')
    connected(other)
    connected(c)
    waiting(chosen)
    empty_chat(other)
    empty_chat(c)
    c.set_viewport_size({'width':320,'height':740})
    c.click('#safety')
    c.select_option('#who',label='Previous partner')
    c.select_option('#reason','harassment')
    c.click('#submit-review')
    c.get_by_text('Report sent · Partner blocked',exact=True).wait_for()
    message(other,c,'New partner')
    print('Typing, idle expiry, send and Next reset passed',flush=True)
    print('Two-way text, escaping, draft cleanup and immediate rematch isolation passed', flush=True)
    assert not a.eval_on_selector('#local','v=>v.srcObject.getAudioTracks()[0].enabled')
    a.hover('#stage')
    a.click('#mic')
    a.click('#cam')
    assert not a.eval_on_selector('#local','v=>v.srcObject.getVideoTracks()[0].enabled')
    a.click('#cam')
    def positions(page):
        return [page.locator(sel).bounding_box() for sel in ['#stop','#next']]
    c.set_viewport_size({'width':375,'height':850})
    other.set_viewport_size({'width':1100,'height':900})
    # Wait for the visual viewport resize before recording the bottom button positions.
    c.wait_for_function('()=>document.body.getBoundingClientRect().height===850')
    original={p:positions(p) for p in [c,other]}
    for p in original:
        p.evaluate('window.sameDocument=true')
    c.click('#stage')
    c.click('#mic')
    chosen.click('#stop')
    c.click('#stop')
    assert c.inner_text('#stop')=='Really?'
    c.click('#stop')
    waiting(other)
    counts(lobby,4,1)
    other.keyboard.press('Escape')
    counts(lobby,4,0)
    print('Live counts and lower-left self-view passed',flush=True)
    for page in [a,b,c]:
        assert page.is_visible('#actions') and page.is_disabled('#next')
        assert page.is_hidden('#layouts')
        assert page.locator('#stop').inner_text().strip()=='Start'
        assert page.is_hidden('#next') and page.is_visible('#stop')
        assert page.eval_on_selector('#local',"v=>v.srcObject.getTracks().every(t=>t.readyState==='ended')")
    print('Random matching, Next, previous partner exclusion, toggles and hang-up passed')
    for p in original:
        if p==c:
            start,nxt=positions(p)
            assert start['width']>original[p][0]['width']
            main=p.locator('main').bounding_box()
            assert abs(start['x']+start['width']-main['x']-main['width'])<1
        else:
            assert p.get_attribute('#stop','title')=='Start (Esc)'
            assert positions(p)[0]['width']==original[p][0]['width']
        if p==c: p.get_by_role('button',name='Start',exact=True).click()
        else: p.keyboard.press('Escape')
    for p in original:
        connected(p)
        assert p.evaluate('window.sameDocument')
        assert positions(p)==original[p], (positions(p),original[p])
        assert p.locator('#stop').inner_text().strip()=='Stop'
        empty_chat(p)
    counts(lobby,4,0)
    assert not c.eval_on_selector('#local','v=>v.srcObject.getAudioTracks()[0].enabled')
    other.keyboard.press('Escape')
    other.get_by_role('button',name='Really?',exact=True).wait_for()
    other.keyboard.press('Escape')
    waiting(c)
    c.click('#stop')
    counts(lobby,4,0)
    print('In-place desktop and mobile restarts passed')
    for p in [c,other]:
        p.click('#stop')
    connected(other)
    other.click('#safety')
    other.select_option('#reason','sexual')
    other.click('#submit-review')
    other.get_by_text('Report sent · Partner blocked',exact=True).wait_for()
    waiting(c)
    waiting(other)
    for p in [c,other]: p.click('#stop')
    counts(lobby,4,0)
    c.click('#stop')
    waiting(c)
    for blocked in [chosen,other]:
        blocked.click('#stop')
        counts(lobby,4,2)
        waiting(blocked)
        waiting(c)
        blocked.click('#stop')
        counts(lobby,4,1)
    print('Current and previous partner reports and blocks across restarts passed')
    browser.close()
