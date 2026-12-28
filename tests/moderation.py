"""Exercise the admin UI and restart with the same SQLite database."""
import hashlib, os, secrets, subprocess, tempfile, time, urllib.request, json
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
url='http://localhost:3389'
password=secrets.token_hex(20)
salt=secrets.token_hex(16)
digest=hashlib.scrypt(password.encode(),salt=salt.encode(),n=16384,r=8,p=1,dklen=32).hex()
def start():
    env=dict(os.environ,PORT='3389',MEDIA_PORT='40389',ADMIN_HASH=salt+':'+digest,
             MODERATION_DB=directory+'/test.sqlite',ANNOUNCED_ADDRESS='')
    if os.getenv('MODERATION_TEST_IMAGE'):
        proc=subprocess.check_output(['docker','run','-d','--rm','--network','host',
            '--user',f'{os.getuid()}:{os.getgid()}','--mount',f'type=bind,src={directory},dst=/data',
            '-e','PORT','-e','MEDIA_PORT','-e','ADMIN_HASH',os.environ['MODERATION_TEST_IMAGE']],
            env=env,text=True).strip()
    else:
        proc=subprocess.Popen(['node','server.js'],env=env)
    for _ in range(60):
        try:
            urllib.request.urlopen(url,timeout=1).close()
            return proc
        except OSError: time.sleep(.1)
    stop(proc)
    raise RuntimeError('Startup failed')
def stop(proc):
    if isinstance(proc,str):
        subprocess.run(['docker','kill',proc],check=True)
        return
    proc.kill()
    proc.wait(timeout=15)
def login():
    admin.goto(url+'/admin')
    admin.fill('#email','admin@omegle18.me')
    admin.fill('#password',password)
    admin.click('#login button[type=submit]')
    admin.wait_for_selector('#dashboard')
def chat(page):
    page.goto(url)
    page.click('#stop')
with tempfile.TemporaryDirectory() as directory, sync_playwright() as pw:
    Path(directory,'legacy.jsonl').write_text(json.dumps(dict(event='partner-report',reporter='a'*64,
        subject='b'*64,reason='spam',time='2024-01-01T00:00:00.000Z',blocked=True)))
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    admin=browser.new_page(viewport={'width':320,'height':740})
    admin.set_default_timeout(15000)
    admin.on('dialog',lambda d:d.accept())
    a,b=browser.new_page(),browser.new_page()
    proc=start()
    try:
        admin.goto(url+'/admin')
        assert admin.evaluate("""async()=> (await fetch('/admin/api/ban',{method:'POST',
           headers:{'Content-Type':'application/json'},body:'{"id":1}'})).status""")==401
        admin.fill('#email','admin@omegle18.me')
        assert admin.evaluate("""async()=> (await fetch('/admin/api/country-check',{method:'POST',
           headers:{'Content-Type':'application/json'},body:'{}'})).status""")==401
        admin.fill('#password','wrong')
        admin.click('#login button[type=submit]')
        admin.get_by_text('Incorrect email or password.').wait_for()
        login()
        assert admin.evaluate("""async()=> (await fetch('/admin/api/affiliate',{method:'POST',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({id:0,label:'No',url:'javascript:void(0)',enabled:true})})).status""")==422
        admin.click('#new-offer')
        admin.fill('#offer-label','Try a new language')
        admin.fill('#offer-url','https://example.com/?ref=hello')
        admin.set_input_files('#offer-file',{'name':'icon.png','mimeType':'image/png',
            'buffer':admin.locator('#new-offer').screenshot()})
        expect(admin.locator('#offer-icon')).to_be_visible()
        admin.click('#save-offer')
        expect(admin.locator('#offer-rows')).to_contain_text('Published')
        expect(admin.locator('#offer-rows img')).to_have_js_property('naturalWidth',128)
        admin.click('#offer-rows button:text("Edit")')
        admin.uncheck('#offer-live')
        admin.click('#save-offer')
        expect(admin.locator('#offer-rows')).to_contain_text('Hidden')
        assert admin.request.get(url+'/affiliates').json()==[]
        admin.click('#offer-rows button:text("Edit")')
        admin.check('#offer-live')
        admin.fill('#offer-label','Explore languages')
        admin.click('#save-offer')
        expect(admin.locator('#offer-rows')).to_contain_text('Published')
        visitor=browser.new_page(viewport={'width':320,'height':568},reduced_motion='reduce')
        visitor.set_extra_http_headers({'X-Real-IP':'80.128.0.1'})
        visitor.goto(url)
        expect(visitor.locator('#offers')).to_be_hidden()
        expect(visitor.locator('#greeting')).to_have_attribute('title','Play greetings')
        def search_without_ads(count):
            visitor.click('#stop')
            expect(visitor.locator('#title')).to_have_text('Finding someone…')
            expect(visitor.locator('#offers')).to_be_hidden()
            assert admin.evaluate("async()=> (await request('affiliate-stats'))[0].impressions")==count
        search_without_ads(0)
        visitor.click('#stop')
        expect(visitor.locator('#title')).to_have_text('Chat ended')
        expect(visitor.locator('#partner-heading small')).to_have_text('Sponsored Ads')
        expect(visitor.locator('#partner-heading small')).to_be_visible()
        expect(visitor.locator('#offer-list a')).to_have_text('Explore languages')
        expect(visitor.locator('#offer-list img')).to_have_js_property('naturalWidth',128)
        expect(visitor.locator('#offer-list a')).to_have_attribute('rel','sponsored noopener noreferrer')
        assert visitor.evaluate('document.documentElement.scrollWidth<=innerWidth')
        visitor.locator('#offer-list a').scroll_into_view_if_needed()
        admin.wait_for_function("async()=> (await request('affiliate-stats'))[0].impressions===1",polling=300,timeout=6000)
        visitor.evaluate('window.scrollTo(0,0)')
        visitor.locator('#offer-list a').scroll_into_view_if_needed()
        visitor.context.route('https://example.com/**',lambda route:route.fulfill(body='test'))
        with visitor.expect_popup() as target:
            visitor.click('#offer-list a')
        target.value.close()
        admin.wait_for_function("async()=> (await request('affiliate-stats'))[0].clicks===1",polling=300,timeout=6000)
        assert admin.evaluate("async()=> (await request('affiliate-stats'))[0].impressions")==1
        assert 'clicks' not in visitor.request.get(url+'/affiliates').json()[0]
        search_without_ads(1)
        visitor.click('#stop')
        expect(visitor.locator('#title')).to_have_text('Chat ended')
        expect(visitor.locator('#offers')).to_be_visible()
        visitor.locator('#offer-list a').scroll_into_view_if_needed()
        admin.wait_for_function("async()=> (await request('affiliate-stats'))[0].impressions===2",polling=300,timeout=6000)
        admin.click('#refresh')
        expect(admin.locator('.offer-totals')).to_contain_text('50.00%')
        for period in ['yesterday','today','7','30','all','today']:
            admin.select_option('#offer-range',period)
            values=['0','0','—'] if period=='yesterday' else ['2','1','50.00%']
            expect(admin.locator('.offer-totals strong')).to_have_text(values)
        assert admin.evaluate('document.documentElement.scrollWidth<=innerWidth')
        admin.select_option('#breakdown','country')
        expect(admin.locator('#daily-bars th')).to_have_text('Germany')
        expect(admin.locator('#daily-bars td')).to_have_text(['2','1','50.00%'])
        admin.select_option('#breakdown','device')
        expect(admin.locator('#daily-bars th')).to_have_text('Desktop')
        expect(admin.locator('#daily-bars td')).to_have_text(['2','1','50.00%'])
        assert visitor.eval_on_selector('#offers','e=>getComputedStyle(e).borderLeftWidth==="1px"')
        print('All five affiliate date ranges and country/device metrics passed',flush=True)
        admin.click('#offer-rows button:text("Edit")')
        admin.fill('#offer-label','Learn a language')
        admin.click('#save-offer')
        expect(visitor.locator('#offer-list a')).to_have_text('Learn a language')
        expect(visitor.locator('#offer-list img')).to_have_js_property('naturalWidth',128)
        visitor.close()
        expect(admin.locator('#geo-db')).to_contain_text('user-country')
        admin.fill('#geo-ip','2a01:cb00::1')
        admin.click('#geo-form button')
        expect(admin.locator('#geo-result')).to_contain_text('France (FR)')
        expect(admin.locator('#geo-ip')).to_have_value('')
        assert admin.eval_on_selector('#geo','e=>e.scrollWidth<=e.clientWidth')
        admin.set_extra_http_headers({'X-Real-IP':'80.128.0.1'})
        admin.click('#geo-refresh')
        expect(admin.locator('#geo-current')).to_contain_text('Germany (DE)')
        admin.get_by_text('Spam or scam').wait_for()
        admin.click('text=Mark reviewed')
        admin.wait_for_selector('#empty')
        a.set_viewport_size({'width':320,'height':568})
        for page,gender in [(a,'Woman'),(b,'Man')]:
            page.goto(url)
            page.click('#open-filters')
            page.select_option('#language','es' if page==a else 'de')
            page.uncheck('#any-language')
            page.select_option('#gender',gender)
            if page==a:
                page.select_option('#destination','GB')
                page.select_option('#seeking','Woman')
                page.uncheck('#worldwide')
            assert page.eval_on_selector('#preferences','d=>d.scrollWidth<=d.clientWidth')
            page.click('#preferences .row button:last-child')
            page.click('#stop')
        expect(a.locator('#waiting')).to_have_text('2')
        admin.uncheck('#allow-country')
        admin.click('#save-filters')
        expect(a.locator('#country-chips button')).to_have_count(0)
        expect(a.locator('#seeking')).to_have_value('Woman')
        expect(a.locator('#waiting')).to_have_text('2')
        admin.uncheck('#allow-gender')
        admin.click('#save-filters')
        expect(a.locator('#seeking')).to_have_value('')
        expect(a.locator('#waiting')).to_have_text('2')
        admin.uncheck('#allow-language')
        admin.click('#save-filters')
        expect(a.locator('#language-chips button')).to_have_count(0)
        expect(a.locator('#next')).to_be_enabled()
        expect(a.locator('#open-filters')).to_be_hidden()
        expect(a.locator('#offers')).to_be_hidden()
        a.click('#safety')
        a.select_option('#reason','harassment')
        a.click('#submit-review')
        a.get_by_text('Report sent · Partner blocked',exact=True).wait_for()
        admin.click('#refresh')
        admin.get_by_text('Harassment or threats').wait_for()
        assert admin.evaluate('document.documentElement.scrollWidth<=innerWidth')
        admin.click('text=Ban browser')
        b.get_by_text('This browser has been banned from matching.').wait_for(timeout=15000)
        admin.click('#logout')
        admin.wait_for_selector('#login')
        stop(proc)
        proc=start()
        login()
        expect(admin.locator('#offer-rows')).to_contain_text('Learn a language')
        assert admin.evaluate("async()=> (await request('affiliate-stats'))[0].clicks")==1
        admin.click('#offer-rows button:text("Delete")')
        expect(admin.locator('#offer-rows')).to_contain_text('No affiliate buttons')
        expect(admin.locator('#allow-country')).not_to_be_checked()
        expect(admin.locator('#allow-gender')).not_to_be_checked()
        expect(admin.locator('#allow-language')).not_to_be_checked()
        expect(admin.locator('#allow-topics')).to_be_checked()
        admin.select_option('#filter','banned')
        admin.get_by_text('Harassment or threats').wait_for()
        chat(b)
        b.get_by_text('This browser has been banned from matching.').wait_for(timeout=15000)
        admin.click('text=Lift ban')
        admin.wait_for_selector('#empty')
        chat(a)
        chat(b)
        expect(a.locator("#waiting")).to_have_text("2",timeout=15000)
        admin.select_option('#filter','all')
        admin.wait_for_selector('article:nth-child(2)')
        print('Login, review, import, live disconnect, persistent ban, unban and persistent block passed')
    finally:
        stop(proc)
        browser.close()
