"""Run from the repository after npm run build."""
import hashlib, os, secrets, subprocess, tempfile, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

origin='http://localhost:3394'
address='admin@omegle18.me'
initial=secrets.token_hex(20)
salt=secrets.token_hex(16)
digest=hashlib.scrypt(initial.encode(),salt=salt.encode(),n=16384,r=8,p=1,dklen=32).hex()
def start():
    env=dict(os.environ,PORT='3394',MEDIA_PORT='40394',ADMIN_HASH=salt+':'+digest,
        MODERATION_DB=directory+'/test.sqlite',ANNOUNCED_ADDRESS='',OUTBOX=str(outbox),
        SMTP_SECURE='false',SMTP_HOST='mail.invalid',SMTP_USER='sample',SMTP_PASS='dummy',SMTP_PORT='587')
    cmd=['node','--import','./tests/recovery-mail.mjs','server.js']
    if os.getenv('MODERATION_TEST_IMAGE'):
        cmd=['docker','run','--rm','--network','host','--user',f'{os.getuid()}:{os.getgid()}',
            '-v',directory+':'+directory,'-v',str(Path('tests').resolve())+':/app/tests:ro',
            '--name','recovery-test']
        for key in ['OUTBOX','PORT','MEDIA_PORT','ADMIN_HASH','MODERATION_DB','SMTP_HOST',
                    'SMTP_SECURE','SMTP_PORT','SMTP_USER','SMTP_PASS']:
            cmd+=['-e',key]
        cmd+=[os.environ['MODERATION_TEST_IMAGE'],'node','--import','./tests/recovery-mail.mjs','server.js']
    proc=subprocess.Popen(cmd,env=env)
    for _ in range(100):
        try:
            urllib.request.urlopen(origin,timeout=1).close()
            return proc
        except OSError: time.sleep(.1)
    stop(proc)
    raise RuntimeError('Startup failed')

def stop(proc):
    if os.getenv('MODERATION_TEST_IMAGE'):
        subprocess.run(['docker','kill','recovery-test'],check=True)
    else:
        proc.kill()
    proc.wait(timeout=15)
def post(p,action,data):
    return p.evaluate("""async ([action,data])=>(await fetch('/admin/api/'+action,
      {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})).status""",[action,data])
def login(p,password):
    p.goto(origin+'/admin')
    p.fill('#email',address.upper())
    p.fill('#password',password)
    p.click('#login button[type=submit]')
    expect(p.locator('#dashboard')).to_be_visible()
def link():
    q.goto(origin+'/admin')
    q.click('#forgot')
    q.fill('#recovery-email',address)
    q.click('#recovery button:first-of-type')
    expect(q.locator('#status')).to_contain_text('check your inbox')
    url=outbox.read_text().replace('https://omegle18.me',origin)
    outbox.unlink()
    return url
def update(value):
    q.fill('#new-password',value)
    q.fill('#confirm',value)
    q.click('#update button:first-of-type')
    expect(q.locator('#status')).to_contain_text('Password updated')

with tempfile.TemporaryDirectory() as directory,sync_playwright() as pw:
    outbox=Path(directory,'mail')
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'))
    p=browser.new_page()
    q=browser.new_page(viewport={'width':320,'height':650})
    proc=start()
    try:
        login(p,initial)
        q.goto(origin+'/admin')
        assert post(q,'login',dict(password=initial))==401
        assert post(q,'login',dict(email='other@example.com',password=initial))==401
        assert post(q,'forgot',dict(email='other@example.com'))==202 and not outbox.exists()
        first=link()
        assert post(q,'forgot',dict(email=address))==202 and not outbox.exists()
        Path(directory,'mail.expired').touch()
        second=secrets.token_hex(20)
        assert post(q,'reset',dict(token=first.split('=')[-1],newPassword=second))==410
        url=link()
        q.goto(url)
        expect(q.locator('#update')).to_be_visible()
        assert '#' not in q.url
        update(second)
        assert post(p,'reports',{})==401
        assert post(q,'reset',dict(token=url.split('=')[-1],newPassword=initial))==410
        assert post(q,'login',dict(email=address,password=initial))==401
        login(q,second)
        q.click('#change')
        assert post(q,'change',dict(password='wrong',newPassword=initial))==422
        q.fill('#current',second)
        third=secrets.token_hex(20)
        update(third)
        stop(proc)
        proc=start()
        login(q,third)
        assert post(p,'login',dict(email=address,password=initial))==401
        print('Email login, reset, expiry, replay, throttling, revocation and persistent password change passed')
    finally:
        stop(proc)
        browser.close()
