"""End-to-end translation with a loopback-only LibreTranslate fixture."""
from age import enter_chat_site
import os, json, secrets, hashlib, subprocess, threading, tempfile, time, urllib.request
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright,expect

codes='en es pt fr ar ru hi zh de tr'.split()
requests=[]
key=secrets.token_hex(16)
release=threading.Event()
class Fixture(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def respond(self,value):
        self.send_response(200)
        self.send_header('Content-Type','application/json')
        self.end_headers()
        try: self.wfile.write(json.dumps(value).encode())
        except (BrokenPipeError,ConnectionResetError): pass
    def do_GET(self):
        assert self.path=='/languages'
        self.respond([dict(code=c,targets=codes) for c in codes])
    def do_POST(self):
        data=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert self.path=='/translate' and data['api_key']==key and data['source'] in ('auto','es','en')
        text=data['q']
        requests.append((text,data['target']))
        if text=='fail': return self.send_error(503)
        if text=='late': release.wait(8)
        self.respond(dict(translatedText=data['target']+' '+text))

url='http://localhost:3497'
password=secrets.token_hex(20)
salt=secrets.token_hex(16)
digest=hashlib.scrypt(password.encode(),salt=salt.encode(),n=16384,r=8,p=1,dklen=32).hex()
def send(p,text):
    p.fill('#message',text)
    p.press('#message','Enter')
def login():
    admin.goto(url+'/admin')
    admin.fill('#email','admin@omegle18.me')
    admin.fill('#password',password)
    admin.click('#login button[type=submit]')
    admin.wait_for_selector('#dashboard')
def save():
    with admin.expect_response('**/admin/api/translation') as response:
        admin.click('#save-translation')
    assert response.value.json()['saved']
def start():
    proc=subprocess.Popen(['node','server.js'],env=env)
    for _ in range(80):
        try:
            urllib.request.urlopen(url,timeout=1).close()
            return proc
        except OSError: time.sleep(.1)
    proc.kill()
    raise RuntimeError('Startup failed')
with tempfile.TemporaryDirectory() as directory,ThreadingHTTPServer(('127.0.0.1',0),Fixture) as fixture,sync_playwright() as pw:
    threading.Thread(target=fixture.serve_forever,daemon=True).start()
    env=dict(os.environ,PORT='3497',MEDIA_PORT='43497',ADMIN_HASH=salt+':'+digest,
        MODERATION_DB=directory+'/test.sqlite',ANNOUNCED_ADDRESS='',LIBRETRANSLATE_API_KEY=key,
        LIBRETRANSLATE_URL='http://127.0.0.1:'+str(fixture.server_port))
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),args=[
        '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    admin=browser.new_page(viewport=dict(width=320,height=700))
    a,b=browser.new_page(),browser.new_page(viewport=dict(width=320,height=568))
    a.set_extra_http_headers({'X-Real-IP':'2001:4860:4860::8888'})
    b.set_extra_http_headers({'X-Real-IP':'81.2.69.142'})
    proc=start()
    try:
        login()
        expect(admin.locator('#translation-enabled')).not_to_be_checked()
        expect(admin.locator('#translation-targets input:checked')).to_have_count(10)
        for p in [a,b]:
            enter_chat_site(p,url)
            p.click('#stop')
        expect(a.locator('#next')).to_be_enabled(timeout=15000)
        expect(a.locator('#translation-bar')).to_be_hidden()
        send(a,'before')
        expect(b.locator('.bubble')).to_have_text('before')
        assert not requests
        admin.click('#test-translation')
        expect(admin.locator('#translation-health')).to_contain_text('Test passed')
        expect(a.locator('#translation-bar')).to_be_hidden()
        admin.fill('#translation-concurrency','1')
        admin.check('#translation-enabled')
        save()
        expect(b.locator('#reading option')).to_have_count(10)
        expect(b.locator('#auto-translate')).to_have_attribute('aria-pressed','false')
        count=len(requests)
        send(a,'off')
        expect(b.locator('.bubble').last).to_have_text('off')
        assert len(requests)==count
        for p,code in [(a,'en'),(b,'es')]:
            p.click('#stage')
            p.click('#open-devices')
            expect(p.locator('#reading')).to_be_hidden()
            p.click('#live-topics-tab')
            expect(p.locator('#reading')).to_be_hidden()
            p.click('#live-chat-tab')
            p.select_option('#reading',code)
            assert p.eval_on_selector('#devices','e=>e.scrollWidth<=e.clientWidth')
            p.click('#devices-done')
            p.click('#auto-translate')
            expect(p.locator('#auto-translate')).to_have_attribute('aria-pressed','true')
            assert p.eval_on_selector('#translation-bar','e=>e.scrollWidth<=e.clientWidth')
            assert p.eval_on_selector('#compose','e=>e.getBoundingClientRect().bottom<=innerHeight+1')
        send(a,'<img> hello')
        expect(b.locator('.translated')).to_contain_text('es <img> hello')
        assert not b.locator('.bubble img').count()
        send(b,'hola')
        expect(a.locator('.translated')).to_contain_text('en hola')
        b.click('#auto-translate')
        count=len(requests)
        send(a,'Un mensaje sin traducir')
        expect(b.locator('.bubble').last).to_have_text('Un mensaje sin traducir')
        assert len(requests)==count
        b.click('#auto-translate')
        send(a,'fail')
        expect(b.locator('.translated').last).to_have_text('Translation unavailable')
        send(a,'late')
        expect(b.locator('.translated').last).to_have_text('Translating…')
        b.click('#next')
        expect(b.locator('.bubble')).to_have_count(0)
        release.set()
        a.close()
        b.reload()
        expect(b.locator('#reading')).to_have_value('es')
        expect(b.locator('#language option')).to_have_count(121)
        b.click('#setup-gear')
        expect(b.locator('#reading')).to_be_hidden()
        b.click('#setup-chat-tab')
        expect(b.locator('#reading')).to_be_visible()
        b.click('#setup-done')
        b.click('#stop')
        c=browser.new_page(extra_http_headers={'X-Real-IP':'81.2.69.142'})
        enter_chat_site(c,url)
        c.click('#stop')
        expect(b.locator('#badge img')).to_have_attribute('src','/flags/GB.svg',timeout=15000)
        expect(b.locator('#auto-translate')).to_be_hidden()
        count=len(requests)
        send(c,'Never translate this same-country message')
        expect(b.locator('.bubble')).to_have_text('Never translate this same-country message')
        assert len(requests)==count
        c.close()
        expect(b.locator('#next')).to_be_disabled()
        d=browser.new_page(extra_http_headers={'X-Real-IP':'80.12.0.1'})
        enter_chat_site(d,url)
        d.click('#stop')
        expect(b.locator('#auto-translate')).to_be_visible(timeout=15000)
        expect(b.locator('#auto-translate')).to_have_attribute('aria-pressed','true')
        send(d,'hello again')
        expect(b.locator('.translated')).to_contain_text('es hello again')
        d.close()
        proc.kill()
        proc.wait(10)
        proc=start()
        admin.reload()
        expect(admin.locator('#dashboard')).to_be_visible()
        expect(admin.locator('#translation-enabled')).to_be_checked()
        expect(admin.locator('#translation-concurrency')).to_have_value('1')
        expect(admin.locator('#translation-stats')).to_contain_text('Cache hits')
        admin.uncheck('#translation-enabled')
        save()
        b.reload()
        expect(b.locator('#translation-settings')).to_be_hidden()
        print('Disabled by default, admin test, opt-in, desktop/mobile translation, fallback, Next, persistence and disable passed')
    finally:
        release.set()
        proc.kill()
        proc.wait()
        browser.close()
        fixture.shutdown()
