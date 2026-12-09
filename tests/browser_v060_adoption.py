"""Hosted matched synthetic decision UX acceptance; no private records."""
import datetime as dt,json,os,pathlib,subprocess,tempfile,time,statistics
from playwright.sync_api import sync_playwright,expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
NOW=dt.datetime(2026,12,8,15,0,tzinfo=dt.timezone.utc)
D=dt.timedelta(days=1)
def stamp(t):return t.isoformat(timespec='milliseconds').replace('+00:00','Z')
def card(id,suffix):return dict(card_id=id,card_last4=suffix,account_id=id,status='active',reloadable=True,status_effective_at=None,replacement_card_id=None,evidence_status='confirmed')
a,b,c,d=[card('Demo'+x,str(1111+i)) for i,x in enumerate('ABCD')]
def rec(c,t,amount,at,balance=None):
 return dict(card_id=c['card_id'],card_last4=c['card_last4'],type=t,amount_cents=amount,reported_balance_cents=balance,occurred_at=stamp(at),timestamp_precision='second' if t=='bill_created' else 'minute',posted=t!='bill_created',evidence_status='confirmed')
post=NOW-D+dt.timedelta(minutes=5)
records=[rec(a,'reload',250000,NOW-12*D,250000),rec(a,'bill_created',100000,NOW-9*D),rec(a,'bill_created',100000,NOW-7*D),rec(a,'reload',54033,NOW-3*D,203838),
 rec(b,'reload',153240,NOW-4*D,153240),rec(b,'bill_payment',-100000,post,53045),rec(b,'bill_fee',-195,post,53045),
 rec(c,'reload',200000,NOW-D,200000),rec(d,'reload',50000,NOW-D)]
envelope=dict(schema_version='1.0.0',cards=[a,b,c,d],records=records,coverage=[],resolutions=[])
with tempfile.TemporaryDirectory() as tmp:
 tmp=pathlib.Path(tmp);out=pathlib.Path(os.environ['PAYPOWER_VISUAL_OUT']);out.mkdir(parents=True,exist_ok=True)
 fixture=tmp/'fixture.json';fixture.write_text(json.dumps(envelope))
 server=subprocess.Popen(['python3','-m','http.server','8765','--bind','127.0.0.1'],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 try:
  time.sleep(.6)
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
   ctx=browser.new_context(viewport={'width':390,'height':844},reduced_motion='reduce');page=ctx.new_page();page.clock.set_fixed_time(NOW)
   errors=[];external=[];dialogs=[];page.on('pageerror',lambda e:errors.append(str(e)))
   def route(q):
    if q.request.url.startswith('http://127.0.0.1:8765/'):q.continue_()
    else:external.append(q.request.url);q.abort()
   ctx.route('**/*',route)
   page.on('dialog',lambda d:(dialogs.append(d.message),d.accept()))
   page.goto('http://127.0.0.1:8765/',wait_until='networkidle');expect(page.locator('.version')).to_have_text('0.6.0')
   def nav(name):page.get_by_role('navigation',name='Workspace sections').get_by_role('button',name=name,exact=True).click()
   def store():return page.evaluate("()=>localStorage.getItem('paypower.workspace.v2')")
   def profile(key):return page.locator('#overview .profile-card[data-profile="'+key+'"]')
   def details(key):return page.locator('details[data-disclosure="'+key+'"]')
   def open_it(x):
    if not x.evaluate('(e)=>e.open'):x.locator(':scope > summary').click()
   nav('Workspace');page.locator('#file').set_input_files(fixture);expect(page.locator('#notice')).to_contain_text('Imported 9 new records');expect(page.locator('#file')).to_be_enabled()
   before=store();nav('Overview');pa,pb,pc,pd=[profile('Demo'+k) for k in 'ABCD']
   expect(pa.locator('.next-action')).to_have_attribute('data-action','reload');expect(pa.locator('.next-action')).to_contain_text('$2,004 reserved')
   expect(pa.get_by_role('button',name='Review payment notices')).to_have_count(0)
   expect(pa.locator('.overnight-dates .funding-percent').first).to_have_text('3%')
   expect(pb.locator('.overnight-dates li').first).to_have_attribute('data-state','completed')
   expect(pb.locator('.overnight-dates .funding-percent').first).to_have_text('52%')
   expect(pc.locator('.overnight-dates li').first).to_have_attribute('data-state','ready')
   expect(pd.locator('.overnight-dates li').first).to_have_attribute('data-state','unknown')
   expect(pd.locator('.next-action')).to_have_attribute('data-action','blocked')
   expect(pa.locator('.action-primary')).to_have_attribute('data-amount','100000')
   for profile_card in (pa,pb,pc,pd):
    actions=profile_card.locator('.action-primary,.action-line')
    assert actions.count()<=5
    values=actions.evaluate_all("els=>els.map(e=>Number(e.dataset.at))")
    assert values==sorted(values),values
    assert profile_card.locator('.overview-capacity .capacity-line').count()==2
    assert profile_card.locator('.overview-utilization .capacity-line').count()==3
    assert profile_card.locator('.overnight-dates li').count()<=5
   assert pa.locator('.action-line').count()==4
   assert pa.locator('.profile-balance .amount').inner_text()=='$2,038'
   assert pa.locator('.profile-balance .amount').get_attribute('title')=='Reported balance $2,038.38'
   assert pa.locator('.action-qualifier').inner_text()=='Conditional'
   for phrase in ['Funding times and deadlines','Subsequent outlook conditional','Hypothetical utilization','Payment details','Evidence through','$10k assumptions','Reported balance','Next action','Rolling headroom · month-end conditional','End of Month']:
    assert phrase not in page.locator('#overview').inner_text(),phrase
   assert page.locator('#overview .capacity-value').evaluate_all("els=>els.every(e=>!e.textContent.includes('.'))")
   assert page.locator('#overview .overview-utilization .meter-exact').count()==0
   nav('Reload');expect(details('action-funding-DemoA')).to_have_count(1);open_it(details('action-funding-DemoA'));expect(details('action-funding-DemoA')).to_contain_text('$34.48')
   nav('Schedule');open_it(details('payment-details'));open_it(details('bill-DemoA'));expect(details('bill-DemoA')).to_contain_text('$2,003.90');expect(details('projected-DemoA')).to_have_count(1)
   nav('Workspace');open_it(details('management'));expect(page.locator('#management')).to_contain_text('No coverage recorded');open_it(details('planning'));expect(page.locator('#planning-settings')).to_contain_text('Detailed display options')
   assert store()==before
   nav('Overview')
   assert not pa.locator('.action-time').evaluate_all("els=>els.some(e=>e.textContent.includes('*'))")
   assert page.locator('#overview .funding-percent').evaluate_all("els=>els.every(e=>!['0%','100%'].includes(e.textContent))")
   assert page.locator('#overview .tile-progress .preview-icon').count()==0
   nav('Activity');pending=page.locator('#pending-review');expect(pending.locator(':scope > summary')).to_contain_text('2 conditional')
   open_it(pending);open_it(details('notice-conditional'));expect(details('notice-conditional')).to_contain_text('possible payment; no confirmed match.')
   assert page.get_by_role('button',name='Not pending').count()==0
   assert store()==before
   nav('Overview')
   expect(page.locator('#notice')).to_be_hidden(timeout=8000)
   for theme in ('light','dark'):
    nav('Overview');page.emulate_media(color_scheme=theme)
    result=page.locator('#overview .tile-progress').first.evaluate("""e=>{const s=getComputedStyle(e),l=h=>{const a=h.trim().slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return a[0]*.2126+a[1]*.7152+a[2]*.0722};const r=(a,b)=>(Math.max(a,b)+.05)/(Math.min(a,b)+.05),t=l(s.getPropertyValue('--overview-track')),f=l(s.getPropertyValue('--overview-funding'));return [r(1,t),r(1,f),r(f,t),getComputedStyle(e.querySelector('svg')).overflow,getComputedStyle(e.querySelector('.funding-percent')).webkitTextStrokeWidth,getComputedStyle(e.querySelector('.funding-percent')).fontSize,e.querySelector('svg').getBoundingClientRect().height]}""")
    assert min(result[:2])>=4.5 and result[2]>=3 and result[3]=='hidden' and result[4]=='0px' and result[5]=='13px' and result[6]==18,result
    print('CONTRAST',theme,result)
    # Real exported renderer; fixture is a trusted local module, no account data.
    page.evaluate("""async()=>{const {overnightPreview}=await import('/js/views.js');const N=Date.parse('2026-12-08T15:00:00Z'),D=86400000,P=100000,F=195,iso=t=>new Date(t).toISOString();const c={fingerprint:'s',basis:'explicit',legacy:false,scheduled_at:iso(N+4*D),at:iso(N+4*D),latest:iso(N+4*D),amount:P,fee:F,card_id:'demo',precision:'second'};const dates=[7,9,25].map(t=>({at:iso(N+t*D),amount:P}));const d={recent:[{occurred_at:iso(N-3*D),amount_cents:-P,timestamp_precision:'second'}],commitments:[c],reconciliation:{entries:[{record:{fingerprint:'s',evidence_status:'confirmed'},status:'pending'}]},report:{card:{card_id:'demo'}},exposure:{lower:300000,reserve:0},knownReserve:P+F,availableFunds:P+F+Math.ceil((P+F)*.52),recommendation:{at:N+7*D,payment:{amount:P},loads:[],commitmentsFunded:true},schedule:{dates},loads:[{at:iso(N+8*D),deadline:dates[1].at,paymentKind:'projection'},{at:iso(N+24*D),deadline:dates[2].at,paymentKind:'projection'}]};const host=document.createElement('section');host.id='synthetic-visual';host.className='card';document.querySelector('#overview').prepend(host);overnightPreview(host,d,N);for(const pct of [1,3,49,50,51,99,100]){const item=document.createElement('section');item.className='card';host.append(item);overnightPreview(item,{...d,recent:[],commitments:[],availableFunds:Math.ceil((P+F)*pct/100),schedule:{dates:[dates[0]]}},N)}}""")
    synthetic=page.locator('#synthetic-visual');expect(synthetic).to_be_visible()
    assert synthetic.locator(':scope > .bill-preview li').evaluate_all("els=>els.map(e=>e.dataset.state)")==['completed','scheduled','ready','funding','funding']
    assert synthetic.locator('.funding-percent').all_text_contents()==['52%','1%','3%','49%','50%','51%','99%']
    assert synthetic.locator('.meter-graphic').evaluate_all("els=>els.every(e=>{const s=getComputedStyle(e);return s.overflow==='hidden'&&s.borderTopLeftRadius!=='0px'&&[...e.querySelectorAll('rect')].every(r=>Number(r.getAttribute('x'))+Number(r.getAttribute('width'))<=100.000001)})")
    for width in (390,1280):
     page.set_viewport_size({'width':width,'height':1800});synthetic.screenshot(path=str(out/f'{width}-{theme}-states.png'),animations='disabled',timeout=8000)
    synthetic.evaluate('e=>e.remove()')
    page.evaluate("""async()=>{const {utilizationOverview}=await import('/js/views.js');const host=document.createElement('section');host.id='limit-visual';host.className='card';document.querySelector('#overview').prepend(host);for(const [used,count] of [[10000,1],[100000,5],[120000,3],[50000,5]]){const box=document.createElement('div');box.className='recommendation';host.append(box);utilizationOverview(box,{currentProgress:[{hours:24,cap:100000,countCap:5,count,used,parts:[{kind:'posted',amount:used,count}]}]})}}""")
    limit=page.locator('#limit-visual');assert limit.locator('.overview-line').count()==4
    assert limit.locator('.overview-line[data-restricted=true]').count()==3
    assert limit.locator('.meter-exact').count()==0
    assert limit.locator('.capacity-value').all_text_contents()==['$900','$0','$0','$500']
    assert limit.locator('.overview-line').evaluate_all("els=>els.every(e=>Math.abs(e.getBoundingClientRect().height-els[0].getBoundingClientRect().height)<1)")
    limit.screenshot(path=str(out/f'{theme}-limits.png'),animations='disabled',timeout=8000);limit.evaluate('e=>e.remove()')
    for width in (320,390,768,840,1280):
     page.set_viewport_size({'width':width,'height':844})
     for dest in ('Overview','Reload','Schedule','Activity'):
      nav(dest)
      assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(theme,width,dest)
      if dest=='Overview':
       assert page.locator('#overview .overnight-dates').evaluate_all("els=>els.every(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length===5&&[...e.children].every(c=>Math.abs(c.getBoundingClientRect().top-e.firstElementChild.getBoundingClientRect().top)<1))"),(theme,width,'five columns')
       assert page.locator('#overview .date-tile time').evaluate_all('els=>els.every(e=>e.scrollWidth<=e.clientWidth+1)'),(theme,width)
       assert page.locator('#overview .tile-progress').evaluate_all('els=>els.every(e=>e.scrollWidth<=e.clientWidth)'),(theme,width)
       assert page.locator('#overview .overview-line').evaluate_all("els=>els.every(e=>{const [a,b,c]=[...e.children].map(x=>x.getBoundingClientRect());return a.right<=b.left+1&&b.right<=c.left+1&&Math.abs((a.top+a.bottom)-(b.top+b.bottom))<=4&&Math.abs((c.top+c.bottom)-(b.top+b.bottom))<=4})"),(theme,width,'meter overlap')
       assert page.locator('#overview .primary-decision').evaluate_all("els=>els.every(e=>{const bars=[...e.querySelectorAll('.overview-line svg')].map(x=>x.getBoundingClientRect());return bars.every(b=>Math.abs(b.left-bars[0].left)<1&&Math.abs(b.right-bars[0].right)<1)})"),(theme,width,'meter column alignment')
       if width>=390 and width!=768:
        assert page.locator('#overview .preview-legend').evaluate_all("els=>els.filter(e=>e.children.length===4).every(e=>[...e.children].every(c=>Math.abs(c.getBoundingClientRect().top-e.firstElementChild.getBoundingClientRect().top)<1))"),(theme,width,'legend wrapping')
      if width in (390,840,1280) and dest in ('Overview','Reload'):page.screenshot(path=str(out/f'{width}-{theme}-{dest.replace(" ","-")}.png'),full_page=True,animations='disabled')
    page.set_viewport_size({'width':320,'height':844});page.evaluate("document.documentElement.style.fontSize='200%'")
    for dest in ('Overview','Reload','Schedule','Activity'):
     nav(dest);assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(theme,dest,'200%')
    page.evaluate("document.documentElement.style.fontSize=''")
   # Matched baseline and candidate full Overview render plus forced layout, same synthetic import and browser.
   base_dir=tmp/'baseline';base_dir.mkdir();archive=subprocess.check_output(['git','archive','79050b781ed9c8e30cce3f86c33c52c372d05f94'],cwd=ROOT);subprocess.run(['tar','-xf','-','-C',str(base_dir)],input=archive,check=True)
   base_server=subprocess.Popen(['python3','-m','http.server','8766','--bind','127.0.0.1'],cwd=base_dir,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
   try:
    time.sleep(.5);bc=browser.new_context(viewport={'width':1280,'height':844},reduced_motion='reduce');bp=bc.new_page();bp.clock.set_fixed_time(NOW)
    def br(q):
     if q.request.url.startswith('http://127.0.0.1:8766/'):q.continue_()
     else:q.abort()
    bc.route('**/*',br);bp.on('dialog',lambda d:d.accept());bp.goto('http://127.0.0.1:8766/',wait_until='networkidle')
    bp.get_by_role('navigation',name='Workspace sections').get_by_role('button',name='Workspace',exact=True).click();bp.locator('#file').set_input_files(fixture);expect(bp.locator('#notice')).to_contain_text('Imported 9 new records');expect(bp.locator('#file')).to_be_enabled()
    bp.get_by_role('navigation',name='Workspace sections').get_by_role('button',name='Overview',exact=True).click();expect(bp.locator('#overview .profile-card')).to_have_count(4)
    page.set_viewport_size({'width':1280,'height':844});page.emulate_media(color_scheme='light');nav('Overview')
    measure="""()=>{const t=performance.now();document.querySelector('button[data-view=overview]').click();document.querySelector('#overview').getBoundingClientRect();return performance.now()-t}"""
    for _ in range(4):bp.evaluate(measure);page.evaluate(measure)
    old=[];new=[]
    for _ in range(15):old.append(bp.evaluate(measure));new.append(page.evaluate(measure))
    bm,cm=statistics.median(old),statistics.median(new);print('MATCHED_RENDER_MS',bm,cm);assert bm>0 and cm<=bm*1.25+2,(bm,cm)
    for theme in ('light','dark'):
     for width in (390,1280):
      for name,view in [('baseline',bp),('candidate',page)]:
       view.emulate_media(color_scheme=theme);view.set_viewport_size({'width':width,'height':844})
       view.screenshot(path=str(out/f'matched-{name}-{width}-{theme}.png'),full_page=True,animations='disabled')
    bc.close()
   finally:base_server.terminate();base_server.wait(timeout=5)
   page.set_viewport_size({'width':390,'height':844});nav('Activity');open_it(pending);open_it(details('notice-conditional'))
   corr=details('notice-conditional').locator('details[data-disclosure^="notice-correct-"]').first
   target=corr.locator(':scope > summary');target.focus();page.keyboard.press('Enter');assert corr.evaluate('(e)=>e.open');page.keyboard.press('Tab');assert corr.evaluate('(e)=>e.contains(document.activeElement)')
   corr.get_by_role('button',name='Not pending').click();expect(page.locator('#notice')).to_contain_text('Resolution saved.')
   reviewed=details('resolutions');open_it(reviewed);reviewed.get_by_role('button',name='Reopen notice').click();expect(page.locator('#notice')).to_contain_text('Notice reopened.')
   history=details('corrections');open_it(history);history.get_by_role('button',name='Reverse correction').first.click();expect(page.locator('#notice')).to_contain_text('Correction reversed.')
   open_it(reviewed);reviewed.get_by_role('button',name='Reopen notice').click();expect(page.locator('#notice')).to_contain_text('Notice reopened.')
   current=store();page.reload(wait_until='networkidle');assert store()==current
   assert len(dialogs)==4,dialogs
   nav('Activity');inv=details('upcoming-inventory');open_it(inv)
   inv.get_by_label('Upcoming card').select_option('DemoA');inv.get_by_role('button',name='Add upcoming payment').click();inv.get_by_label('Upcoming date').fill('2026-12-09');inv.get_by_label('Upcoming principal').fill('1000');inv.get_by_label('Complete issuer upcoming inventory and Toronto dates verified').check();inv.get_by_role('button',name='Save issuer snapshot').click();expect(page.locator('#notice')).to_contain_text('Issuer snapshot saved.')
   updated=store();assert json.loads(updated)['changes'][-1]['kind']=='upcoming';page.reload(wait_until='networkidle');assert store()==updated
   for theme in ('light','dark'):
    page.emulate_media(color_scheme=theme)
    for width in (390,840):
     page.set_viewport_size({'width':width,'height':844});nav('Activity');open_it(details('upcoming-inventory'));expect(details('upcoming-inventory').get_by_label('Upcoming date')).to_have_value('2026-12-09');expect(details('upcoming-inventory').get_by_label('Complete issuer upcoming inventory and Toronto dates verified')).not_to_be_checked();assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');page.screenshot(path=str(out/f'{width}-{theme}-upcoming.png'),full_page=True,animations='disabled')
     nav('Overview');expect(profile('DemoA').locator('.overnight-dates li[data-state=scheduled]')).to_have_count(1);expect(profile('DemoA').locator('.overnight-dates li[data-state=scheduled].preview-review')).to_have_count(0);expect(profile('DemoA').locator('.next-action')).not_to_have_attribute('data-action','blocked');expect(profile('DemoA')).not_to_contain_text('Review outstanding commitments · funding uncertain');page.screenshot(path=str(out/f'{width}-{theme}-reconciled.png'),full_page=True,animations='disabled')
   page.clock.set_fixed_time(NOW+D);nav('Overview');expect(profile('DemoA').locator('.next-action')).to_contain_text('Upcoming inventory stale or expired');expect(profile('DemoA').locator('.overnight-dates li[data-state=scheduled]')).to_have_count(0)
   nav('Activity');open_it(details('upcoming-inventory'));expect(details('upcoming-inventory')).to_contain_text('expired · 1 upcoming');assert store()==updated
   # Actual blocked Overview → correct card → complete same-day inventory → import reassessment.
   page.clock.set_fixed_time(NOW)
   ec=card('DemoE','5555');day=lambda n:NOW-dt.timedelta(days=20-n,hours=10);post_at=lambda n:day(n)+dt.timedelta(minutes=35)
   combined=[rec(ec,'reload',600000,day(1)-D,600000)]
   for n in (2,5,8,14,15):combined.append(rec(ec,'bill_created',100000,day(n)+dt.timedelta(hours=20)))
   balance=600000
   for n in (3,6,9,16):
    balance-=100195;t=post_at(n);combined.extend([rec(ec,'bill_payment',-100000,t,balance),rec(ec,'bill_fee',-195,t,balance)])
   combined.append(rec(ec,'purchase',-50000,NOW-dt.timedelta(hours=1),107000))
   def import_e(records):
    f=tmp/'combined.json';f.write_text(json.dumps(dict(schema_version='1.0.0',cards=[ec],records=records,coverage=[],resolutions=[])))
    nav('Workspace');page.locator('#file').set_input_files(f);expect(page.locator('#notice')).to_contain_text('Imported');expect(page.locator('#file')).to_be_enabled();nav('Overview')
   import_e(combined)
   pe=profile('DemoE');expect(pe.locator('.next-action')).to_have_attribute('data-action','blocked');expect(pe.get_by_role('button',name='Verify upcoming payments')).to_be_visible()
   for theme in ('light','dark'):
    page.emulate_media(color_scheme=theme);page.set_viewport_size({'width':390,'height':844});pe.screenshot(path=str(out/f'{theme}-combined-before.png'),animations='disabled')
   pe.get_by_role('button',name='Verify upcoming payments').click();inv=details('upcoming-inventory');expect(inv.get_by_label('Upcoming card')).to_have_value('DemoE');assert inv.evaluate('e=>e.open')
   inv.get_by_role('button',name='Add upcoming payment').click();inv.get_by_label('Upcoming date').fill('2026-12-08');inv.get_by_label('Upcoming principal').fill('1000');inv.get_by_label('Complete issuer upcoming inventory and Toronto dates verified').check()
   for theme in ('light','dark'):
    page.emulate_media(color_scheme=theme);inv.screenshot(path=str(out/f'{theme}-combined-form.png'),animations='disabled')
   inv.get_by_role('button',name='Save issuer snapshot').click();expect(page.locator('#notice')).to_contain_text('Issuer snapshot saved.');expect(pe.locator('.overnight-dates li[data-state=scheduled]')).to_have_count(1)
   def result():
    return page.evaluate("""async()=>{const {effective}=await import('/js/workspace.js'),{accountEvents,balances}=await import('/js/engine.js'),{planningExposure}=await import('/js/decisions.js');const s=(await effective(JSON.parse(localStorage.getItem('paypower.workspace.v2')))).data,e=accountEvents(s,'DemoE',Date.now()),p=planningExposure(e,balances(s).find(x=>x.card.card_id==='DemoE'),'DemoE',Date.now(),s);return {reserve:p.reserve,known:p.knownReserve,available:p.available,reason:p.reason,settled:e.inventorySettled.length,groups:e.reconciliation.groups.map(g=>[g.members.length,g.possibleResolved])}}""")
   x=result();assert x['reserve']==0 and x['known']==100195 and x['available']==6805 and [5,4] in x['groups'],x
   for theme in ('light','dark'):
    page.emulate_media(color_scheme=theme);pe.screenshot(path=str(out/f'{theme}-combined-after.png'),animations='disabled')
   load_at=NOW+dt.timedelta(hours=1);page.clock.set_fixed_time(load_at);import_e([rec(ec,'reload',50000,load_at,157000)]);assert result()['known']==100195 and result()['available']==56805
   posted_at=NOW+dt.timedelta(hours=2);page.clock.set_fixed_time(posted_at);import_e([rec(ec,'bill_payment',-100000,posted_at,56805),rec(ec,'bill_fee',-195,posted_at,56805)])
   x=result();assert x['settled']==1 and x['known']==0 and x['reserve']==0 and x['available']==56805,x
   expect(pe.locator('.overnight-dates li[data-state=scheduled]')).to_have_count(0)
   for theme in ('light','dark'):
    page.emulate_media(color_scheme=theme);pe.screenshot(path=str(out/f'{theme}-combined-settled.png'),animations='disabled')
   # Representative aged historical positive control via real import and empty inventory.
   page.clock.set_fixed_time(NOW)
   fc=card('DemoF','6666');f=tmp/'aged.json'
   aged=[rec(fc,'reload',250000,NOW-70*D,250000),rec(fc,'bill_created',100000,NOW-65*D),rec(fc,'purchase',-30000,NOW-dt.timedelta(hours=1),103600)]
   f.write_text(json.dumps(dict(schema_version='1.0.0',cards=[fc],records=aged,coverage=[],resolutions=[])))
   nav('Workspace');page.locator('#file').set_input_files(f);expect(page.locator('#notice')).to_contain_text('Imported');expect(page.locator('#file')).to_be_enabled();nav('Overview')
   pf=profile('DemoF');expect(pf.locator('.next-action')).to_contain_text('Timing conditional on no later unresolved execution')
   nav('Activity');inv=details('upcoming-inventory');open_it(inv);inv.get_by_label('Upcoming card').select_option('DemoF');inv.get_by_label('Complete issuer upcoming inventory and Toronto dates verified').check();inv.get_by_role('button',name='Save issuer snapshot').click();expect(page.locator('#notice')).to_contain_text('Issuer snapshot saved.')
   nav('Overview');expect(pf.locator('.next-action')).to_have_attribute('data-action','funded');expect(pf.locator('.next-action')).to_contain_text('Historical execution uncertainty retained')
   for theme in ('light','dark'):
    page.emulate_media(color_scheme=theme)
    for width in (390,1280):
     page.set_viewport_size({'width':width,'height':844});pf.screenshot(path=str(out/f'{width}-{theme}-aged-empty.png'),animations='disabled')
   actual=page.evaluate("""async()=>{const {effective}=await import('/js/workspace.js'),{recommendPayment}=await import('/js/decisions.js'),{defaults}=await import('/js/settings.js');const s=(await effective(JSON.parse(localStorage.getItem('paypower.workspace.v2')))).data,r=recommendPayment(s,'DemoF',defaults(),{now:Date.now()});return {at:r.at,now:Date.now(),amount:r.payment?.amount,funded:r.payment?.funded,reserve:r.exposure.reserve,windows:r.windows}}""")
   assert actual['at']==actual['now']+86400000 and actual['amount']==100000 and actual['funded'] and actual['reserve']==0 and all(w['used']<=w['cap'] and w['count']<=w['countCap'] for w in actual['windows']),actual
   # Actual imported evidence: future schedule and elapsed uncaptured notice.
   page.clock.set_fixed_time(NOW);ta=card('TemporalA','7001')
   future=dict(rec(ta,'bill_created',80000,NOW-3*D),scheduled_at=stamp(NOW+2*D),scheduled_precision='second')
   elapsed=dict(rec(ta,'bill_created',50000,NOW-3*D+dt.timedelta(seconds=1)),scheduled_at=stamp(NOW-D),scheduled_precision='second')
   ft=tmp/'temporal.json';ft.write_text(json.dumps(dict(schema_version='1.0.0',cards=[ta],records=[rec(ta,'reload',300000,NOW-5*D,300000),future,elapsed],coverage=[],resolutions=[])))
   nav('Workspace');page.locator('#file').set_input_files(ft);expect(page.locator('#notice')).to_contain_text('Imported');expect(page.locator('#file')).to_be_enabled();nav('Overview')
   actual=page.evaluate("""async()=>{const {effective}=await import('/js/workspace.js'),{createAccountEvaluation}=await import('/js/engine.js'),{planningExposure}=await import('/js/decisions.js');const s=(await effective(JSON.parse(localStorage.getItem('paypower.workspace.v2')))).data,v=createAccountEvaluation(s,Date.now()),e=v.evidence('TemporalA','conservative'),p=planningExposure(e,v.report('TemporalA'),'TemporalA',Date.now(),s);return {statuses:e.reconciliation.entries.map(x=>x.status),reserve:p.reserve,known:p.knownReserve,available:p.available}}""")
   assert sorted(actual['statuses'])==['awaiting_capture','pending'] and actual['known']==80195 and actual['reserve']==50195 and actual['available']==169610,actual
   nav('Activity');open_it(pending);open_it(details('notice-awaiting-capture'));expect(details('notice-awaiting-capture')).to_contain_text('Awaiting evidence refresh')
   for theme in ('light','dark'):
    page.emulate_media(color_scheme=theme)
    for width in (390,1280):
     page.set_viewport_size({'width':width,'height':844});page.screenshot(path=str(out/f'{width}-{theme}-temporal.png'),full_page=True,animations='disabled')
   assert not errors,errors;assert not external,external;assert len(dialogs)>=6,dialogs
   print('PASS: conditional P1, primary plus four action lines, chronological action sequence, no empty funding bars, clipped percentages, readiness and urgency, 40 responsive checks, both themes contrast, 200% reflow, keyboard, correction and persistence.')
   browser.close()
 finally:server.terminate();server.wait(timeout=5)
