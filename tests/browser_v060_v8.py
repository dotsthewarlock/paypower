"""Hosted matched synthetic decision UX acceptance; no private records."""
import datetime as dt,json,os,pathlib,subprocess,tempfile,time,statistics,hashlib
from playwright.sync_api import sync_playwright,expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
NOW=dt.datetime(2026,12,8,15,0,tzinfo=dt.timezone.utc)
D=dt.timedelta(days=1)
def stamp(t):return t.isoformat(timespec='milliseconds').replace('+00:00','Z')
def card(id,suffix):return dict(card_id=id,card_last4=suffix,account_id=id,status='active',reloadable=True,status_effective_at=None,replacement_card_id=None,evidence_status='confirmed')
def rec(c,t,amount,at,balance=None):
 return dict(card_id=c['card_id'],card_last4=c['card_last4'],type=t,amount_cents=amount,reported_balance_cents=balance,occurred_at=stamp(at),timestamp_precision='second' if t=='bill_created' else 'minute',posted=t!='bill_created',evidence_status='confirmed')
# V8 supplemental: actual NSF, replacement and competing aggregate imports.
ta=card('TemporalA','7001');na=card('TerminalA','7002');ra=card('ReplacementA','7003');oa=dict(card('OldA','7004'),account_id='ReplacementA',status='retired',reloadable=False,replacement_card_id='ReplacementA');ga=card('AggregateA','7005')
def notice(c,a,t,s):return dict(rec(c,'bill_created',a,t),scheduled_at=stamp(s),scheduled_precision='second')
def fp(r):return hashlib.sha256(json.dumps(['pp-fp-v1',r['card_last4'],r['type'],r['occurred_at'],r['timestamp_precision'],r['amount_cents'],r['reported_balance_cents'],None],separators=(',',':')).encode()).hexdigest()
c=NOW-45*D;t=c+12*D
n1=rec(na,'bill_created',99500,c);n2=rec(na,'bill_created',99500,t-D);p2=rec(na,'bill_payment',-99500,t,200105)
day=dt.datetime(2026,12,10,5,tzinfo=dt.timezone.utc)
p1=dt.datetime(2026,12,3,5,35,tzinfo=dt.timezone.utc);p3=p1+3*D
rows=[rec(ta,'reload',300000,NOW-5*D,300000),notice(ta,80000,NOW-3*D,NOW+2*D),notice(ta,50000,NOW-3*D+dt.timedelta(seconds=1),NOW-D),
 rec(na,'reload',50000,c-50*D,50000),rec(na,'maintenance_fee',-100,c-D,49900),n1,rec(na,'maintenance_fee',-100,c+D,49800),rec(na,'reload',250000,c+5*D,299800),n2,p2,rec(na,'bill_fee',-195,t,200105),
 rec(oa,'reload',300000,NOW-60*D,300000),notice(oa,100000,NOW-10*D,day),dict(rec(oa,'reissue_transfer',-300000,NOW-5*D,0),transfer_id='replacement'),dict(rec(ra,'reissue_transfer',300000,NOW-5*D,300000),transfer_id='replacement'),
 rec(ga,'reload',310000,NOW-60*D,310000),rec(ga,'bill_created',80000,NOW-8*D),rec(ga,'bill_created',80000,NOW-7*D),rec(ga,'bill_payment',-80000,p1,229805),rec(ga,'bill_fee',-195,p1,229805),rec(ga,'bill_payment',-80000,p3,149610),rec(ga,'bill_fee',-195,p3,149610)]
envelope=dict(schema_version='1.0.0',cards=[ta,na,ra,oa,ga],records=rows,coverage=[],resolutions=[dict(pending_fingerprint=fp(n2),posted_fingerprint=fp(p2),status='matched',evidence_status='confirmed',resolved_at=stamp(NOW))])
with tempfile.TemporaryDirectory() as tmp:
 tmp=pathlib.Path(tmp);out=pathlib.Path(os.environ['PAYPOWER_VISUAL_OUT']);out.mkdir(parents=True,exist_ok=True)
 fixture=tmp/'v8.json';fixture.write_text(json.dumps(envelope))
 server=subprocess.Popen(['python3','-m','http.server','8765','--bind','127.0.0.1'],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 try:
  time.sleep(.6)
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
   ctx=browser.new_context(viewport={'width':390,'height':844},reduced_motion='reduce');page=ctx.new_page();page.clock.set_fixed_time(NOW)
   errors=[];external=[];page.on('pageerror',lambda e:errors.append(str(e)))
   def route(q):
    if q.request.url.startswith('http://127.0.0.1:8765/'):q.continue_()
    else:external.append(q.request.url);q.abort()
   ctx.route('**/*',route);page.on('dialog',lambda d:d.accept())
   page.goto('http://127.0.0.1:8765/',wait_until='networkidle');expect(page.locator('.version')).to_have_text('0.6.0')
   def nav(name):page.get_by_role('navigation',name='Workspace sections').get_by_role('button',name=name,exact=True).click()
   def details(key):return page.locator('details[data-disclosure="'+key+'"]')
   def profile(key):return page.locator('#overview .profile-card[data-profile="'+key+'"]')
   def open_it(x):
    if not x.evaluate('(e)=>e.open'):x.locator(':scope > summary').click()
   nav('Workspace');page.locator('#file').set_input_files(fixture);expect(page.locator('#notice')).to_contain_text('Imported 22 new records');expect(page.locator('#file')).to_be_enabled()
   nav('Overview');expect(page.locator('#overview .profile-card')).to_have_count(4)
   def result():return page.evaluate("""async()=>{const {effective}=await import('/js/workspace.js'),{createAccountEvaluation}=await import('/js/engine.js'),{planningExposure}=await import('/js/decisions.js');const s=(await effective(JSON.parse(localStorage.getItem('paypower.workspace.v2')))).data,v=createAccountEvaluation(s,Date.now()),o={};for(const id of ['TemporalA','TerminalA','ReplacementA','AggregateA']){const e=v.evidence(id,'conservative'),p=planningExposure(e,v.report(id),id,Date.now(),s),q=planningExposure(v.evidence(id,'conditional'),v.report(id),id,Date.now(),s);o[id]={statuses:e.reconciliation.entries.map(x=>x.status),reserve:p.reserve,known:p.knownReserve,available:p.available,reason:p.reason,conditionalReserve:q.reserve,conditionalAvailable:q.available,aliases:e.fundingAliases.length,origins:e.commitments.map(x=>x.origin_card_id)}}return {o,reconstructions:v.reconstructions}}""")
   before=result();print('V8_BEFORE',json.dumps(before));o=before['o']
   assert before['reconstructions']==4
   assert sorted(o['TemporalA']['statuses'])==['awaiting_capture','pending'] and o['TemporalA']['reserve']==50195 and o['TemporalA']['known']==80195 and o['TemporalA']['available']==169610
   assert o['TerminalA']['statuses']==['probable_nsf','matched'] and o['TerminalA']['reserve']==99695 and o['TerminalA']['conditionalReserve']==0 and o['TerminalA']['conditionalAvailable']==200105
   assert o['ReplacementA']['available'] is None and o['ReplacementA']['aliases']==0
   assert o['AggregateA']['reserve']==160390 and o['AggregateA']['available'] is None and o['AggregateA']['conditionalReserve']==0
   expect(profile('TerminalA')).to_contain_text('Conditional only:');expect(profile('ReplacementA').locator('.next-action')).to_have_attribute('data-action','blocked');expect(profile('AggregateA').locator('.next-action')).to_have_attribute('data-action','blocked')
   for name,section in [('Overview','overview'),('Reload','reload'),('Schedule','planner'),('Activity','records')]:
    nav(name);expect(page.locator('#'+section)).to_have_attribute('data-account-reconstructions','4')
    if name=='Schedule':
     open_it(details('schedule-overview'));expect(details('schedule-overview')).to_contain_text('$1,696.10')
    if name=='Activity':
     open_it(page.locator('#pending-review'));open_it(details('notice-nsf'));expect(details('notice-nsf')).to_contain_text('Probable NSF');open_it(details('notice-awaiting-capture'));expect(details('notice-awaiting-capture')).to_contain_text('Awaiting evidence refresh')
    for theme in ('light','dark'):
     page.emulate_media(color_scheme=theme)
     for width in (390,1280):
      page.set_viewport_size({'width':width,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');page.screenshot(path=str(out/f'v8-{width}-{theme}-{name}.png'),full_page=True,animations='disabled')
   inv=details('upcoming-inventory');open_it(inv);inv.get_by_label('Upcoming card').select_option('ReplacementA');inv.get_by_role('button',name='Add upcoming payment').click();inv.get_by_label('Upcoming date').fill('2026-12-10');inv.get_by_label('Upcoming principal').fill('1000');inv.get_by_label('Complete issuer upcoming inventory and Toronto dates verified').check();inv.get_by_role('button',name='Save issuer snapshot').click();expect(page.locator('#notice')).to_contain_text('Issuer snapshot saved.')
   nav('Overview');after=result();print('V8_AFTER',json.dumps(after));r=after['o']['ReplacementA'];assert r['aliases']==1 and r['known']==100195 and r['reserve']==0 and r['available']==199805 and r['origins']==['OldA'],r
   expect(profile('ReplacementA').locator('.overnight-dates li[data-state=scheduled]')).to_have_count(1)
   nav('Activity');open_it(page.locator('#pending-review'));open_it(details('notice-history'));expect(details('notice-history')).to_contain_text('verified replacement funding')
   for theme in ('light','dark'):
    page.emulate_media(color_scheme=theme);page.set_viewport_size({'width':390,'height':844});page.screenshot(path=str(out/f'v8-replacement-{theme}.png'),full_page=True,animations='disabled')
   assert not errors,errors;assert not external,external
   print('PASS V8: actual NSF and verified replacement/aggregate/capture imports; shared account snapshot across four views and refreshed inventory')
   browser.close()
 finally:server.terminate();server.wait(timeout=5)
