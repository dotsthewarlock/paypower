"""R1-R8 integrated, matched hosted synthetic acceptance. No private data."""
import datetime as dt,json,os,pathlib,subprocess,tempfile,time,statistics
from playwright.sync_api import sync_playwright,expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
NOW=dt.datetime(2026,12,8,15,0,tzinfo=dt.timezone.utc)
D=dt.timedelta(days=1);H=dt.timedelta(hours=1)
def stamp(t):return t.isoformat(timespec='milliseconds').replace('+00:00','Z')
def card(id,suffix):return dict(card_id=id,card_last4=suffix,account_id=id,status='active',reloadable=True,status_effective_at=None,replacement_card_id=None,evidence_status='confirmed')
def rec(c,t,amount,at,balance=None,**extra):
 return dict(card_id=c['card_id'],card_last4=c['card_last4'],type=t,amount_cents=amount,reported_balance_cents=balance,occurred_at=stamp(at),timestamp_precision='second' if t in ('bill_created','bill_cancelled') else 'minute',posted=t not in ('bill_created','bill_cancelled'),evidence_status='confirmed',**extra)
def notice(c,a,t,when):return rec(c,'bill_created',a,t,scheduled_at=stamp(when),scheduled_precision='second')
def post(day):return dt.datetime.fromisoformat(day+'T05:35:00+00:00')
a,u,s,n,r,k,o,x,h=[card(id,str(7101+i)) for i,id in enumerate(['Aggregate','Unique','Stale','Terminal','Review','Replacement','Old','Shortfall','History'])]
o.update(account_id='Replacement',status='retired',reloadable=False,replacement_card_id='Replacement')
def group(c):
 return [rec(c,'reload',350000,NOW-60*D,350000),rec(c,'bill_created',99000,NOW-8*D),rec(c,'bill_created',99000,NOW-7*D),rec(c,'bill_payment',-99000,post('2026-12-03'),250805),rec(c,'bill_fee',-195,post('2026-12-03'),250805),rec(c,'bill_payment',-99000,post('2026-12-06'),151610),rec(c,'bill_fee',-195,post('2026-12-06'),151610)]
t=post('2026-12-06');c=NOW-45*D
rows=group(a)+[rec(u,'reload',300000,NOW-7*D,300000),rec(u,'bill_created',100000,t-6*H),rec(u,'bill_payment',-100000,t,199805),rec(u,'bill_fee',-195,t,199805),
 rec(s,'reload',300000,NOW-5*D,300000),notice(s,100000,NOW-3*D,NOW-D),
 rec(n,'reload',50000,c-20*D,50000),rec(n,'maintenance_fee',-100,c-D,49900),rec(n,'bill_created',99500,c),rec(n,'maintenance_fee',-100,c+D,49800),rec(n,'reload',250000,c+5*D,299800),rec(n,'maintenance_fee',-100,c+9*D,299650),rec(n,'bill_payment',-99000,c+12*D,200455),rec(n,'bill_fee',-195,c+12*D,200455),
 rec(r,'reload',300000,NOW-60*D,300000),rec(r,'bill_created',100000,t-4*D),rec(r,'bill_payment',-100000,t,199805),rec(r,'bill_fee',-195,t,199805)]+group(o)+[rec(o,'reissue_transfer',-151610,NOW-H,0,transfer_id='replacement'),rec(k,'reissue_transfer',151610,NOW-H,151610,transfer_id='replacement'),rec(x,'reload',50000,NOW-2*D,50000),notice(x,80000,NOW-D,NOW+10*D)]
# Dense history is closed observed cash, outside current rolling limits.
for i in range(120):
 t0=NOW-(200-i)*D
 rows.extend([rec(h,'reload',50000,t0,50000),rec(h,'purchase',-50000,t0+H,0)])
rows.append(rec(h,'reload',300000,NOW-5*D,300000))
cards=[a,u,s,n,r,k,o,x,h]
def envelope(cards,rows):return dict(schema_version='1.0.0',cards=cards,records=rows,coverage=[],resolutions=[])
with tempfile.TemporaryDirectory() as tmp:
 tmp=pathlib.Path(tmp);out=pathlib.Path(os.environ['PAYPOWER_VISUAL_OUT']);out.mkdir(parents=True,exist_ok=True)
 fixture=tmp/'v061.json';fixture.write_text(json.dumps(envelope(cards,rows)))
 delta=tmp/'competing.json';delta.write_text(json.dumps(envelope([u],[rec(u,'bill_created',100000,t-7*H)])))
 base=tmp/'base';base.mkdir()
 subprocess.run(['tar','-xf','-','-C',str(base)],input=subprocess.check_output(['git','archive','45b044d4357482328d6d1ecbdb71ffce554e5e61'],cwd=ROOT),check=True)
 servers=[subprocess.Popen(['python3','-m','http.server',str(port),'--bind','127.0.0.1'],cwd=path,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL) for port,path in [(8765,ROOT),(8766,base)]]
 try:
  time.sleep(.6)
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
   errors=[];external=[];dialogs=[]
   def make(port,version):
    ctx=browser.new_context(viewport={'width':390,'height':844},reduced_motion='reduce',accept_downloads=True);page=ctx.new_page();page.clock.set_fixed_time(NOW);page.on('pageerror',lambda e:errors.append(str(e)))
    def route(q):
     if q.request.url.startswith('http://127.0.0.1:'+str(port)+'/'):q.continue_()
     else:external.append(q.request.url);q.abort()
    ctx.route('**/*',route)
    def dialog(d):dialogs.append(d.message);d.accept()
    page.on('dialog',dialog);page.goto('http://127.0.0.1:'+str(port)+'/',wait_until='networkidle');expect(page.locator('.version')).to_have_text(version)
    return ctx,page
   def nav(p,name):p.get_by_role('navigation',name='Workspace sections').get_by_role('button',name=name,exact=True).click()
   def details(p,key):return p.locator('details[data-disclosure="'+key+'"]')
   def open_it(q):
    if not q.evaluate('(e)=>e.open'):q.locator(':scope > summary').click()
   def profile(p,key):return p.locator('#overview .profile-card[data-profile="'+key+'"]')
   def import_file(p,path):
    nav(p,'Workspace');p.locator('#file').set_input_files(path);expect(p.locator('#notice')).to_contain_text('Imported');expect(p.locator('#file')).to_be_enabled()
   candidate,page=make(8765,'0.6.1');baseline,bp=make(8766,'0.6.0')
   for p0 in (page,bp):import_file(p0,fixture);nav(p0,'Overview');expect(p0.locator('#overview .profile-card')).to_have_count(8)
   def result(p):
    return p.evaluate("""async()=>{const {effective}=await import('/js/workspace.js'),{createAccountEvaluation}=await import('/js/engine.js'),{planningExposure,recommendPayment}=await import('/js/decisions.js'),{defaults}=await import('/js/settings.js');const w=JSON.parse(localStorage.getItem('paypower.workspace.v2')),s=(await effective(w)).data,v=createAccountEvaluation(s,Date.now()),out={};for(const id of ['Aggregate','Unique','Stale','Terminal','Review','Replacement','Shortfall','History']){const e=v.evidence(id,'conservative'),p=planningExposure(e,v.report(id),id,Date.now(),s),r=recommendPayment(s,id,defaults(),{now:Date.now(),sharedEvidence:e,sharedReport:v.report(id),sharedExposure:p});out[id]={confidence:e.reconciliation.entries.map(x=>x.resolutionConfidence??null),status:e.reconciliation.entries.map(x=>x.status),reserve:p.reserve,known:p.knownReserve,available:p.available,reason:p.reason,at:r.at,posted:e.events.filter(x=>x.kind==='posted').length,safe:r.at===null||r.payment.funded&&r.windows.every(w=>w.used<=w.cap&&w.count<=w.countCap)};}return {out,records:s.records.length,resolutions:s.resolutions.length,changes:w.changes.length,reconstructions:v.reconstructions}}""")
   before=result(bp);after=result(page);z=after['out'];old=before['out'];print('V061_BROWSER_COMPARISON',json.dumps({'baseline':before,'candidate':after}))
   assert old['Aggregate']['reserve']==198390 and old['Aggregate']['at'] is None
   assert z['Aggregate']['reserve']==0 and z['Aggregate']['available']==151610 and z['Aggregate']['confidence']==['high','high'] and z['Aggregate']['posted']==2 and z['Aggregate']['at'] is not None
   assert z['Unique']['reserve']==0 and z['Unique']['confidence']==['high'] and z['Unique']['posted']==1
   assert z['Stale']['status']==['awaiting_capture'] and z['Stale']['reserve']==100195 and z['Stale']['reason'] is None and z['Stale']['at'] is not None
   assert z['Terminal']['confidence']==['high'] and z['Terminal']['reserve']==0 and z['Terminal']['available']==200455 and z['Terminal']['posted']==0
   assert z['Review']['confidence']==['probable'] and z['Review']['reserve']==100195
   assert z['Replacement']['reserve']==0 and z['Replacement']['available']==151610 and z['Replacement']['posted']==2
   assert z['Shortfall']['at'] is None and z['Shortfall']['known']==80195 and z['Shortfall']['reason']
   assert all(y['safe'] for y in z.values()) and before['records']==after['records']==len(rows) and after['reconstructions']==8 and after['resolutions']==0
   expect(profile(page,'Aggregate').locator('.next-action')).not_to_have_attribute('data-action','blocked')
   expect(profile(page,'Stale')).to_contain_text('Records need refresh')
   expect(profile(page,'Stale').locator('.next-action')).not_to_have_attribute('data-action','blocked')
   expect(profile(page,'Shortfall').locator('.next-action')).to_have_attribute('data-action','blocked')
   if os.environ.get('PAYPOWER_V061_VISUAL_REUSE')!='1':
    # Exact matched render work; same fixed snapshot, dense input, themes.
    for p0 in (page,bp):p0.set_viewport_size({'width':1280,'height':844});nav(p0,'Reload');nav(p0,'Overview')
    def measure(p0):
     return p0.evaluate("""()=>{const nav=document.querySelector('nav[aria-label="Workspace sections"]'),b=[...nav.querySelectorAll('button')],r=b.find(x=>x.textContent.trim()==='Reload'),o=b.find(x=>x.textContent.trim()==='Overview');r.click();document.body.getBoundingClientRect();const t=performance.now();o.click();document.body.getBoundingClientRect();return Math.max(0.1,performance.now()-t)}""")
    oldms=[];newms=[]
    for _ in range(9):oldms.append(measure(bp));newms.append(measure(page))
    bm,cm=statistics.median(oldms),statistics.median(newms);print('V061_MATCHED_RENDER_MS',bm,cm);assert cm<=bm*1.25+2,(bm,cm)
    # Same affected views at desktop/mobile, both schemes; no persistent layout overflow.
    for theme in ('light','dark'):
     for width in (390,1280):
      for p0,label in ((bp,'baseline'),(page,'candidate')):
       p0.emulate_media(color_scheme=theme);p0.set_viewport_size({'width':width,'height':844})
       for name,section in [('Overview','overview'),('Reload','reload'),('Schedule','planner'),('Activity','records')]:
        nav(p0,name)
        if name=='Activity':
         open_it(p0.locator('#pending-review'))
         for key in ('notice-history','notice-awaiting-capture','notice-approvals','notice-nsf'):
          q=details(p0,key)
          if q.count():open_it(q)
        if label=='candidate':expect(p0.locator('#'+section)).to_have_attribute('data-account-reconstructions','8')
        assert p0.evaluate('document.documentElement.scrollWidth<=innerWidth'),(label,theme,width,name)
        p0.screenshot(path=str(out/f'v061-{label}-{width}-{theme}-{name}.png'),animations='disabled',full_page=name!='Activity')
   # Real 200% reflow equivalent: 1280 CSS px -> 640 CSS px and compact mobile.
   for width in (640,320):
    page.set_viewport_size({'width':width,'height':844})
    for name in ('Overview','Activity','Schedule','Reload'):
     nav(page,name);assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(width,name)
   page.set_viewport_size({'width':390,'height':844});nav(page,'Activity');open_it(page.locator('#pending-review'));open_it(details(page,'notice-history'));open_it(details(page,'notice-awaiting-capture'))
   expect(details(page,'notice-history')).to_contain_text('Aggregate reconciled')
   expect(details(page,'notice-history')).to_contain_text('Inferred terminal NSF')
   expect(details(page,'notice-awaiting-capture')).to_contain_text('Awaiting evidence refresh')
   approvals=details(page,'notice-approvals');open_it(approvals)
   approve=approvals.get_by_role('button',name='Approve suggested match',exact=True);expect(approve).to_have_count(1);expect(approve).to_be_enabled()
   # Verify keyboard reachability, focus and actual one-step user resolution.
   approve.focus();assert approve.evaluate('(e)=>document.activeElement===e&&e.getBoundingClientRect().height>=24');dc=len(dialogs);page.keyboard.press('Enter')
   expect(page.locator('#notice')).to_contain_text('Resolution saved.');assert len(dialogs)==dc
   approved=result(page);assert approved['out']['Review']['reserve']==0 and approved['out']['Review']['confidence']==['confirmed'] and approved['resolutions']==1 and approved['records']==len(rows)
   # The existing local correction log is the durable approval record.
   nav(page,'Activity');history=details(page,'corrections');open_it(history);expect(history).to_contain_text('Payment resolution')
   page.reload(wait_until='networkidle');assert result(page)['resolutions']==1
   nav(page,'Activity');history=details(page,'corrections');open_it(history);history.get_by_role('button',name='Reverse correction',exact=True).click();expect(page.locator('#notice')).to_contain_text('Correction reversed.')
   reversed=result(page);assert reversed['out']['Review']['reserve']==100195 and reversed['out']['Review']['confidence']==['probable'] and reversed['resolutions']==0 and reversed['changes']==2
   import_file(page,delta);new=result(page);assert all(c!='high' for c in new['out']['Unique']['confidence']) and new['out']['Unique']['reserve']>=100195 and new['out']['Unique']['posted']==1
   # Export remains a private local download, no data acquisition or external requests.
   nav(page,'Workspace');open_it(details(page,'backup'));expect(page.locator('#export')).to_be_visible();expect(page.locator('#export')).to_be_enabled()
   with page.expect_download() as download:page.locator('#export').click()
   backup=tmp/'backup.json';download.value.save_as(backup);raw=json.loads(backup.read_text());assert len(raw['changes'])==2 and len(raw['source']['records'])==len(rows)+1
   page.screenshot(path=str(out/'v061-final-backup.png'),animations='disabled',full_page=True)
   assert not errors,errors;assert not external,external
   print('V061_PASS R1-R8/T1-T8: matched evidence, confidence/refresh/approval/undo/import/backup, isolated replacement and true shortfall, responsive and latency')
   browser.close()
 finally:
  for server in servers:server.terminate();server.wait(timeout=5)
