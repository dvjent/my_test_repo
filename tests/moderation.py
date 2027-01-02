"""Exercise the admin UI and restart with the same SQLite database."""
from age import enter_chat_site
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
    enter_chat_site(page,url)
    page.click('#stop')
with tempfile.TemporaryDirectory() as directory, sync_playwright() as pw:
    priority=dict(event='partner-report',reporter='c'*64,subject='d'*64,reason='underage',
                  time='2023-12-31T12:00:00.000Z',blocked=False)
    Path(directory,'legacy.jsonl').write_text(json.dumps(priority)+'\n'+json.dumps(dict(event='partner-report',reporter='a'*64,
        subject='b'*64,reason='spam',time='2024-01-01T00:00:00.000Z',blocked=True)))
    with Path(directory,'legacy.jsonl').open('a') as legacy:
        legacy.write('\n'+json.dumps(dict(event='partner-report',reporter='e'*64,subject='f'*64,
            reason=None,time=time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),blocked=True)))
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME','/usr/bin/chromium'),
        args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    admin=browser.new_page(viewport={'width':320,'height':740})
    admin.set_default_timeout(15000)
    admin.on('dialog',lambda d:d.accept())
    a=browser.new_page(user_agent='Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36')
    b=browser.new_page(user_agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0')
    proc=start()
    try:
        admin.goto(url+'/admin')
        assert admin.evaluate("""async()=> (await fetch('/admin/api/ban',{method:'POST',
           headers:{'Content-Type':'application/json'},body:'{"id":1}'})).status""")==401
        assert admin.evaluate("""async()=> (await fetch('/admin/api/paired-peers',{method:'POST',
          headers:{'Content-Type':'application/json'},body:'{}'})).status""")==401
        admin.fill('#email','admin@omegle18.me')
        assert admin.evaluate("""async()=> (await fetch('/admin/api/country-check',{method:'POST',
           headers:{'Content-Type':'application/json'},body:'{}'})).status""")==401
        for action in ['blocks','unblock']:
            assert admin.evaluate('''async action=>(await fetch('/admin/api/'+action,{method:'POST',
                headers:{'Content-Type':'application/json'},body:'{}'})).status''',action)==401
        admin.fill('#password','wrong')
        admin.click('#login button[type=submit]')
        admin.get_by_text('Incorrect email or password.').wait_for()
        login()
        expect(admin.locator('#idle-minutes')).to_have_value('120')
        admin.fill('#idle-minutes','180')
        admin.click('#save-timeout')
        expect(admin.locator('#idle-result')).to_contain_text('Saved')
        assert admin.evaluate("""async()=> (await fetch('/admin/api/affiliate',{method:'POST',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({id:0,label:'No',url:'javascript:void(0)',enabled:true})})).status""")==422
        visitor=browser.new_page(viewport={'width':375,'height':740})
        enter_chat_site(visitor,url)
        assert visitor.evaluate("""async()=> (await fetch('/admin/api/topics',{method:'POST',
          headers:{'Content-Type':'application/json'},body:'{}'})).status""")==401
        visitor.click('#setup-gear')
        visitor.click('#setup-topics-tab')
        for topic in ['Skydiving','Bird watching','free followers','trail running']:
            visitor.fill('#topic',topic)
            visitor.press('#topic','Enter')
        visitor.click('#setup-done')
        expect(visitor.locator('#trend-list button')).to_have_text(['bird watching(1)','Sky Diving(1)','trail running(1)'])
        assert 'Bird Watching' in visitor.locator('#trend-list button').first.inner_text()
        admin.click('#topic-refresh')
        admin.fill('#rule-text','TRAIL')
        admin.locator('#topic-list>div',has_text='bird watching').locator('button').click()
        expect(admin.locator('#topic-result')).to_contain_text('bird watching')
        expect(visitor.locator('#trend-list button')).to_have_count(2)
        expect(admin.locator('#rule-text')).to_have_value('TRAIL')
        admin.click('#topic-rule button')
        expect(admin.locator('#topic-result')).to_contain_text('TRAIL')
        expect(visitor.locator('#trend-list button')).to_have_text(['Sky Diving(1)'])
        expect(visitor.locator('#chips button')).to_have_count(4)
        admin.click('#topics-blocked')
        admin.fill('#topic-search','bird')
        admin.locator('#topic-list button').click()
        expect(visitor.locator('#trend-list button')).to_have_count(2)
        assert admin.eval_on_selector('#topic-manager','s=>s.scrollWidth<=s.clientWidth')
        sources=[]
        for group in range(4):
            source=browser.new_page()
            keys=['outdoor adventure '+str(group*5+i) for i in range(5)]
            keys[0]='music'
            source.add_init_script("localStorage.setItem('hello.matchPreferences.v1',JSON.stringify({privateTopics:[],topics:"+json.dumps(keys)+"}))")
            enter_chat_site(source,url)
            sources.append(source)
        buttons=visitor.locator('#trend-list button')
        expect(buttons).to_have_count(19)
        expect(buttons.first).to_have_text('Music(4)')
        for width,height in [(375,740),(1440,900)]:
            visitor.set_viewport_size({'width':width,'height':height})
            assert visitor.eval_on_selector('#trend-list','''list=>{
              list.scrollTop=list.scrollHeight;
              return list.scrollTop>0 && list.scrollWidth<=list.clientWidth &&
                list.lastElementChild.getBoundingClientRect().bottom<=list.getBoundingClientRect().bottom+1;
            }''')
        admin.fill('#topic-cap','2')
        admin.click('#topic-cap-form button')
        expect(buttons).to_have_text(['Music(4)','bird watching(1)'])
        expect(admin.locator('#topics-live')).to_have_text('Active (19)')
        for source in sources: source.close()
        expect(admin.locator('#personal-cap')).to_have_value('5')
        def save_personal(limit):
            admin.fill('#personal-cap',str(limit))
            admin.click('#personal-cap-form button')
            expect(admin.locator('#personal-result')).to_contain_text('saved')
        save_personal(0)
        visitor.click('#setup-gear')
        visitor.click('#setup-topics-tab')
        expect(visitor.locator('#topic-count')).to_have_text('4 / ∞')
        for key in ['49ers','football','surfing']:
            visitor.fill('#topic',key)
            visitor.press('#topic','Enter')
        visitor.reload()
        expect(visitor.locator('#topic-count')).to_have_text('7 / ∞')
        save_personal(2)
        expect(visitor.locator('#topic-count')).to_have_text('7 / 2')
        visitor.set_viewport_size({'width':320,'height':568})
        visitor.click('#setup-gear')
        visitor.click('#setup-topics-tab')
        expect(visitor.locator('#topic-overflow')).to_be_visible()
        save_personal(0)
        expect(visitor.locator('#topic-count')).to_have_text('7 / ∞')
        visitor.click('#setup-done')
        visitor.click('#stop')
        expect(visitor.locator('#search-label')).to_be_visible()
        visitor.click('#stop')
        admin.click('#rule-files summary')
        admin.set_input_files('#rule-file',{'name':'topics.csv','mimeType':'text/csv',
            'buffer':b'Phrase,Action,Category\nnew spam,Add,Test\nnew-spam,Add,Test\nignore,Skip,Test'})
        admin.click('#preview-rules')
        expect(admin.locator('#import-result')).to_contain_text('1 to add')
        assert 'new spam' not in admin.evaluate("async()=> (await request('topics')).rules")
        admin.click('#apply-rules')
        expect(admin.locator('#import-result')).to_contain_text('Saved 1')
        assert 'new spam' in admin.evaluate("async()=> (await request('topics')).rules")
        assert admin.eval_on_selector('#topic-manager','s=>s.scrollWidth<=s.clientWidth')
        print('Personal limit and spreadsheet import passed')
        visitor.close()
        print('Unlimited ranking, scrolling and live admin cap passed')
        print('Custom trends, restrictions, restoration and private matching preferences passed')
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
        enter_chat_site(visitor,url)
        expect(visitor.locator('#offers')).to_be_hidden()
        expect(visitor.locator('#greeting')).to_have_attribute('title','Play greetings')
        def search_without_ads(count):
            visitor.click('#stop')
            expect(visitor.locator('#title')).to_be_hidden()
            expect(visitor.locator('#search-label')).to_have_text('Searching for a partner...')
            expect(visitor.locator('#search-label')).to_be_visible()
            expect(visitor.locator('#intro')).to_be_hidden()
            expect(visitor.locator('#panel .hint')).to_be_hidden()
            expect(visitor.locator('.search-dots span').first).to_have_css('animation-name','none')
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
        for width in [320,1440]:
            visitor.set_viewport_size(dict(width=width,height=800))
            visitor.reload()
            expect(visitor.locator('#title')).to_be_empty()
            expect(visitor.locator('#intro')).to_have_text('Meet someone new on video and text chat.')
            expect(visitor.locator('#stop')).to_have_text('Start')
            expect(visitor.locator('#partner-heading small')).to_be_visible()
            visitor.locator('#offer-list a').scroll_into_view_if_needed()
            assert visitor.evaluate("document.querySelector('#preview-feed').srcObject===null")
        visitor.set_viewport_size(dict(width=320,height=568))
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
        visitor.reload()
        expect(visitor.locator('#offers')).to_be_hidden()
        expect(visitor.locator('#title')).to_be_empty()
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
        first=admin.locator('#rows article').first
        expect(first.locator('b')).to_have_text('Suspected minor')
        expect(first.locator('em')).to_have_text('Priority')
        first.get_by_text('Mark reviewed').click()
        expect(first.locator('b')).to_have_text('Spam or scam')
        admin.click('text=Mark reviewed')
        admin.wait_for_selector('#empty')
        a.set_viewport_size({'width':320,'height':568})
        for page,gender in [(a,'Woman'),(b,'Man')]:
            page.set_extra_http_headers({'X-Real-IP':'2001:db8::1' if page==a else '192.0.2.2'})
            enter_chat_site(page,url)
            page.click('#setup-gear')
            page.click('#setup-topics-tab')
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
            page.click('#setup-done')
            page.click('#stop')
        expect(a.locator('#waiting')).to_have_text('2')
        admin.click('#refresh')
        expect(admin.locator('#live-counts strong').nth(1)).to_have_text('2')
        queue=admin.locator('#waiting-list')
        expect(queue.locator('section')).to_have_count(2,timeout=10000)
        for value in ['2001:db8::1','192.0.2.2','United Kingdom · only','English · only','German · only','Woman','Man','Searching']:
            expect(queue).to_contain_text(value)
        def check_devices(cards):
            for ip,label in [('2001:db8::1','Mobile · Chrome · Android'),('192.0.2.2','Desktop · Edge · Windows')]:
                expect(cards.filter(has_text=ip).locator('.peer-device')).to_have_text(label)
        check_devices(queue.locator('section'))
        waiting_ids={label.split()[-1] for label in queue.locator('b').all_text_contents()}
        assert len(waiting_ids)==2
        admin.get_by_text('Daily history and audience',exact=True).click()
        expect(admin.locator('#hourly-peak span')).to_have_count(24)
        assert admin.eval_on_selector('#engagement','e=>e.scrollWidth<=e.clientWidth')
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
        pairs=admin.locator('#peer-list')
        expect(pairs).to_contain_text('2001:db8::1',timeout=12000)
        expect(pairs).to_contain_text('192.0.2.2')
        expect(queue).to_contain_text('No peers waiting.')
        check_devices(pairs.locator('.peer-grid>div'))
        assert waiting_ids=={label.split()[-1] for label in pairs.locator('.peer-grid b').all_text_contents()}
        expect(pairs.locator('.peer-grid b')).to_have_count(2)
        assert len({s.split('ID ')[1] for s in pairs.locator('.peer-grid b').all_text_contents()})==2
        admin.wait_for_function('''()=>document.querySelectorAll('#peer-list .peer-grid>div').length===2 &&
            [...document.querySelectorAll('#peer-list .peer-grid>div')].every(e=>/RX [0-9]+ kbps · TX [0-9]+ kbps/.test(e.textContent))''',timeout=20000)
        assert admin.eval_on_selector('#engagement','e=>e.scrollWidth<=e.clientWidth')
        a.click('#safety')
        a.select_option('#reason','harassment')
        a.click('#submit-review')
        a.get_by_text('Report sent · Partner blocked',exact=True).wait_for()
        admin.click('#refresh')
        admin.get_by_text('Harassment or threats',exact=True).wait_for()
        assert admin.evaluate('document.documentElement.scrollWidth<=innerWidth')
        expect(pairs).to_contain_text('No active pairs.',timeout=10000)
        admin.click('text=Ban browser')
        b.get_by_text('This browser has been banned from matching.').wait_for(timeout=15000)
        stop(proc)
        proc=start()
        admin.reload()
        expect(admin.locator('#idle-minutes')).to_have_value('180')
        admin.wait_for_selector('#dashboard')
        with admin.expect_response('**/admin/api/activity') as renewal:
            admin.mouse.move(20,20)
        assert renewal.value.status==200
        admin.click('#logout')
        admin.wait_for_selector('#login')
        login()
        expect(admin.locator('#personal-cap')).to_have_value('0')
        expect(admin.locator('#topic-cap')).to_have_value('2')
        admin.fill('#topic-cap','')
        admin.click('#topic-cap-form button')
        expect(admin.locator('#topic-cap-status')).to_contain_text('Showing all')
        assert 'trail' in admin.evaluate("async()=> (await request('topics')).rules")
        expect(admin.locator('#offer-rows')).to_contain_text('Learn a language')
        assert admin.evaluate("async()=> (await request('affiliate-stats'))[0].clicks")==1
        admin.click('#offer-rows button:text("Delete")')
        expect(admin.locator('#offer-rows')).to_contain_text('No affiliate buttons')
        expect(admin.locator('#allow-country')).not_to_be_checked()
        expect(admin.locator('#allow-gender')).not_to_be_checked()
        expect(admin.locator('#allow-language')).not_to_be_checked()
        expect(admin.locator('#allow-topics')).to_be_checked()
        admin.select_option('#filter','banned')
        admin.get_by_text('Harassment or threats',exact=True).wait_for()
        chat(b)
        b.get_by_text('This browser has been banned from matching.').wait_for(timeout=15000)
        admin.click('text=Lift ban')
        admin.wait_for_selector('#empty')
        chat(a)
        chat(b)
        expect(a.locator("#waiting")).to_have_text("2",timeout=15000)
        admin.select_option('#filter','all')
        admin.wait_for_selector('article:nth-child(2)')
        admin.click('#partner-blocks summary')
        blocks=admin.locator('#block-list')
        expect(blocks).to_contain_text('Android')
        expect(blocks).to_contain_text('Windows')
        assert admin.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert admin.evaluate('''async()=>{
            const [row]=await request('blocks');
            return !(await request('unblock',{id:row.id,expires:row.expires+1})).removed;
        }''')
        expect(blocks.locator('article')).to_have_count(2)
        blocks.locator('article').filter(has_text='Android').get_by_text('Unblock pair').click()
        expect(blocks.locator('article')).to_have_count(1)
        expect(blocks).to_contain_text('eeeeeeeeeeee')
        expect(a.locator('#badge')).to_have_text('Connected',timeout=15000)
        admin.click('#refresh')
        expect(admin.locator('#rows')).to_contain_text('Harassment or threats')
        a.click('#block-skip')
        expect(a.locator('#waiting')).to_have_text('2')
        admin.click('#refresh-blocks')
        expect(blocks).to_contain_text('Android')
        print('Reports, bans, persistent blocks, targeted unblock and standalone blocks passed')
    finally:
        stop(proc)
        browser.close()
