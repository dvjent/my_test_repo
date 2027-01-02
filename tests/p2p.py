"""Exercise both ICE routes with disposable local browsers and a loopback-only relay."""
from age import enter_chat_site
import os, subprocess, tempfile, secrets, hashlib, time, urllib.request
from pathlib import Path
from inputs import devices, switches, restart
from playwright.sync_api import sync_playwright,expect

url='http://localhost:3491'
password=secrets.token_hex(24)
salt=secrets.token_hex(16)
digest=hashlib.scrypt(password.encode(),salt=salt.encode(),n=16384,r=8,p=1,dklen=32).hex()
image=os.environ['IMAGE']
relay_image=next(line.split('=',1)[1] for line in Path('deploy/enable-turn').read_text().splitlines() if line.startswith('image='))

def start(image,*args,command=()):
    return subprocess.check_output(['docker','run','-d','--rm','--network','host',
        '--user',f'{os.getuid()}:{os.getgid()}','--mount',f'type=bind,src={directory},dst=/data',
        *args,image,*command],text=True).strip()

def bandwidth(pages,mode):
    # Compare the same synthetic capture in two Chrome tabs. Sum both
    # receivers' RTP payload, excluding headers, signaling and network overhead.
    def sample(p):
        return p.evaluate("""async()=>{
          const reports=await Promise.all((window.transports||[window.pc]).map(pc=>pc.getStats()));
          const inbound=reports.flatMap(r=>[...r.values()]).filter(r=>r.type==='inbound-rtp');
          const bytes=kind=>inbound.filter(r=>r.kind===kind).reduce((n,r)=>n+r.bytesReceived,0);
          const routes=reports.map(stats=>{
            const selected=[...stats.values()].find(r=>r.type==='transport' && r.selectedCandidatePairId);
            const pair=stats.get(selected.selectedCandidatePairId);
            return [pair.localCandidateId,pair.remoteCandidateId].map(id=>stats.get(id).candidateType);
          });
          return {audio:bytes('audio'),video:bytes('video'),time:performance.now(),routes};
        }""")
    pages[0].wait_for_timeout(2000)
    start=[sample(p) for p in pages]
    for interval in range(3):
        pages[0].wait_for_timeout(5000)
        end=[sample(p) for p in pages]
        kbps=0
        for a,b in zip(start,end):
            assert b['routes']==a['routes']
            for pair in b['routes']:
                assert ('relay' in pair)==(mode=='turn'),pair
            for key in ('audio','video'):
                assert b[key]>a[key],(a,b)
                kbps+=8*(b[key]-a[key])/(b['time']-a['time'])
        print('Bandwidth sample',mode,interval+1,'received kbps',round(kbps,2),
              'estimated server egress kbps',0 if mode=='direct' else round(kbps,2),flush=True)
        start=end

def chat(relay):
    pages=[]
    for width in [375,1100]:
        p=browser.new_page(viewport={'width':width,'height':800})
        pages.append(p)
        p.add_init_script("window.confirm=()=>{throw Error('Unexpected popup')}")
        p.add_init_script("""window.RTCPeerConnection=class extends RTCPeerConnection {
          constructor(config){super({...config,%s});window.pc??=this}
        }"""%("iceTransportPolicy:'relay'" if relay else "iceServers:[]"))
        devices(p)
        enter_chat_site(p,url)
        p.click('#stop')
    for p in pages:
        expect(p.locator('#badge')).to_have_text('Connected',timeout=18000)
        kind=p.evaluate("""async()=>{
          const stats=await pc.getStats();
          const pair=[...stats.values()].find(r=>r.type==='candidate-pair'&&r.nominated);
          return [pair.localCandidateId,pair.remoteCandidateId].map(id=>stats.get(id).candidateType);
        }""")
        # Peer-reflexive addresses are direct too. No TURN servers are configured in that case.
        if relay: assert kind[0]=='relay',kind
        else: assert all(x in ('host','prflx','srflx') for x in kind),kind
        assert p.eval_on_selector('#remote','v=>v.videoWidth>0 && v.srcObject.getAudioTracks().length===1')
    bandwidth(pages,'turn' if relay else 'direct')
    switches(pages[0],True)
    if relay:
        admin.select_option('#mode','mediasoup')
        admin.click('#apply')
        expect(admin.locator('#mode-status')).to_contain_text('Mediasoup active')
        assert pages[0].evaluate("pc.connectionState==='connected'")
    pages[0].fill('#message','hello')
    pages[0].press('#message','Enter')
    expect(pages[1].locator('.bubble')).to_have_text('hello')
    pages[0].click('#next')
    for p in pages:
        expect(p.locator('#search-label')).to_be_visible()
        assert p.evaluate("pc.connectionState==='closed'")
    pages[1].close()
    restart(pages[0])
    pages[0].close()
    print('Verified media, chat and Next over',kind,flush=True)

def mediasoup_call(firefox, relay, benchmark=False):
    pages=[]
    try:
        for engine in (browser,firefox):
            p=engine.new_page()
            pages.append(p)
            p.add_init_script("""window.transports=[];
              window.RTCPeerConnection=class extends RTCPeerConnection {
                constructor(config){
                  const monitored=config?.iceServers?.some(s=>String(s.urls).startsWith('turn:'));
                  super(monitored && NO_RELAY ? {...config,iceServers:[]} : monitored && FORCE_RELAY ? {...config,iceTransportPolicy:'relay'} : config);
                  if(monitored) transports.push(this);
                }
              }""".replace('NO_RELAY',str(benchmark).lower()).replace('FORCE_RELAY','true' if relay else 'false'))
            devices(p)
            enter_chat_site(p,url)
            p.click('#stop')
        for p in pages:
            # Mediasoup uses separate send and receive transports.
            expect(p.locator('#route')).to_have_count(0)
            expect(p.locator('#badge')).to_have_text('Connected',timeout=23000)
            p.wait_for_function("""()=>transports.length===2 &&
                transports.every(pc=>pc.connectionState==='connected') &&
                document.querySelector('#remote').videoWidth>0""",timeout=12000)
            p.eval_on_selector('#remote', """v=>{
                window.rendered=0;
                function count(){ rendered++; v.requestVideoFrameCallback(count); }
                v.requestVideoFrameCallback(count);
            }""")
        if benchmark:
            bandwidth(pages,'mediasoup')
            return
        switches(pages[0],False)
        # Confirm both directions stay active and receive fresh audio and video.
        def sample(p):
            return p.evaluate("""async()=>{
              const stats=await Promise.all(transports.map(pc=>pc.getStats()));
              const paths=stats.map(s=>{
                const rows=[...s.values()];
                const selected=rows.find(r=>r.type==='transport' && r.selectedCandidatePairId);
                const pair=s.get(selected?.selectedCandidatePairId) ||
                  rows.find(r=>r.type==='candidate-pair' && r.nominated && r.state==='succeeded');
                return s.get(pair?.localCandidateId)?.candidateType;
              });
              const media=stats.flatMap(s=>[...s.values()]).filter(r=>r.type==='inbound-rtp');
              const bytes=kind=>media.filter(r=>(r.kind||r.mediaType)===kind)
                .reduce((n,r)=>n+(r.bytesReceived||0),0);
              return {paths,audio:bytes('audio'),video:bytes('video'),rendered:window.rendered};
            }""")
        initial=[sample(p) for p in pages]
        pages[0].wait_for_timeout(6000)
        results=[sample(p) for p in pages]
        for name,result in zip(['Chrome','Firefox'],results):
            print(name,'mediasoup', 'forced TURN' if relay else 'automatic ICE',result,flush=True)
        for old,result in zip(initial,results):
            assert all(result[k]>old[k] for k in ['audio','video','rendered']), (old,result)
            assert all(result['paths'])
            if relay: assert result['paths']==['relay','relay']
        pages[0].fill('#message','Firefox and Chrome')
        pages[0].press('#message','Enter')
        expect(pages[1].locator('.bubble')).to_have_text('Firefox and Chrome')
        pages[1].click('#next')
        for p in pages:
            expect(p.locator('#search-label')).to_be_visible()
            assert p.evaluate("transports.every(pc=>pc.signalingState==='closed')")
    finally:
        for p in pages: p.close()

with tempfile.TemporaryDirectory() as directory, sync_playwright() as pw:
    key=secrets.token_hex(32)
    Path(directory,'relay.env').write_text('TURN_CREDENTIAL='+key+'\n')
    Path(directory,'test.conf').write_text('listening-ip=127.0.0.1\nrelay-ip=127.0.0.1\nrealm=localhost\nno-tls\nallow-loopback-peers\nlt-cred-mech\nuser=chattoo1:'+key+'\nuserdb=/tmp/turn.db\npidfile=/tmp/turn.pid\n')
    os.environ['ADMIN_HASH']=salt+':'+digest
    ids=[]
    try:
        ids.append(start(relay_image,'--entrypoint','turnserver',command=['-c','/data/test.conf']))
        ids.append(start(image,'--env-file',directory+'/relay.env','-e','ADMIN_HASH','-e','TURN_HOST=127.0.0.1','-e','PORT=3491','-e','MEDIA_PORT=43491'))
        for _ in range(60):
            try:
                urllib.request.urlopen(url,timeout=1).close()
                break
            except OSError:time.sleep(.1)
        browser=pw.chromium.launch(executable_path=os.environ['CHROME'],args=['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'])
        admin=browser.new_page(viewport={'width':320,'height':740})
        admin.goto(url+'/admin')
        admin.fill('#email','admin@omegle18.me')
        admin.fill('#password',password)
        admin.click('#login button[type=submit]')
        expect(admin.locator('#dashboard')).to_be_visible()
        expect(admin.locator('#mode')).to_have_value('mediasoup')
        admin.click('#test-turn')
        for protocol in ['udp','tcp']:
            expect(admin.locator('#browser-'+protocol)).to_have_text('Healthy',timeout=16000)
        admin.wait_for_function("""async()=>{
          const state=await (await fetch('/turn-health')).json();
          return !!state.checkedAt;
        }""",polling=500,timeout=26000)
        admin.reload()
        for protocol in ['udp','tcp']:
            expect(admin.locator('#server-'+protocol)).to_have_text('Healthy',timeout=35000)
        expect(admin.locator('#mode')).to_have_value('mediasoup')
        assert admin.evaluate('document.documentElement.scrollWidth<=innerWidth')
        print('Authenticated server and browser TURN checks passed',flush=True)
        admin.select_option('#mode','p2p')
        admin.click('#apply')
        expect(admin.locator('#mode-status')).to_contain_text('P2P active',timeout=16000)
        admin.reload()
        expect(admin.locator('#mode')).to_have_value('p2p')
        def connections():
            return admin.evaluate("async()=>await request('connections')")
        chat(False)
        assert connections()['p2p']['direct']==1,connections()
        assert sum(d['chats'] for d in connections()['engagement']['days'])>=1
        chat(True)
        assert connections()['p2p']['turn']==1,connections()
        mediasoup_call(browser,False,benchmark=True)
        firefox=pw.firefox.launch(firefox_user_prefs={'media.navigator.streams.fake':True,
            'media.navigator.permission.disabled':True,'media.peerconnection.ice.loopback':True})
        print('Chrome',browser.version,'Firefox',firefox.version,flush=True)
        mediasoup_call(firefox,False)
        mediasoup_call(firefox,True)
        summary=connections()
        assert summary['mediasoup']['turn']>=1 and summary['mediasoup']['bytes']>0,summary
        admin.click('#refresh')
        expect(admin.locator('#connection-stats')).to_contain_text('kbps')
        print('Connection analytics passed',summary,flush=True)
        firefox.close()
        browser.close()
    finally:
        if ids: subprocess.run(['docker','kill',*ids],check=False)
