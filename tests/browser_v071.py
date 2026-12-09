"""Matched candidate/baseline smoke; invented fixture only, never private records."""
import datetime as dt,json,os,pathlib,subprocess,tempfile,time
from playwright.sync_api import sync_playwright,expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
NOW=dt.datetime(2026,12,9,15,0,tzinfo=dt.timezone.utc);D=dt.timedelta(days=1);H=dt.timedelta(hours=1)
def stamp(t):return t.isoformat(timespec='milliseconds').replace('+00:00','Z')
def card(id,suffix):return dict(card_id=id,card_last4=suffix,account_id=id,status='active',reloadable=True,status_effective_at=None,replacement_card_id=None,evidence_status='confirmed')
def rec(c,t,a,at,balance=None,**extra):return dict(card_id=c['card_id'],card_last4=c['card_last4'],type=t,amount_cents=a,reported_balance_cents=balance,occurred_at=stamp(at),timestamp_precision='second' if t in ('bill_created','bill_cancelled') else 'minute',posted=t not in ('bill_created','bill_cancelled'),evidence_status='confirmed',**extra)
def notice(c,t,when):return rec(c,'bill_created',100000,t,scheduled_at=stamp(when),scheduled_precision='second')
a,b,c,d=[card(x,str(7301+i)) for i,x in enumerate(['Historical','Future','Stale','CashCheckpoint'])]
# Invented, equivalent limit/clock scenarios; not imported owner records.
def ts(v):return dt.datetime.fromisoformat(v+'+00:00')
rows=[rec(a,'reload',205000,ts('2026-12-05T20:00:00'),205000),rec(a,'bill_created',100000,ts('2026-12-06T22:00:00')),rec(a,'bill_created',100000,ts('2026-12-08T22:00:00')),
 rec(b,'reload',50000,NOW-D,50000),notice(b,NOW-70*D,NOW+5*D),
 rec(c,'reload',550000,ts('2026-11-12T20:00:00'),550000),
 rec(d,'reload',150000,NOW-4*D,150000),notice(d,NOW-4*D+H,NOW-2*D),rec(d,'bill_created',10000,NOW-D,scheduled_at=stamp(NOW+3*D),scheduled_precision='second')]
for i,(v,principal) in enumerate([('2026-11-13T05:35:00',99000),('2026-11-15T09:35:00',99000),('2026-11-28T14:49:00',100000),('2026-12-02T17:08:00',100000),('2026-12-06T05:35:00',100000)]):
 balance=51025 if i==4 else None
 rows.extend([rec(c,'bill_payment',-principal,ts(v),balance),rec(c,'bill_fee',-195,ts(v),balance)])
with tempfile.TemporaryDirectory() as temp:
 tmp=pathlib.Path(temp);out=pathlib.Path(os.environ['PAYPOWER_VISUAL_OUT']);out.mkdir(parents=True,exist_ok=True)
 fixture=tmp/'synthetic.json';fixture.write_text(json.dumps(dict(schema_version='1.0.0',cards=[a,b,c,d],records=rows,coverage=[],resolutions=[])))
 base=tmp/'base';base.mkdir()
 subprocess.run(['tar','-xf','-','-C',str(base)],input=subprocess.check_output(['git','archive','ed715eae41cb68dfb82ef8c3b798f2a2e4b189e1'],cwd=ROOT),check=True)
 servers=[subprocess.Popen(['python3','-m','http.server',str(port),'--bind','127.0.0.1'],cwd=path,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL) for port,path in [(8765,ROOT),(8766,base)]]
 try:
  time.sleep(.6)
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
   errors=[];external=[]
   def make(port,version):
    ctx=browser.new_context(viewport={'width':390,'height':844},reduced_motion='reduce',accept_downloads=True);page=ctx.new_page();page.clock.set_fixed_time(NOW)
    page.on('pageerror',lambda e:errors.append(str(e)))
    def route(q):
     if q.request.url.startswith('http://127.0.0.1:'+str(port)+'/'):q.continue_()
     else:external.append(q.request.url);q.abort()
    ctx.route('**/*',route);page.on('dialog',lambda d:d.accept());page.goto('http://127.0.0.1:'+str(port)+'/',wait_until='networkidle');expect(page.locator('.version')).to_have_text(version)
    return page
   def nav(page,name):page.get_by_role('navigation',name='Workspace sections').get_by_role('button',name=name,exact=True).click()
   def profile(page,key):return page.locator('#overview .profile-card[data-profile="'+key+'"]')
   page,bp=make(8765,'0.7.1'),make(8766,'0.7.0')
   for pg in (page,bp):
    nav(pg,'Workspace');pg.locator('#file').set_input_files(fixture);expect(pg.locator('#notice')).to_contain_text('Imported');expect(pg.locator('#file')).to_be_enabled()
    nav(pg,'Overview');expect(pg.locator('#overview .profile-card')).to_have_count(4)
   expect(profile(page,'Historical').locator('.next-action')).not_to_have_attribute('data-action','blocked')
   expect(profile(page,'Historical')).to_contain_text('Next available payment')
   expect(profile(page,'Historical').locator('.action-primary')).to_contain_text('Dec 14')
   expect(profile(page,'Historical')).to_contain_text('Modeled cash')
   expect(profile(page,'Historical')).to_contain_text('Dec 9')
   expect(profile(page,'Historical')).not_to_contain_text('Failed-attempt velocity uncertain')
   expect(profile(page,'Stale').locator('.action-primary')).to_contain_text('Dec 13')
   expect(profile(page,'Stale')).not_to_contain_text('Failed-attempt velocity uncertain')
   expect(profile(page,'Future').locator('.next-action')).to_have_attribute('data-action','blocked')
   expect(profile(page,'Stale')).to_contain_text('Records through')
   expect(profile(page,'CashCheckpoint')).to_contain_text('Records through')
   expect(profile(page,'CashCheckpoint')).not_to_contain_text('Failed-attempt velocity uncertain')
   expect(profile(page,'CashCheckpoint').locator('.next-action')).not_to_have_attribute('data-action','blocked')
   before=bp.evaluate("JSON.parse(localStorage.getItem('paypower.workspace.v2')).source.records.length")
   after=page.evaluate("JSON.parse(localStorage.getItem('paypower.workspace.v2')).source.records.length")
   assert before==after==len(rows)
   for theme in ('light','dark'):
    for width in (390,1280):
     for pg,label in ((bp,'baseline'),(page,'candidate')):
      pg.emulate_media(color_scheme=theme);pg.set_viewport_size({'width':width,'height':844})
      for name,section in [('Overview','overview'),('Reload','reload'),('Schedule','planner'),('Activity','records')]:
       nav(pg,name);assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth'),(label,theme,width,name)
       if name=='Activity':
        box=pg.locator('#pending-review')
        if not box.evaluate('(e)=>e.open'):box.locator(':scope > summary').click()
       if label=='candidate':expect(pg.locator('#'+section)).to_have_attribute('data-account-reconstructions','4')
       pg.screenshot(path=str(out/f'v071-{label}-{width}-{theme}-{name}.png'),animations='disabled',full_page=name!='Activity')
   for width in (320,640):
    page.set_viewport_size({'width':width,'height':844})
    for name in ('Overview','Reload','Schedule','Activity'):
     nav(page,name);assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(width,name)
   nav(page,'Activity');box=page.locator('#pending-review')
   if not box.evaluate('(e)=>e.open'):box.locator(':scope > summary').click()
   hist=page.locator('details[data-disclosure="notice-historical"]');expect(hist).to_contain_text('historical notices')
   expect(page.locator('#pending-review')).not_to_contain_text('Preferred group attribution')
   nav(page,'Workspace');backup=page.locator('details[data-disclosure="backup"]')
   if not backup.evaluate('(e)=>e.open'):backup.locator(':scope > summary').click()
   expect(page.locator('#export')).to_be_enabled()
   with page.expect_download() as dl:page.locator('#export').click()
   path=tmp/'backup.json';dl.value.save_as(path);raw=json.loads(path.read_text());assert len(raw['source']['records'])==len(rows) and len(raw['changes'])==0
   assert not errors,errors;assert not external,external
   print('V071_BROWSER_PASS identical synthetic comparison, true future blocker, stale caution, all views matched, reflow and backup')
   browser.close()
 finally:
  for server in servers:server.terminate();server.wait(timeout=5)
