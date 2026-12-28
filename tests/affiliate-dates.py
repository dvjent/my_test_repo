"""Test local date boundaries with a legacy SQLite fixture and a fixed browser clock."""
import os,subprocess,sqlite3,tempfile,hashlib,secrets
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
  print('Preserved legacy totals, 23-hour yesterday, midnight, 7/30-day boundaries and weighted CTR passed')
 finally:
  proc.kill();proc.wait()
