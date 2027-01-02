"""Inject transport state changes, then verify real ICE renegotiation and playback."""
from age import enter_chat_site
import json,os,sqlite3,subprocess,tempfile,urllib.request,time
from playwright.sync_api import sync_playwright,expect

url='http://localhost:3498'
def run(browser,mode,directory):
    path=directory+'/'+mode+'.sqlite'
    with sqlite3.connect(path) as db:
        db.execute('CREATE TABLE settings(name TEXT PRIMARY KEY,value TEXT NOT NULL)')
        db.execute("INSERT INTO settings VALUES('media',?)",('p2p' if mode=='p2p' else 'mediasoup',))
        if mode=='adaptive':
            settings=dict(profile='high',desktop=720,mobile=720,fps=30,adaptive=True,recovery=4)
            db.execute("INSERT INTO settings VALUES('videoQualityV2',?)",(json.dumps(settings),))
    env=dict(os.environ,PORT='3498',MEDIA_PORT='43498',MODERATION_DB=path,
        TURN_HOST='127.0.0.1',TURN_CREDENTIAL='loopback-only',ANNOUNCED_ADDRESS='')
    if os.getenv('QUALITY_IMAGE'):
        proc=subprocess.check_output(['docker','run','-d','--rm','--network','host',
            '--user',f'{os.getuid()}:{os.getgid()}','--mount',f'type=bind,src={directory},dst=/data',
            '-e','PORT','-e','MEDIA_PORT','-e','TURN_HOST','-e','TURN_CREDENTIAL',
            '-e','MODERATION_DB=/data/'+mode+'.sqlite',os.environ['QUALITY_IMAGE']],env=env,text=True).strip()
    else:
        proc=subprocess.Popen(['node','server.js'],env=env)
    pages=[]
    try:
        for _ in range(80):
            try:
                urllib.request.urlopen(url,timeout=1).close()
                break
            except OSError:time.sleep(.1)
        for width in [375,1250]:
            p=browser.new_page(viewport={'width':width,'height':800},has_touch=width==375)
            p.set_default_timeout(12000)
            p.add_init_script("""window.links=[];
              Object.defineProperty(navigator,'hardwareConcurrency',{value:8});
              window.RTCPeerConnection=class extends RTCPeerConnection {
                constructor(config){super({...config,iceServers:[]});links.push(this)}
              };
              window.fragment=pc=>pc.remoteDescription.sdp.match(/a=ice-ufrag:([^\\s]+)/)[1];
            """)
            pages.append(p)
            enter_chat_site(p,url)
            p.click('#stop')
        for p in pages:
            p.wait_for_selector('#stage.paired')
            expect(p.locator('#badge')).to_have_text('Connected')
            expect(p.locator('.quality')).to_have_count(0)
            p.evaluate("()=>{window.links=links.filter(pc=>pc.signalingState!=='closed')}")
            assert p.evaluate("links.length")== (1 if mode=='p2p' else 2)
            p.wait_for_function("""()=>links.some(pc=>pc.getSenders().some(s=>
                s.track?.kind==='video' && s.getParameters().encodings[0]?.maxBitrate>0))""")
        pages[0].fill('#message','Keep this chat')
        pages[0].press('#message','Enter')
        expect(pages[1].locator('.bubble')).to_have_text('Keep this chat')
        for i,p in enumerate(pages):
            p.evaluate("""i=>{
              window.link=links[i%links.length];
              window.initial=fragment(link);
              Object.defineProperty(link,'connectionState',{configurable:true,value:'failed'});
              link.dispatchEvent(new Event('connectionstatechange'));
              delete link.connectionState;
            }""",i)
            p.wait_for_function("()=>fragment(link)!==initial && link.connectionState==='connected'")
            # Chromium may retain connected state throughout a seamless ICE restart.
            p.evaluate("link.dispatchEvent(new Event('connectionstatechange'))")
            expect(p.locator('#badge')).to_have_text('Connected')
            for page in pages:
                expect(page.locator('.bubble')).to_have_text('Keep this chat')
                page.evaluate("""()=>{window.framesSeen=0;function frame(){
                  if(++framesSeen<3) document.querySelector('#remote').requestVideoFrameCallback(frame)
                }document.querySelector('#remote').requestVideoFrameCallback(frame)}""")
                page.wait_for_function('()=>framesSeen>=3')
        # Simulate constrained uplink feedback, then check the real sender.
        pages[0].evaluate("""()=>{
          window.sender=links.flatMap(pc=>pc.getSenders()).find(s=>s.track?.kind==='video');
          for(const pc of links){
            const stats=pc.getStats.bind(pc);
            pc.getStats=async()=>{
              const rows=new Map(await stats());
              if(!window.restoreVideo) rows.set('loss',{type:'remote-inbound-rtp',fractionLost:.2});
              else for(const [key,row] of rows){
                if(row.type==='remote-inbound-rtp') rows.set(key,{...row,fractionLost:0,roundTripTime:.01,jitter:0});
                if(row.type==='candidate-pair') rows.set(key,{...row,availableOutgoingBitrate:3000000,currentRoundTripTime:.01});
              }
              return rows;
            };
          }
        }""")
        if mode=='p2p':
            pages[0].wait_for_function("()=>sender.getParameters().encodings[0].maxBitrate===180000")
        elif mode=='mediasoup':
            pages[0].wait_for_timeout(2600)
            for page in pages:
                assert page.evaluate("""()=>{
                  const sender=links.flatMap(pc=>pc.getSenders()).find(s=>s.track?.kind==='video');
                  const {width,height}=sender.track.getSettings(),layers=sender.getParameters().encodings;
                  return width===640 && height===480 && layers.length===1 && layers[0].active &&
                    layers[0].maxBitrate===1500000 && layers[0].maxFramerate===30;
                }""")
        else:
            pages[0].wait_for_function("""()=>{
              const layers=sender.getParameters().encodings;
              return layers.length>=2 && layers[0].active && layers.at(-1).maxBitrate===1800000 &&
                layers.slice(1).every(layer=>!layer.active)
            }""")
            pages[0].evaluate('window.restoreVideo=true')
            pages[0].wait_for_function("()=>sender.getParameters().encodings.at(-1).active",timeout=45000)
            caps=pages[1].evaluate("""()=>links.flatMap(pc=>pc.getSenders()).find(s=>s.track?.kind==='video')
              .getParameters().encodings.map(e=>e.maxBitrate)""")
            assert caps in ([250000,900000,2500000],[300000,2500000]),caps
        expect(pages[0].locator('.quality')).to_have_count(0)
        pages[0].click('#next')
        for page in pages:
            page.wait_for_selector('#search-label')
            assert page.locator('.quality').count()==0
        print(mode,'video sender limits, ICE rotation, chat continuity and cleanup passed',flush=True)
    finally:
        for p in pages:p.close()
        if isinstance(proc,str):
            subprocess.run(['docker','kill',proc],check=True)
        else:
            proc.kill()
            proc.wait()

with tempfile.TemporaryDirectory() as folder,sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--allow-loopback-in-peer-connection','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    for mode in ['p2p','mediasoup','adaptive']:run(browser,mode,folder)
