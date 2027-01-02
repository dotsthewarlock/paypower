"""Hosted-only loopback lifecycle fixture; all records are invented.
No real Gmail, network provider, installation or production access."""
import datetime as dt, hashlib, http.server, json, os, pathlib, re, shutil, struct, subprocess, tempfile, threading, time, urllib.parse
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
BUILD=pathlib.Path(os.environ['PAYPOWER_RUNTIME'])
A=BUILD/'runtime'
MANIFEST=json.loads((BUILD/'manifest.json').read_text())
BASE=os.environ.get('PAYPOWER_BASE_PAGES','2bdaf62681e9186f3c81e3d9d2ef25ebcfee0430')
VERSION=os.environ.get('PAYPOWER_VERSION','1.0.0')
ROLLBACK_VERSION=os.environ.get('PAYPOWER_ROLLBACK_VERSION','0.8.3')
SOURCE='d94a7ad11ca7930fa9794fb1a89af84229aa76cd'
PREFIX='paypower:/paypower/:release:'
KEY='paypower.evidence-workspace.v1'
ORIGIN='http://127.0.0.1:8765'
URL=ORIGIN+'/paypower/'
NOW=dt.datetime(2026,12,9,15,0,tzinfo=dt.timezone.utc)
OUT=pathlib.Path(os.environ['PAYPOWER_VISUAL_OUT']);OUT.mkdir(parents=True,exist_ok=True)
def until(fn,label,seconds=12):
 end=time.monotonic()+seconds
 while time.monotonic()<end:
  if fn():return
  time.sleep(.1)
 raise AssertionError(label)
def compare_layout(browser,state,tmp,backup,draw):
 # Same synthetic data, evaluation time, browser and widths for both releases.
 prior=tmp/'layout-base'
 prior.mkdir()
 subprocess.run(['tar','-xf','-','-C',str(prior)],input=subprocess.check_output(
  ['git','archive','ad338ada34c81d46da81e28f89a338a689d024bf'],cwd=ROOT),check=True)
 measurements={}
 parity=[]
 for version,source in [('1.3.10',prior),('1.3.11',A)]:
  context=browser.new_context(service_workers='block',color_scheme='dark',reduced_motion='reduce')
  try:
   state['root']=source
   tab=context.new_page()
   tab.clock.set_fixed_time(NOW)
   tab.goto(URL,wait_until='load')
   expect(tab.locator('.version')).to_have_text(version)
   tab.on('dialog',lambda d:d.accept())
   nav=tab.get_by_role('navigation')
   tab.get_by_role('button',name='Workspace',exact=True).click()
   tab.locator('#file').set_input_files({'name':'layout.json','mimeType':'application/json','buffer':json.dumps(backup).encode()})
   expect(tab.locator('#import-result')).to_contain_text('Workspace merged')
   tab.reload(wait_until='load')
   for screen in ['Activity','Workspace','Overview','Reload','Schedule']:
    if screen=='Overview':
     parity.append(tab.evaluate("""async()=>{
      const {forwardSchedulingForecast}=await import('./js/decisions.js');
      const {defaults}=await import('./js/settings-model.js');
      const {renderDashboard}=await import('./js/views.js');
      const now=Date.parse('2027-01-01T17:00:00Z');
      const cards=['P1','P2'].map((id,i)=>({card_id:id,account_id:id,card_last4:i?'2222':'1111',status:'active',reloadable:true,evidence_status:'confirmed',replacement_card_id:null,status_effective_at:null}));
      const records=cards.map((c,i)=>({...c,type:'reload',amount_cents:50000,reported_balance_cents:i?33300:183300,timestamp_precision:'second',occurred_at:new Date(now-60000).toISOString(),posted:true,scheduled_at:null,scheduled_precision:null,fingerprint:'load-'+i}));
      const data={cards,records,coverage:[],resolutions:[],upcomingSnapshots:[]};
      const profiles=cards.map(c=>({id:c.card_id,label:c.account_id,selected:c}));
      const root=document.querySelector('#overview');
      for(const s of document.querySelectorAll('main>section'))s.hidden=s!==root;
      document.querySelectorAll('nav button').forEach(b=>b.removeAttribute('aria-current'));
      document.querySelector('nav button[data-view=overview]').setAttribute('aria-current','page');
      renderDashboard(root,{data,profiles},()=>{},defaults(),()=>{},now);
      window.scrollTo(0,0);
      return cards.map(c=>{
       const d=forwardSchedulingForecast(data,c.card_id,defaults(),{now});
       return [d.rows,d.loads,d.nextThree,d.totals31,d.prefixStatus,d.capacity,d.currentProgress,d.verification];
      });
     }"""))
     if version==VERSION:
      for width,scale in [(412,100),(360,100),(320,150),(412,200)]:
       tab.set_viewport_size({'width':width,'height':915})
       tab.evaluate('(s)=>document.documentElement.style.fontSize=s+"%"',scale)
       expect(tab.locator('#overview article.profile-card')).to_have_count(2)
       assert tab.locator('#overview .room-track').evaluate_all('(rows)=>rows.map(r=>r.children.length)')==[2,5,10]*2
       assert tab.locator('#overview .room-row strong').all_text_contents()==['0/2','0/5','$500']*2
       assert tab.evaluate('document.documentElement.scrollWidth<=innerWidth'),(width,scale)
       if width==412 and scale==100:
        bottoms=tab.locator('#overview .remaining-grid').evaluate_all('(rows)=>rows.map(r=>r.getBoundingClientRect().bottom)')
        nav_top=nav.bounding_box()['y']
        print('V1311_DENSITY',bottoms,nav_top,flush=True)
        assert len(bottoms)==2 and max(bottoms)<=nav_top
        assert max(tab.locator('#overview .action-lines').evaluate_all('(lists)=>lists.map(l=>l.getBoundingClientRect().bottom)'))<=nav_top
       tab.screenshot(path=str(OUT/f'Overview-{width}-{scale}.png'),animations='disabled')
      tab.evaluate("document.documentElement.style.removeProperty('font-size')")
     tab.get_by_role('button',name='Workspace',exact=True).click()
    component=screen not in ('Activity','Workspace')
    if component:
     tab.evaluate(draw,screen)
     target=tab.locator('#synthetic-forecast')
    else:
     tab.get_by_role('button',name=screen,exact=True).click()
     target=tab.locator('#records' if screen=='Activity' else '#workspace')
    expect(target).to_be_visible()
    if screen=='Activity':
     expect(target.locator('tbody tr').first).to_be_visible()
     if version=='1.3.11':
      assert target.evaluate("el=>el.querySelector('table').getBoundingClientRect().top<el.querySelector('#evidence-review').getBoundingClientRect().top")
    for width in (360,412):
     tab.set_viewport_size({'width':width,'height':850})
     assert target.evaluate('el=>el.scrollWidth<=el.clientWidth+1'),(version,screen,width)
     key=screen+'-'+str(width)
     measurements.setdefault(key,{})[version]=round(target.bounding_box()['height'])
     if not component and version=='1.3.11':
      tab.locator('nav.shell').evaluate("el=>el.style.setProperty('display','none','important')")
      target.screenshot(path=str(OUT/f'1311-{key}.png'),animations='disabled')
      tab.locator('nav.shell').evaluate("el=>el.style.removeProperty('display')")
    if component:target.evaluate('el=>el.remove()')
   assert json.loads(tab.evaluate('(key)=>localStorage.getItem(key)',KEY))==backup
  finally:
   context.close()
   state['root']=A
 for values in measurements.values():
  values['reduction_pct']=round(100*(1-values['1.3.11']/values['1.3.10']),1)
 assert len(parity)==2 and parity[0]==parity[1], 'v1310 forecast parity'
 print('V1311_PARITY_PASS',flush=True)
 (OUT/'1311-heights.json').write_text(json.dumps(measurements,indent=2))
 print('V1311_LAYOUT_PASS',json.dumps(measurements),flush=True)

def check_build():
 expected=json.loads((ROOT/'tools/pwa-assets.json').read_text())
 assert set(expected)==set(MANIFEST['assets'])
 assert set(expected)=={str(x.relative_to(A)) for x in A.rglob('*') if x.is_file()}
 for path,info in MANIFEST['assets'].items():
  body=(A/path).read_bytes()
  assert hashlib.sha256(body).hexdigest()==info['sha256']
  assert hashlib.sha1(b'blob '+str(len(body)).encode()+bytes(1)+body).hexdigest()==info['gitSha']
 assert "connect-src 'none'" in (A/'index.html').read_text()
check_build()
with tempfile.TemporaryDirectory() as tmp:
 tmp=pathlib.Path(tmp)
 prev=tmp/'previous';prev.mkdir()
 subprocess.run(['tar','-xf','-','-C',str(prev)],input=subprocess.check_output(['git','archive',BASE],cwd=ROOT),check=True)
 B=prev
 assert (B/'service-worker.js').is_file()
 print('Exact protected Pages tree extracted for rollback',flush=True)
 state={'root':A,'fault':None,'hits':[]}
 class Handler(http.server.BaseHTTPRequestHandler):
  def log_message(self,*args):pass
  def do_GET(self):
   path=urllib.parse.urlsplit(self.path).path
   state['hits'].append(path)
   if path=='/sibling/':
    data=b'<!doctype html><title>Sibling</title>';typ='text/html';code=200
   elif path.startswith('/paypower/'):
    rel=path[len('/paypower/'):] or 'index.html'
    if rel=='style.css' and state['fault']=='corrupt':data=b'/* corrupt release */';typ='text/css';code=200
    elif rel=='style.css' and state['fault']=='missing':data=b'not available';typ='text/plain';code=503
    elif rel in MANIFEST['assets'] or (state['root']==B and (B/rel).is_file() and (B/rel).resolve().is_relative_to(B.resolve())):
     file=state['root']/rel
     if file.is_file():
      data=file.read_bytes();code=200
      typ={'.js':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png'}.get(file.suffix,'application/octet-stream')
     else:data=b'not available';typ='text/plain';code=404
    else:data=b'unlisted';typ='text/plain';code=200
   else:data=b'not found';typ='text/plain';code=404
   self.send_response(code);self.send_header('Content-Type',typ);self.send_header('Content-Length',str(len(data)));self.send_header('Cache-Control','no-store');self.end_headers()
   try:self.wfile.write(data)
   except (BrokenPipeError,ConnectionResetError):pass
 server=http.server.ThreadingHTTPServer(('127.0.0.1',8765),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
 try:
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
   ctx=browser.new_context(viewport={'width':390,'height':844},accept_downloads=True,reduced_motion='reduce',service_workers='allow')
   errors=[];requests=[]
   ctx.add_init_script("for(const k of ['paypower.workspace.v2','paypower.settings.v1','unrelated.sibling'])if(localStorage.getItem(k)===null)localStorage.setItem(k,'{}')")
   ctx.on('request',lambda req:requests.append(req.url))
   def new_page(url=URL):
    page=ctx.new_page();page.clock.set_fixed_time(NOW);page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept());page.goto(url,wait_until='load');return page
   def diag(page):
    details=page.locator('#pwa-details')
    expect(details).to_be_visible()
    if details.get_attribute('open') is None:details.locator('summary').click()
    return details
   def read(page,id):return page.locator('#pwa-'+id)
   def ready(page):
    expect(read(page,'status')).to_contain_text('Offline ready',timeout=15000)
    assert page.evaluate('navigator.serviceWorker.controller !== null')
   def snap(page):return page.evaluate("()=>Object.fromEntries(Object.entries(localStorage))")
   page=new_page()
   expect(page.locator('.version')).to_have_text(VERSION)
   expect(read(page,'status')).to_contain_text('Cache saved',timeout=15000)
   assert page.evaluate('navigator.serviceWorker.controller===null')
   page.wait_for_function("async()=> (await navigator.serviceWorker.getRegistration())?.active?.state==='activated'")
   diag(page)
   expect(read(page,'status')).to_contain_text('page not controlled')
   expect(read(page,'control')).to_have_text('Not controlled')
   expect(read(page,'cache')).to_have_text('Complete')
   expect(read(page,'active')).to_have_text('activated')
   expect(read(page,'release')).to_have_text(MANIFEST['release'])
   expect(read(page,'guidance')).to_contain_text('Avoid a forced reload')
   assert page.evaluate("async()=> (await navigator.serviceWorker.getRegistration()).scope")==URL
   page.screenshot(path=str(OUT/'100-uncontrolled-390.png'),animations='disabled')
   # Normal reload acquires control without forced activation.
   page.reload(wait_until='load');ready(page);diag(page)
   expect(read(page,'control')).to_have_text('Controlled · activated')
   expect(read(page,'reporter')).to_have_text('Document controller')
   # Import a trusted fixture once to ensure presentation and update are nonmutating.
   page.get_by_role('button',name='Workspace',exact=True).click()
   def upload(page,obj):
    page.locator('#file').set_input_files({'name':'synthetic.json','mimeType':'application/json','buffer':json.dumps(obj).encode()})
   def obs(mid,mail,description,amount,balance,stamp):
    return {'source':{'provider':'gmail','mailbox_key':mail,'message_id':mid},'facts':{'sender':'issuer@example.invalid','subject':'Synthetic transaction','email_timestamp':'2026-12-08T13:00:00.000Z','cardholder_text':None,'card_last4':'0001','transaction_amount_text':amount,'transaction_description_text':description,'transaction_datetime_text':stamp,'current_balance_text':balance,'merchant_text':None,'notice_text':None}}
   reload=obs('r','synthetic-a','Retail Agent Load','CAD 500.00','CAD 500.00','12-07-2026 04:00 PM (GMT)')
   packet={'format':'paypower.evidence.v1','coverage':[],'observations':[reload,obs('r2','synthetic-b','Retail Agent Load','CAD 500.00','CAD 500.00','12-07-2026 04:00 PM (GMT)'),obs('p','synthetic-a','Bill Payment','CAD -100.00','CAD 398.05','12-08-2026 05:35 AM (GMT)'),obs('f','synthetic-a','Bill Payment','CAD -1.95','CAD 398.05','12-08-2026 05:35 AM (GMT)')]}
   upload(page,packet)
   expect(page.locator('#import-result')).to_contain_text('Imported 4')
   page.locator('#workspace').get_by_text('Profiles and cards',exact=True).click()
   page.get_by_role('textbox',name='New profile label').fill('Synthetic profile')
   page.get_by_role('button',name='Create profile',exact=True).click()
   expect(page.get_by_role('button',name='Register card',exact=True)).to_be_enabled()
   expect(page.locator('#notice')).to_contain_text('Decision saved')
   page.get_by_role('textbox',name='Last four digits').fill('0001')
   page.get_by_role('combobox',name='Registration status').select_option('active')
   page.get_by_role('combobox',name='Registration reloadability').select_option('true')
   page.get_by_role('button',name='Register card',exact=True).click()
   page.wait_for_function("key=>JSON.parse(localStorage.getItem(key)).decisions.some(d=>d.kind==='register_card')",arg=KEY,timeout=10000)
   page.get_by_role('navigation').get_by_role('button',name='Activity',exact=True).click()
   if VERSION in ('1.0.2','1.0.3','1.0.4','1.0.5','1.1.0','1.1.1','1.2.0','1.2.1','1.3.6','1.3.7','1.3.11'):
    expect(page.locator('#evidence-review')).to_contain_text('0 blocking review items')
    auto=page.locator('#automatic-copy-review')
    expect(auto.locator('summary').first).to_have_text('Automatically consolidated exact copies · 1 groups')
    auto.locator('summary').first.click()
    auto.locator('details').first.locator('summary').first.click()
    expect(auto.get_by_role('button',name='Treat as distinct events')).to_be_visible()
    page.screenshot(path=str(OUT/'102-auto-copies-mobile.png'),animations='disabled')
    auto.get_by_role('button',name='Treat as distinct events').click()
    expect(page.locator('#automatic-copy-review')).to_have_count(0)
    page.wait_for_function("key=>JSON.parse(localStorage.getItem(key)).decisions.filter(d=>d.kind==='distinct').length===2",arg=KEY)
    for n in range(2):
     hist=page.locator('[data-disclosure="decision-history"]')
     hist.evaluate("el=>{el.open=true}")
     hist.get_by_role('searchbox',name='Filter decision history').fill('distinct')
     summary=hist.locator('details > summary').filter(has_text=re.compile(r'^distinct · [0-9a-f-]{12} · current head$')).first
     expect(summary).to_be_visible()
     entry=summary.locator('..')
     entry.evaluate("el=>{el.open=true}")
     entry.get_by_role('button',name='Reverse decision').click()
     page.wait_for_function("(args)=>new Set(JSON.parse(localStorage.getItem(args[0])).decisions.filter(d=>d.kind==='reverse'&&d.stream.startsWith('distinct:')).map(d=>d.stream)).size===args[1]",arg=[KEY,n+1])
    expect(page.locator('#automatic-copy-review')).to_have_count(1)
    expect(page.locator('#evidence-review')).to_contain_text('0 blocking review items')
   else:
    expect(page.locator('#evidence-review')).to_contain_text('possible duplicate')
    page.get_by_role('button',name='Select all 1 exact-copy candidates').click()
    page.get_by_role('button',name='Confirm selected reviewed copies').click()
    expect(page.locator('#evidence-review')).to_contain_text('0 blocking review items')
   page.screenshot(path=str(OUT/'100-evidence-mobile.png'),animations='disabled')
   if VERSION in ('1.1.0','1.1.1','1.2.0','1.2.1','1.3.6','1.3.7','1.3.11'):
    page.get_by_role('navigation').get_by_role('button',name='Overview',exact=True).click()
    expect(page.locator('#notice')).not_to_be_visible(timeout=10000)
    for width,theme in [(320,'light'),(390,'dark'),(1280,'light')]:
     page.set_viewport_size({'width':width,'height':844});page.emulate_media(color_scheme=theme)
     tile=page.locator('#overview .bill-preview');expect(tile).to_have_count(1)
     expect(tile.locator('ol[aria-label="Upcoming Bill Pay"]')).to_have_count(1)
     tile=page.locator('#overview .bill-preview')
     expect(tile.locator('ol[aria-label="Previous Bill Pay"] > li')).to_have_count(5)
     expect(tile.locator('.posted-dates time')).to_have_count(1)
     expect(tile.locator('.posted-dates svg')).to_have_count(0)
     if VERSION in ('1.1.1','1.2.0','1.2.1','1.3.6','1.3.7','1.3.11'):
      assert 'Reported balance' in page.locator('#overview .balance-link').first.get_attribute('aria-label')
     if VERSION in ('1.3.6','1.3.7','1.3.11'):
      expect(page.locator('#overview [data-outlook]').first).to_be_visible()
      assert 'Unknown modeled funded principal' not in page.locator('#overview').inner_text()
     assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
     page.screenshot(path=str(OUT/f'110-timeline-{width}-{theme}.png'),animations='disabled',full_page=True)
    page.set_viewport_size({'width':390,'height':844})
    print('V110_TIMELINE_PASS',flush=True)
   page.get_by_role('button',name='Workspace',exact=True).click()
   upload(page,packet)
   expect(page.locator('#import-result')).to_contain_text('Imported 0')
   actual=json.loads(page.evaluate('(key)=>localStorage.getItem(key)',KEY))
   assert len(actual['evidence']['observations'])==4
   assert len(actual['decisions'])>=3
   page.locator('#export').evaluate("(el)=>{for(let p=el.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true}")
   with page.expect_download() as dl: page.locator('#export').click()
   backup=json.loads(pathlib.Path(dl.value.path()).read_text())
   assert backup==actual
   second=browser.new_context(viewport={'width':1280,'height':844})
   p2=second.new_page();p2.on('dialog',lambda d:d.accept());p2.goto(URL,wait_until='load')
   p2.get_by_role('button',name='Workspace',exact=True).click()
   upload(p2,backup)
   expect(p2.locator('#import-result')).to_contain_text('Workspace merged')
   assert json.loads(p2.evaluate('(key)=>localStorage.getItem(key)',KEY))==actual
   p2.screenshot(path=str(OUT/'100-merged-desktop.png'),animations='disabled')
   if VERSION in ('1.1.0','1.1.1','1.2.0','1.2.1','1.3.6','1.3.7','1.3.11'):
    prior=[]
    for i,(stamp,bal) in enumerate([('11-28-2026 10:00 AM (GMT)','CAD 305.85'),('12-01-2026 10:00 AM (GMT)','CAD 203.90'),('12-04-2026 10:00 AM (GMT)','CAD 101.95'),('12-06-2026 10:00 AM (GMT)','CAD 0.00')]):
     prior.extend([obs(f'hp{i}','synthetic-a','Bill Payment','CAD -100.00',bal,stamp),obs(f'hf{i}','synthetic-a','Bill Payment','CAD -1.95',bal,stamp)])
    upload(p2,{'format':'paypower.evidence.v1','coverage':[],'observations':prior});expect(p2.locator('#import-result')).to_contain_text('Imported 8')
    p2.get_by_role('navigation').get_by_role('button',name='Overview',exact=True).click()
    expect(p2.locator('#notice')).not_to_be_visible(timeout=10000)
    for width,theme in [(390,'light'),(1280,'dark')]:
     p2.set_viewport_size({'width':width,'height':844});p2.emulate_media(color_scheme=theme)
     tiles=p2.locator('#overview .decision-plan .posted-dates time');expect(tiles).to_have_count(5)
     times=tiles.evaluate_all('(els)=>els.map(x=>x.dateTime)');assert times==sorted(times),times
     expect(p2.locator('#overview .decision-plan .posted-dates svg')).to_have_count(0)
     assert p2.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
     p2.screenshot(path=str(OUT/f'110-full-timeline-{width}-{theme}.png'),animations='disabled',full_page=True)
    print('V110_FULL_TIMELINE_PASS',flush=True)
    p2.locator('#overview .balance-link').first.click()
    expect(p2.locator('#records')).to_be_visible()
    assert p2.locator('#records select[aria-label="Filter card"]').input_value()!='all'
    p2.locator('nav [data-view=overview]').click()
    p2.locator('#overview .remaining-grid button').first.click()
    expect(p2.locator('#planner .overview-utilization').first).to_be_visible()
    p2.locator('nav [data-view=overview]').click()
    p2.locator('#overview .remaining-grid button').nth(1).click()
    expect(p2.locator('#reload [id^=load-]').first).to_have_attribute('open','')
    p2.locator('nav [data-view=overview]').click()
    p2.locator('#overview .overnight-dates button').first.click()
    expect(p2.locator('#planner')).to_be_visible()
    p2.locator('nav [data-view=overview]').click()
    if VERSION in ('1.3.6','1.3.7','1.3.11'):
     p2.set_viewport_size({'width':360,'height':800})
     draw="""async screen => {
       const {renderDashboard,renderReload,renderSchedule}=await import('./js/views.js');
       const {defaults}=await import('./js/settings-model.js');
       const now=Date.parse('2026-12-30T18:00:00Z'),day=86400000;
       const card={card_id:'sample',account_id:'sample',card_last4:'2345',status:'active',reloadable:true,evidence_status:'confirmed',replacement_card_id:null,status_effective_at:null};
       const row=(type,amount_cents,ago,reported_balance_cents)=>({...card,type,amount_cents,reported_balance_cents,
        timestamp_precision:'second',occurred_at:new Date(now-day*ago).toISOString(),evidence_status:'confirmed',
        posted:type==='reload',scheduled_at:null,scheduled_precision:null,fingerprint:type+'-'+ago});
       const data={cards:[card],records:[row('reload',50000,22,5000),row('reload',50000,20,105000),row('bill_created',100000,16,null)],coverage:[],resolutions:[],upcomingSnapshots:[]};
       const root=document.createElement('section');root.id='synthetic-forecast';
       document.body.prepend(root);
       const view={data,profiles:[{id:'sample',label:'Synthetic profile',selected:card}]};
       if(screen==='Overview')renderDashboard(root,view,()=>{},defaults(),()=>{},now);
       if(screen==='Reload')renderReload(root,view,defaults(),()=>{},()=>{},now);
       if(screen==='Schedule')renderSchedule(root,view,{amount:100000,horizonDays:90,mode:'hybrid',method:'in_store',overrideCard:'',balanceOverride:null},{onScenario:()=>{}},defaults(),now);
     }"""
     p2.evaluate(draw,'Overview')
     scope=p2.locator('#synthetic-forecast')
     assert scope.locator('.room-row').first.get_attribute('aria-label').startswith('7d confirmed')
     assert 'Funded principal unknown' not in scope.inner_text()
     expect(scope.locator('.bill-preview').first).to_be_visible()
     expect(scope.locator('.bill-preview .overnight-dates').first.locator('time')).to_have_count(5)
     expect(scope.locator('.action-chip')).to_have_count(1)
     assert scope.locator('.action-chip').inner_text() in ('Review issue','Update records')
     assert scope.locator('.action-lines li').count()<=3
     assert scope.locator('.room-track').evaluate_all('(rs)=>rs.map(r=>r.children.length)')==[2,5,10]
     expect(scope.locator('details')).to_have_count(0)
     expect(scope.locator('.action-chip')).to_have_text('Update records')
     assert 'Verify' not in scope.inner_text()
     assert '$0.00 modeled funded principal' not in scope.inner_text()
     assert p2.evaluate('document.documentElement.scrollWidth<=innerWidth')
     def plan_rows():
      return scope.locator('.plan-list li,.action-lines li').evaluate_all('(rows)=>rows.map(r=>[r.dataset.at,r.dataset.reload,r.dataset.status])')
     baseline=plan_rows()
     assert len(baseline)==3 and all(r[2]=='Verify first' for r in baseline)
     expect(scope.locator('.room-track .modeled').first).to_be_visible()
     expect(scope.locator('.room-row strong').nth(1)).to_have_text('0/5')
     expect(scope.locator('.date-tile[data-state=deposit]')).to_have_count(1)
     expect(scope.locator('.date-tile[data-state=opportunity]').first).to_be_visible()
     expect(scope.locator('[data-elapsed=true][data-state=refresh]')).to_have_count(1)
     assert scope.locator('.bill-preview .overnight-dates').first.locator('li:not([data-elapsed]) time').evaluate_all('(ts)=>ts.slice(0,3).map(t=>t.dateTime)')==[r[0] for r in baseline]
     expect(scope.locator('.action-lines')).to_contain_text('Load')
     p2.emulate_media(color_scheme='dark')
     def capture_plan(name):
      # The app shell is outside this injected fixture. Suppress its fixed
      # navigation only for full-height captures, after testing it at width.
      nav=p2.locator('nav.shell')
      saved=nav.evaluate("el=>el.getAttribute('style')")
      try:
       nav.evaluate("el=>el.style.setProperty('display','none','important')")
       expect(nav).to_be_hidden()
       scope.screenshot(path=str(OUT/name),animations='disabled')
      finally:
       nav.evaluate("(el,old)=>old===null?el.removeAttribute('style'):el.setAttribute('style',old)",saved)
     for screen in ('Overview','Reload','Schedule'):
      if screen!='Overview':
       scope.evaluate('el=>el.remove()')
       p2.evaluate(draw,screen)
      assert plan_rows()==baseline,screen
      if screen!='Overview':expect(scope.locator('.plan-range')).to_contain_text('ET')
      if screen=='Schedule':
       expect(scope.locator('.conditional-plan')).to_contain_text('balance after payment')
       expect(scope.locator('.conditional-plan')).to_contain_text('31-day projection')
       expect(scope.locator('.plan-status')).to_have_text('Verify')
       expect(scope.locator('.plan-list')).to_contain_text('× $500')
       assert scope.locator('.plan-list li').evaluate_all("rs=>rs.map(r=>r.children[2].textContent)")==['—','Dec 31','Jan 6']
       expect(scope.locator('.decision-plan')).to_contain_text('Fund before')
       expect(scope.locator('.decision-plan')).to_contain_text('Jan 1, 2027, 00:00 ET')
      if screen=='Reload':
       expect(scope.locator('.conditional-queue')).to_contain_text('Conditional total')
       assert 'No verified reload recommendation' not in scope.inner_text()
       expect(scope.locator('.plan-list')).not_to_be_visible()
       assert scope.locator('[data-state=conditional]').evaluate_all('(rows)=>rows.map(r=>r.dataset.deadline)')==[a for a,b,c in baseline if int(b)]
       assert scope.locator('.conditional-queue small').count()>0
      if screen=='Schedule':
       assert scope.evaluate("el=>el.querySelector('.timeline').nextElementSibling.dataset.disclosure==='schedule-overview'")
       assert scope.locator('details[open]').count()==0
       assert scope.locator('.timeline > .timeline-item').evaluate_all('(rs)=>rs.every(r=>Date.parse(r.dataset.at)<=Date.parse("2026-12-30T18:00:00Z")+31*86400000)')
       assert 'Verify first' not in scope.locator('.timeline').inner_text()
       expect(scope.locator('.load-event summary .deadline').first).to_contain_text('Before')
      if screen=='Schedule':
       assert scope.locator('.suggested-event').evaluate_all('(rows)=>rows.slice(0,3).map(r=>r.dataset.at)')==[r[0] for r in baseline]
       expect(scope.locator('.load-event').first).to_contain_text('Conditional reload')
      if screen=='Reload':expect(scope.locator('.reload-batch')).to_have_count(0)
      for width in (360,412):
       p2.set_viewport_size({'width':width,'height':850})
       assert scope.evaluate('el=>el.scrollWidth<=el.clientWidth'),(screen,width)
       if screen=='Overview':
        assert scope.locator('.action-lines').evaluate('el=>el.getBoundingClientRect().bottom-el.closest("article").getBoundingClientRect().top')<670
        assert scope.locator('.action-lines button').first.evaluate('el=>el.getBoundingClientRect().height')>=48
       assert p2.locator('nav.shell button span').evaluate_all('(labels)=>labels.length===4 && labels.every(s=>s.offsetHeight<=parseFloat(getComputedStyle(s).lineHeight)+1)')
       # Capture the component without the unrelated fixed app shell crossing the full-height image.
       capture_plan(f'1311-{screen}-{width}.png')
       if screen=='Schedule':
        funding=scope.locator('[data-disclosure=schedule-overview]')
        funding.locator('summary').first.click()
        assert scope.evaluate('el=>el.scrollWidth<=el.clientWidth')
        capture_plan(f'1311-funding-{width}.png')
        funding.locator('summary').first.click()
      if screen=='Overview':
       action=scope.locator('.action-lines button').first
       action.focus()
       expect(action).to_be_focused()
     scope.evaluate('el=>el.remove()')
     order=p2.evaluate("""async()=>{
       const {orderedProfiles,renderPlanningSettings}=await import('./js/views.js');
       const {defaults}=await import('./js/settings-model.js');
       const root=document.createElement('div'),profiles=['P2','P10','P1'].map(label=>({label}));
       renderPlanningSettings(root,defaults(),null,{});
       const select=root.querySelector('select[aria-label="Account order"]');
       const names=()=>orderedProfiles({profiles}).map(p=>p.label).join(',');
       const a=names();
       select.value='reverse';select.dispatchEvent(new Event('change'));const b=names();
       select.value='normal';select.dispatchEvent(new Event('change'));
       return [a,b,names(),profiles.map(p=>p.label).join(',')];
     }""")
     assert order==['P1,P2,P10','P10,P2,P1','P1,P2,P10','P2,P10,P1']
     compare_layout(browser,state,tmp,backup,draw)
     print('V137_OPERATIONAL_PASS',flush=True)
     print('V135_CONDITIONAL_PASS',flush=True)
   if VERSION in ('1.2.0','1.2.1','1.3.6','1.3.7','1.3.11'):
    p2.get_by_role('button',name='Workspace',exact=True).click()
    form=p2.locator('#management form[data-window="24"]').first
    form.evaluate("(el)=>{for(let p=el;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true}")
    form.get_by_label('Remaining CAD').fill('0')
    form.get_by_role('button',name='Save verified limit').click()
    expect(form.get_by_role('button',name='Undo limit')).to_be_visible()
    assert p2.evaluate('document.documentElement.scrollWidth<=innerWidth')
    full=json.loads(p2.evaluate('(key)=>localStorage.getItem(key)',KEY))
    assert any(d['kind']=='limit_24' and d['value']['remaining']==0 for d in full['decisions'])
    with p2.expect_download() as compatible:
     p2.get_by_role('button',name='Export v1.1 compatible copy').click()
    clean=json.loads(pathlib.Path(compatible.value.path()).read_text())
    assert clean=={**full,'decisions':[d for d in full['decisions'] if not d['stream'].startswith('limit_')]}
    assert json.loads(p2.evaluate('(key)=>localStorage.getItem(key)',KEY))==full
    p2.set_viewport_size({'width':390,'height':844})
    assert p2.evaluate('document.documentElement.scrollWidth<=innerWidth')
    p2.screenshot(path=str(OUT/'120-issuer-limits-dark.png'),animations='disabled',full_page=True)
    p2.get_by_role('navigation').get_by_role('button',name='Overview',exact=True).click()
    expect(p2.locator('#overview [data-verification]').first).to_be_visible()
    for plan in p2.locator('#overview [data-verification="Verify first"]').all():
     expect(plan).not_to_contain_text('Verify payment')
     expect(plan.locator('xpath=ancestor::article').locator('.action-chip')).to_be_visible()
    expect(p2.locator('#overview .action-summary')).to_have_count(0)
    print('V120_VERIFICATION_PASS',flush=True)
   second.close()
   assert all(snap(page).get(k)=='{}' for k in ('paypower.workspace.v2','paypower.settings.v1','unrelated.sibling'))
   print('UI_IMPORT_MERGE_PASS immutable evidence, reviewed duplicate, reimport and independent context restore',flush=True)
   if VERSION in ('1.0.1','1.0.2','1.0.3','1.0.4','1.0.5','1.1.0','1.1.1','1.2.0','1.2.1','1.3.6','1.3.7','1.3.11'):
    onboard=browser.new_context(viewport={'width':390,'height':844},color_scheme='dark')
    op=onboard.new_page();op.on('pageerror',lambda e:errors.append(str(e)));accept=[False];op.on('dialog',lambda d:d.accept() if accept[0] else d.dismiss());op.goto(URL,wait_until='load')
    expect(op.get_by_role('button',name='Import evidence or workspace backup')).to_be_visible()
    op.get_by_role('button',name='Import evidence or workspace backup').click()
    fixture=[]
    for i in range(24):
     item=obs('onboard-'+str(i),'synthetic-a','Retail Agent Load','CAD 10.00','CAD '+str(100+i)+'.00','12-08-2026 05:35 AM (GMT)')
     item['facts']['card_last4']='0001' if i<12 else '0002';item['facts']['cardholder_text']='Synthetic A' if i<12 else 'Synthetic B';fixture.append(item)
    upload(op,{'format':'paypower.evidence.v1','coverage':[],'observations':fixture})
    expect(op.locator('#import-result')).to_contain_text('Imported 24')
    op.get_by_role('navigation').get_by_role('button',name='Overview',exact=True).click()
    op.get_by_role('button',name='Confirm 2 candidate cards').click()
    expect(op.locator('#card-onboarding')).to_contain_text('2 candidate card suffixes')
    assert op.locator('#card-onboarding fieldset').count()==2
    expect(op.locator('#card-onboarding')).to_be_focused()
    expect(op.locator('#evidence-review')).to_contain_text('Historical evidence is not certified')
    op.screenshot(path=str(OUT/'101-onboarding-390-dark.png'),animations='disabled')
    for width,theme in [(320,'light'),(1280,'dark')]:
     op.set_viewport_size({'width':width,'height':844});op.emulate_media(color_scheme=theme)
     assert op.evaluate('document.documentElement.scrollWidth<=innerWidth'),(width,theme)
     op.locator('#card-onboarding').scroll_into_view_if_needed()
     op.screenshot(path=str(OUT/f'101-onboarding-{width}-{theme}.png'),animations='disabled')
    before_onboarding=op.evaluate('(key)=>localStorage.getItem(key)',KEY)
    for suffix in ('0001','0002'):
     op.get_by_role('combobox',name='Profile for card '+suffix).select_option('new')
     op.get_by_role('textbox',name='New profile label '+suffix).fill('Synthetic '+suffix)
     op.get_by_role('combobox',name='Status for card '+suffix).select_option('active')
     op.get_by_role('combobox',name='Reloadability for card '+suffix).select_option('true')
     op.get_by_role('checkbox',name='Confirm card '+suffix).check()
    op.get_by_role('button',name='Register confirmed cards').click()
    assert op.evaluate('(key)=>localStorage.getItem(key)',KEY)==before_onboarding
    accept[0]=True
    op.get_by_role('button',name='Register confirmed cards').focus()
    op.keyboard.press('Enter')
    expect(op.locator('#evidence-review')).to_contain_text('0 blocking review items')
    expect(op.locator('#evidence-review')).to_be_focused()
    saved=json.loads(op.evaluate('(key)=>localStorage.getItem(key)',KEY))
    assert len(saved['decisions'])==4 and len(saved['evidence']['observations'])==24
    assert saved['evidence']==json.loads(before_onboarding)['evidence']
    op.screenshot(path=str(OUT/'101-onboarding-complete.png'),animations='disabled')
    if VERSION in ('1.0.5','1.1.0','1.1.1','1.2.0','1.2.1','1.3.6','1.3.7','1.3.11'):
     start='2026-01-01T12:00:00.000Z';end='2026-05-01T12:00:00.000Z'
     counts={'matched':0,'retained':0,'excluded':0,'inaccessible':0,'parse_failed':0}
     legacy=[{'provider':'gmail','mailbox_key':'synthetic-'+m,'from':start,'through':end,'folders':['mail'],'search_complete':False,'query':'newer_than:120d {paypower "pay power"} subject:"Cardholder Alert"','counts':counts} for m in ('a','b','c')]
     op.get_by_role('button',name='Workspace',exact=True).click()
     upload(op,{'format':'paypower.evidence.v1','coverage':legacy,'observations':[]})
     op.get_by_role('navigation').get_by_role('button',name='Overview',exact=True).click()
     expect(op.get_by_role('heading',name='Acquisition recovery required')).to_be_visible()
     expect(op.get_by_text('3 unresolved coverage issue(s). Financial recommendations remain withheld',exact=False)).to_be_visible()
     for width in (360,412):
      op.set_viewport_size({'width':width,'height':850})
      op.emulate_media(color_scheme='dark')
      expect(op.locator('#overview .decision-plan')).to_have_count(0)
      op.screenshot(path=str(OUT/f'1311-blocked-{width}.png'),animations='disabled')
     op.get_by_role('button',name='Review evidence').click()
     expect(op.locator('#evidence-review')).to_contain_text('3 blocking review items')
     op.set_viewport_size({'width':390,'height':844});op.emulate_media(color_scheme='light')
     op.locator('#evidence-review').scroll_into_view_if_needed()
     op.screenshot(path=str(OUT/'105-coverage-blocked-mobile.png'),animations='disabled')
     lo=int(dt.datetime.fromisoformat(start).timestamp())-1;hi=int(dt.datetime.fromisoformat(end).timestamp())
     fixed=[dict(c,search_complete=True,folders=['mail','spam','trash'],query='in:anywhere {paypower "pay power"} subject:"Cardholder Alert" after:'+str(lo)+' before:'+str(hi)) for c in legacy]
     op.get_by_role('button',name='Workspace',exact=True).click()
     upload(op,{'format':'paypower.evidence.v1','coverage':fixed,'observations':[]})
     op.get_by_role('navigation').get_by_role('button',name='Activity',exact=True).click()
     expect(op.locator('#evidence-review')).to_contain_text('0 blocking review items')
     expect(op.locator('#evidence-review')).to_contain_text('3 recorded incomplete · 0 unresolved coverage issue(s)')
     coverage_workspace=json.loads(op.evaluate('(key)=>localStorage.getItem(key)',KEY))
     assert len(coverage_workspace['evidence']['coverage'])==6 and coverage_workspace['decisions']==saved['decisions'] and coverage_workspace['evidence']['observations']==saved['evidence']['observations']
     op.set_viewport_size({'width':1280,'height':844});op.emulate_media(color_scheme='dark')
     op.locator('#evidence-review').scroll_into_view_if_needed()
     assert op.evaluate('document.documentElement.scrollWidth<=innerWidth')
     op.screenshot(path=str(OUT/'105-coverage-repaired-desktop.png'),animations='disabled')
     print('COVERAGE_PASS three historical intervals retained, complete fixed retry clears only coverage blockers',flush=True)
    if VERSION in ('1.0.3','1.0.4','1.0.5','1.1.0','1.1.1','1.2.0','1.2.1','1.3.6','1.3.7','1.3.11'):
     notices=[]
     for i,suffix in enumerate(('8001','8002','8003')):
      item=obs('historical-'+str(i),'synthetic-a',None,None,None,None)
      item['facts'].update(card_last4=suffix,cardholder_text='Synthetic Holder',notice_text='The status of your PayPower Prepaid Mastercard® ending in *'+suffix+' has recently changed.')
      if VERSION in ('1.0.4','1.0.5','1.1.0','1.1.1','1.2.0','1.2.1','1.3.6','1.3.7','1.3.11'): item['facts']['sender']=None
      notices.append(item)
     op.get_by_role('button',name='Workspace',exact=True).click()
     upload(op,{'format':'paypower.evidence.v1','coverage':[],'observations':notices})
     expect(op.locator('#import-result')).to_contain_text('Imported 3')
     op.get_by_role('navigation').get_by_role('button',name='Activity',exact=True).click()
     expect(op.locator('#evidence-review')).to_contain_text('0 blocking review items')
     expect(op.locator('#card-onboarding')).to_have_count(0)
     historical=op.locator('#historical-status-review')
     expect(historical.locator('summary').first).to_have_text('Historical status-only evidence · 3 notices')
     historical.locator('summary').first.click()
     historical.locator('details > summary').first.click()
     expect(historical.get_by_role('button',name='Configure cards')).to_be_visible()
     after=json.loads(op.evaluate('(key)=>localStorage.getItem(key)',KEY))
     assert after['decisions']==saved['decisions'] and len(after['evidence']['observations'])==27
     op.set_viewport_size({'width':390,'height':844});op.emulate_media(color_scheme='light')
     historical.scroll_into_view_if_needed()
     assert op.evaluate('document.documentElement.scrollWidth<=innerWidth')
     op.screenshot(path=str(OUT/'103-status-only-mobile.png'),animations='disabled')
     op.set_viewport_size({'width':1280,'height':844});op.emulate_media(color_scheme='dark')
     historical.scroll_into_view_if_needed()
     assert op.evaluate('document.documentElement.scrollWidth<=innerWidth')
     op.screenshot(path=str(OUT/'103-status-only-desktop.png'),animations='disabled')
     later=obs('later','synthetic-a','Retail Agent Load','CAD 10.00','CAD 10.00','12-09-2026 01:00 PM (GMT)')
     later['facts'].update(card_last4='8001',cardholder_text='Synthetic Holder')
     op.get_by_role('button',name='Workspace',exact=True).click()
     upload(op,{'format':'paypower.evidence.v1','coverage':[],'observations':[later]})
     expect(op.locator('#import-result')).to_contain_text('Imported 1')
     op.get_by_role('navigation').get_by_role('button',name='Activity',exact=True).click()
     expect(op.locator('#card-onboarding')).to_contain_text('1 candidate card suffixes')
     expect(op.locator('#evidence-review')).to_contain_text('2 blocking review items')
     expect(op.locator('#historical-status-review').locator('summary').first).to_have_text('Historical status-only evidence · 2 notices')
     assert json.loads(op.evaluate('(key)=>localStorage.getItem(key)',KEY))['decisions']==saved['decisions']
     print('STATUS_ONLY_PASS three nonblocking notices, no registration, immutable decisions, later activity restores review',flush=True)
     if VERSION in ('1.0.4','1.0.5','1.1.0','1.1.1','1.2.0','1.2.1','1.3.6','1.3.7','1.3.11'):
      enriched=dict(notices[1]);enriched['facts']=dict(enriched['facts'],sender='issuer@example.invalid')
      copy=dict(notices[1]);copy['source']=dict(copy['source'],mailbox_key='synthetic-b',message_id='copy-status')
      op.get_by_role('button',name='Workspace',exact=True).click()
      upload(op,{'format':'paypower.evidence.v1','coverage':[],'observations':[enriched,copy]})
      expect(op.locator('#import-result')).to_contain_text('Imported 2')
      op.get_by_role('navigation').get_by_role('button',name='Activity',exact=True).click()
      expect(op.locator('#sender-enrichment-review').locator('summary').first).to_have_text('Automatically reconciled sender metadata · 1 sources')
      expect(op.locator('#automatic-copy-review').locator('summary').first).to_have_text('Automatically consolidated exact copies · 1 groups')
      expect(op.locator('#historical-status-review').locator('summary').first).to_have_text('Historical status-only evidence · 2 notices')
      expect(op.locator('#evidence-review')).to_contain_text('2 blocking review items')
      op.locator('#sender-enrichment-review').evaluate("el=>{el.open=true}")
      op.locator('#sender-enrichment-review').scroll_into_view_if_needed()
      op.screenshot(path=str(OUT/'104-metadata-desktop.png'),animations='disabled')
      op.set_viewport_size({'width':390,'height':844});op.emulate_media(color_scheme='light')
      assert op.evaluate('document.documentElement.scrollWidth<=innerWidth')
      op.locator('#sender-enrichment-review').scroll_into_view_if_needed()
      op.screenshot(path=str(OUT/'104-metadata-mobile.png'),animations='disabled')
      print('METADATA_PASS null sender status notices, enriched representation and cross-mailbox copy, material review unchanged',flush=True)
    onboard.close()
    print('ONBOARDING_PASS 24 observations, 2 candidate groups, 4 typed decisions, immutable evidence, cancelled batch unchanged',flush=True)
   before=snap(page)
   # Capacity probe uses an isolated context and synthetic records only.
   cap=browser.new_context()
   cp=cap.new_page();cp.goto(URL,wait_until='load')
   metrics=cp.evaluate("""async key=>{
    const W=await import('/paypower/js/evidence-workspace.js'),P=await import('/paypower/js/evidence-persistence.js');
    const E=await import('/paypower/js/evidence.js'),J=await import('/paypower/js/evidence-projection.js');
    const store=P.createWorkspaceStore(localStorage,navigator.locks),results=[];
    for(const k of ['paypower.workspace.v2','unrelated.sibling'])localStorage.setItem(k,'x'.repeat(262144));
    for(const [label,count] of [['120d',272],['1y',828],['3y',2482],['5y',4140]]){
     const start=performance.now(),prior=await store.load();
     try{
      const observations=Array.from({length:count},(_,i)=>({source:{provider:'gmail',mailbox_key:'synthetic-mailbox-a',message_id:'synthetic-message-'+i},facts:{...Object.fromEntries(E.FACT_KEYS.map(k=>[k,null])),sender:'issuer@example.invalid',subject:'Synthetic issuer transaction',email_timestamp:new Date(Date.UTC(2026,0,1)+i*3600000).toISOString(),cardholder_text:'Synthetic Cardholder',card_last4:'0001',transaction_amount_text:'CAD 10.00',transaction_description_text:'Retail Agent Load',transaction_datetime_text:new Date(Date.UTC(2026,0,1)+i*3600000).toLocaleString('en-US',{timeZone:'UTC',month:'2-digit',day:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:true}).replaceAll('/','-').replace(',','')+' (GMT)',current_balance_text:'CAD '+(i+1)*10+'.00'}}));
      let w=(await W.importEvidencePackage(W.freshEvidenceWorkspace(),{format:'paypower.evidence.v1',coverage:[],observations})).workspace;
      w=await W.appendEvidenceDecision(w,{kind:'register_card',target:'card-A',value:{card_id:'card-A',card_last4:'0001',account_id:'account-A',status:'active',reloadable:true,status_effective_at:null,evidence_status:'user',replacement_card_id:null}});
      const bytes=new TextEncoder().encode(W.encodeEvidenceWorkspace(w)).length;
      const committed=await store.commit(prior.raw,()=>w),load=await store.load(),view=await J.projectEvidenceWorkspace(load.workspace);
      if(committed.raw!==load.raw||view.data.records.length!==count)throw Error('roundtrip mismatch');
      results.push({label,count,bytes,ms:Math.round(performance.now()-start),ok:true});
     }catch(e){results.push({label,count,ok:false,error:String(e),priorPreserved:localStorage.getItem(key)===prior.raw});break}
    }
    return results;
   }""",KEY)
   print('CAPACITY',json.dumps(metrics),flush=True)
   (OUT/'capacity.json').write_text(json.dumps(metrics,indent=2))
   cap.close()
   assert len(metrics)==4 and all(x['ok'] for x in metrics),metrics
   # Chromium hard reload is a real browser bypass, not a production override.
   cdp=ctx.new_cdp_session(page)
   with page.expect_navigation(wait_until='load'):cdp.send('Page.reload',{'ignoreCache':True})
   cdp.detach()
   expect(read(page,'status')).to_contain_text('Cache saved',timeout=15000)
   assert page.evaluate('navigator.serviceWorker.controller===null')
   diag(page);expect(read(page,'control')).to_have_text('Not controlled')
   page.reload(wait_until='load');ready(page)
   assert snap(page)==before
   # Restored document / focus events coalesce and cause no update or navigation.
   diag(page)
   hits=len(state['hits']);url=page.url
   page.evaluate("()=>{for(let i=0;i<30;i++){window.dispatchEvent(new Event('focus'));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))}}")
   expect(read(page,'status')).to_have_text('Offline ready')
   assert page.url==url and snap(page)==before
   assert len(state['hits'])==hits
   print('G1_G2_PASS actual uncontrolled navigation, activated worker, normal reload, hard reload bypass, event refresh',flush=True)
   for theme in ('light','dark'):
    page.emulate_media(color_scheme=theme)
    for width in (320,390,1280):
     page.set_viewport_size({'width':width,'height':844})
     expect(read(page,'cache')).to_have_text('Complete')
     assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(theme,width)
     assert page.locator('#pwa-details').bounding_box()['width']>=min(width-48,608),(theme,width,'diagnostic width')
     page.screenshot(path=str(OUT/f'100-ready-{width}-{theme}.png'),animations='disabled')
     page.locator('#pwa-details > summary').click()
     page.screenshot(path=str(OUT/f'100-collapsed-{width}-{theme}.png'),animations='disabled')
     page.locator('#pwa-details > summary').click()
     page.evaluate("document.documentElement.style.fontSize='200%'")
     assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(theme,width,'200%')
     page.evaluate("document.documentElement.style.fontSize=''")
   summary=page.locator('#pwa-details > summary');summary.focus()
   page.keyboard.press('Enter');assert page.locator('#pwa-details').get_attribute('open') is None
   page.keyboard.press('Enter');assert page.locator('#pwa-details').get_attribute('open') is not None
   assert page.locator('#pwa-status').get_attribute('role')=='status'
   assert read(page,'release').inner_text()==MANIFEST['release']
   assert snap(page)==before
   print('G3_PASS responsive diagnostic disclosure, keyboard and both themes',flush=True)
   # Cold offline navigation is genuinely controlled.
   page.close();ctx.set_offline(True);page=new_page(URL+'?offline=1')
   expect(read(page,'status')).to_have_text('Offline · saved release ready',timeout=15000)
   assert page.evaluate('navigator.serviceWorker.controller!==null')
   assert snap(page)==before
   ctx.set_offline(False);ready(page)
   # Test update waiting while another controlled tab remains open, using exact baseline rollback.
   state.update(root=B)
   other=new_page(URL+'?other=1');ready(other)
   expect(read(page,'check')).to_be_enabled();read(page,'check').click()
   page.wait_for_function("async()=>Boolean((await navigator.serviceWorker.getRegistration()).waiting)",timeout=15000)
   expect(read(page,'status')).to_contain_text('Offline ready · Update waiting')
   expect(read(page,'guidance')).to_contain_text('close all PayPower windows')
   diag(page);expect(read(page,'waiting')).to_have_text('installed')
   expect(read(page,'release')).to_have_text(MANIFEST['release'])
   page.emulate_media(color_scheme='dark')
   page.set_viewport_size({'width':1280,'height':844})
   page.screenshot(path=str(OUT/'100-waiting-1280-dark.png'),animations='disabled')
   assert snap(page)==before and snap(other)==before
   sibling=new_page(ORIGIN+'/sibling/')
   page.close();assert other.locator('.version').inner_text()==VERSION;other.close()
   until(lambda:sibling.evaluate("async()=>{const r=await navigator.serviceWorker.getRegistration('/paypower/');return r?.active?.state==='activated'&&!r.waiting&&!r.installing}"),'rollback activation')
   page=new_page();expect(page.locator('.version')).to_have_text(ROLLBACK_VERSION)
   expect(read(page,'status')).to_contain_text('Offline ready')
   assert snap(page)==before
   assert not errors,errors
   assert not [url for url in requests if not url.startswith(ORIGIN+'/') and not url.startswith('blob:')],requests
   print('G4_RUNTIME_PASS exact rollback, offline and storage preserved; natural waiting unchanged',flush=True)
   if VERSION in ('1.3.6','1.3.7','1.3.11'):
    from controlled_fixture import exercise
    exercise(browser,state,tmp,A,MANIFEST,URL,KEY,OUT)
   browser.close()
 finally:server.shutdown();server.server_close()
