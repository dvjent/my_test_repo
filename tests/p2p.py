"""Exercise both ICE routes with disposable local browsers and a loopback-only relay."""
import os, subprocess, tempfile, secrets, hashlib, time, urllib.request
from pathlib import Path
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

def chat(relay):
    pages=[]
    for width in widths:
        p=(browser if width==375 else firefox).new_page(viewport={'width':width,'height':800})
        pages.append(p)
        p.on('dialog',lambda d:d.accept())
        p.add_init_script("""window.RTCPeerConnection=class extends RTCPeerConnection {
          constructor(config){super({...config,%s});window.pc=this}
        }"""%("iceTransportPolicy:'relay'" if relay else "iceServers:[]"))
        p.on('console',lambda msg,w=width: print(w,msg.text[:200]) if msg.type in ['warning','error','log'] else None)
        p.on('pageerror',lambda err:print(str(err)[:180]))
        p.goto(url)
        p.click('#stop')
    for p in pages:
        expect(p.locator('#badge')).to_have_text('Connected',timeout=18000)
        p.wait_for_timeout(3000)
        print('after 3s',p.locator('#badge').inner_text(),p.evaluate('pc.connectionState'))
        kind=p.evaluate("""async()=>{
          const stats=await pc.getStats();
          const pair=[...stats.values()].find(r=>r.type==='candidate-pair'&&r.nominated);
          return [pair.localCandidateId,pair.remoteCandidateId].map(id=>stats.get(id).candidateType);
        }""")
        # Peer-reflexive addresses are direct too. No TURN servers are configured in that case.
        if relay: assert kind[0]=='relay',kind
        else: assert all(x in ('host','prflx','srflx') for x in kind),kind
        assert p.eval_on_selector('#remote','v=>v.videoWidth>0 && v.srcObject.getAudioTracks().length===1')
    if relay and widths[0]==1100:
        admin.select_option('#mode','mediasoup')
        admin.click('#apply')
        expect(admin.locator('#mode-status')).to_contain_text('Mediasoup active')
        assert pages[0].evaluate("pc.connectionState==='connected'")
    pages[0].fill('#message','hello')
    pages[0].press('#message','Enter')
    expect(pages[1].locator('.bubble')).to_have_text('hello')
    pages[0].click('#next')
    for p in pages:
        expect(p.locator('#badge')).to_have_text('Searching…')
        assert p.evaluate("pc.connectionState==='closed'")
        p.close()
    print('Verified media, chat and Next over',kind,flush=True)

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
        firefox=pw.firefox.launch(firefox_user_prefs={'media.navigator.streams.fake':True,'media.navigator.permission.disabled':True,'media.peerconnection.ice.loopback':True})
        admin=browser.new_page(viewport={'width':320,'height':740})
        admin.goto(url+'/admin')
        admin.fill('#password',password)
        admin.click('#login button')
        expect(admin.locator('#dashboard')).to_be_visible()
        expect(admin.locator('#mode')).to_have_value('mediasoup')
        print('mediasoup')
        for engine in [browser,firefox]:
            page=engine.new_page()
            page.add_init_script("""window.pcs=[]; window.RTCPeerConnection=class extends RTCPeerConnection {
              constructor(config){super(config);pcs.push(this)}
            }""")
            page.on('console',lambda msg:print(msg.text[:160]) if msg.type in ['error','log'] else None)
            page.goto(url)
            page.on('dialog',lambda d:d.accept())
            page.click('#stop')
        page.wait_for_timeout(12000)
        for engine in [browser,firefox]:
            page=engine.contexts[-1].pages[0]
            print(page.inner_text('#route'),page.inner_text('#badge'),page.inner_text('#intro'))
            print(page.evaluate("""async()=>Promise.all(pcs.map(async pc=>{
                const stats=await pc.getStats();
                const pair=[...stats.values()].find(r=>r.type==='candidate-pair' && r.nominated);
                return [pc.connectionState,stats.get(pair?.localCandidateId)?.candidateType,document.querySelector('#remote').videoWidth]
            }))"""))
            assert page.inner_text('#badge')=='Connected'
            assert page.evaluate("document.querySelector('#remote').videoWidth>0")
        browser.close()
    finally:
        if ids: subprocess.run(['docker','kill',*ids],check=False)
