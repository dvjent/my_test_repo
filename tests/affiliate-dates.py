"""Test local date boundaries with a legacy SQLite fixture and a fixed browser clock."""
import csv,os,subprocess,sqlite3,tempfile,hashlib,secrets
from playwright.sync_api import sync_playwright,expect
with tempfile.TemporaryDirectory() as d,sync_playwright() as pw:
 path=d+'/legacy.db'
 db=sqlite3.connect(path)
 db.execute("CREATE TABLE affiliates(id INTEGER PRIMARY KEY AUTOINCREMENT,label TEXT,url TEXT,image BLOB,enabled INTEGER,revision TEXT,impressions INTEGER DEFAULT 0,clicks INTEGER DEFAULT 0)")
 db.execute("INSERT INTO affiliates VALUES(1,'Old','https://example.com',NULL,1,'revision',100,12)")
 db.commit()
 password=secrets.token_hex(20)
 salt=secrets.token_hex(16)
 h=salt+':'+hashlib.scrypt(password.encode(),salt=salt.encode(),n=16384,r=8,p=1,dklen=32).hex()
 proc=subprocess.Popen(['node','server.js'],env=dict(os.environ,MODERATION_DB=path,PORT='3681',MEDIA_PORT='43681',ADMIN_HASH=h))
 try:
  b=pw.chromium.launch(executable_path=os.getenv("CHROME","/usr/bin/chromium"))
  p=b.new_page(timezone_id='America/Los_Angeles')
  p.clock.set_fixed_time('2026-03-09T12:00:00Z')
  p.goto('http://localhost:3681/admin')
  p.fill('#email','admin@omegle18.me')
  p.fill('#password',password)
  p.click('#login button[type=submit]')
  expect(p.locator('.offer-totals strong')).to_have_text(['100','12','12.00%'])
  for day,count in [(0,2),(-1,4),(-6,6),(-7,8),(-29,10),(-30,12)]:
   minute=p.evaluate("day=>new Date(2026,2,9+day).getTime()/60000",day)
   db.execute("INSERT INTO affiliate_minutes VALUES(1,?,?,1)",(minute,count))
  db.commit()
  for key,values in [('today',['2','1','50.00%']),('yesterday',['4','1','25.00%']),('7',['12','3','25.00%']),('30',['30','5','16.67%']),('all',['100','12','12.00%'])]:
   p.select_option('#offer-range',key)
   expect(p.locator('.offer-totals strong')).to_have_text(values)
   if key=='yesterday':assert p.evaluate('offerPeriod().end-offerPeriod().start')==23*60
   bars=p.locator('#daily-bars tr')
   expect(bars).to_have_count({'today':1,'yesterday':1,'7':7,'30':30,'all':32}[key])
   if key=='7':
    expect(bars.nth(2).locator('td')).to_have_text(['0','0','—'])
    expect(bars.first.locator('td')).to_have_text(['2','1','50.00%'])
  expect(bars.first.locator('td')).to_have_text(['58','6','10.34%'])
  # Simulate expiry of two minutes within one quarter hour.
  db.execute("INSERT INTO affiliate_minutes VALUES(1,?,1,0)",(minute+1,))
  db.execute("DELETE FROM affiliate_minutes WHERE minute<=?",(minute+1,))
  assert db.execute("SELECT impressions,clicks FROM affiliate_history").fetchall()==[(13,1)]
  db.execute("INSERT INTO affiliates VALUES(2,?,'https://example.org',NULL,0,'revision',3,1)",('=old,"label"',))
  db.execute("INSERT INTO affiliate_minutes VALUES(2,?,3,1)",(p.evaluate("new Date(2026,2,8).getTime()/60000"),))
  db.commit()
  p.evaluate('refreshOfferTotals(true)')
  expect(bars.last.locator('td')).to_have_text(['13','1','7.69%'])
  p.select_option('#offer-range','7')
  expect(bars).to_have_count(7)
  expect(bars.nth(1).locator('td')).to_have_text(['7','2','28.57%'])
  def export():
   with p.expect_download() as download:
    p.click('#daily-export')
   with open(download.value.path(),encoding='utf-8-sig',newline='') as f:
    return list(csv.reader(f))[1:]
  rows=export()
  assert len(rows)==14 and rows[-2]==['2026-03-08','America/Los_Angeles','2','\'=old,"label"','3','1','33.33']
  p.select_option('#daily-button','2')
  expect(bars.nth(1).locator('td')).to_have_text(['3','1','33.33%'])
  assert export()==rows[7:]
  p.set_viewport_size(dict(width=320,height=720))
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
  yesterday=p.evaluate("new Date(2026,2,8).getTime()/60000")
  for button,dimension,category,n,c in [(2,'country','FR',2,0),(2,'country','DE',1,1),(2,'device','Tablet',3,1),(1,'country','FR',4,1)]:
   db.execute('INSERT INTO affiliate_groups VALUES(?,?,?,?,?,?)',(button,yesterday,dimension,category,n,c))
  db.commit()
  p.evaluate('refreshOfferTotals(true)')
  p.select_option('#breakdown','country')
  expect(bars.locator('th')).to_have_text(['France','Germany'])
  p.select_option('#rank','clicks')
  expect(bars.first.locator('th')).to_have_text('Germany')
  assert export()[0][:3]==['Germany','America/Los_Angeles','2']
  p.select_option('#rank','ctr')
  p.select_option('#daily-button','')
  expect(bars.locator('th')).to_have_text(['Germany','France','Unattributed'])
  expect(bars.nth(1).locator('td')).to_have_text(['6','1','16.67%'])
  p.select_option('#breakdown','device')
  expect(bars.first.locator('th')).to_have_text('Tablet')
  assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
  p.select_option('#offer-range','today')
  expect(bars.locator('th')).to_have_text('Unattributed')
  db.execute("DELETE FROM affiliates WHERE id=1")
  assert not db.execute("SELECT * FROM affiliate_groups WHERE button=1").fetchall()
  assert not db.execute("SELECT * FROM affiliate_history").fetchall()
  print('Daily chart, archive, combined and per-button CSV, safe labels and mobile width passed')
  print('Preserved legacy totals, 23-hour yesterday, midnight, 7/30-day boundaries and weighted CTR passed')
 finally:
  proc.kill();proc.wait()
