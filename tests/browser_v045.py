"""Hosted matched synthetic decision UX acceptance; no private records."""
import datetime as dt,json,os,pathlib,subprocess,tempfile,time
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
   page.goto('http://127.0.0.1:8765/',wait_until='networkidle');expect(page.locator('.version')).to_have_text('0.4.5')
   def nav(name):page.get_by_role('navigation',name='Workspace sections').get_by_role('button',name=name,exact=True).click()
   def store():return page.evaluate("()=>localStorage.getItem('paypower.workspace.v2')")
   def profile(key):return page.locator('#overview .profile-card[data-profile="'+key+'"]')
   def details(key):return page.locator('details[data-disclosure="'+key+'"]')
   def open_it(x):
    if not x.evaluate('(e)=>e.open'):x.locator(':scope > summary').click()
   nav('Workspace');page.locator('#file').set_input_files(fixture);expect(page.locator('#notice')).to_contain_text('Imported 9 new records');expect(page.locator('#file')).to_be_enabled()
   before=store();nav('Bill Pay');pa,pb,pc,pd=[profile('Demo'+k) for k in 'ABCD']
   expect(pa.locator('.next-action')).to_have_attribute('data-action','reload');expect(pa.locator('.next-action')).to_contain_text('$2,003.90 reserved')
   expect(pa.get_by_role('button',name='Review payment notices')).to_have_count(0)
   expect(pa.locator('.overnight-dates li').first.locator('progress')).to_have_attribute('value','3448')
   expect(pb.locator('.overnight-dates li').first.locator('time')).to_have_text('Today 10:05')
   expect(pb.locator('.overnight-dates li').first.locator('.funding-percent')).to_have_text('52%')
   expect(pb.locator('.action-primary')).to_contain_text('Today')
   expect(pc.locator('.overnight-dates li').first.locator('time')).to_have_text('Now')
   expect(pc.locator('.overnight-dates li').first.locator('progress')).to_have_attribute('value','100195')
   expect(pc.locator('.overnight-dates li').first.locator('.funding-percent')).to_have_count(0)
   expect(pd.locator('.overnight-dates li').first.locator('.state-label')).to_have_text('Unknown')
   expect(pd.locator('.next-action')).to_have_attribute('data-action','blocked')
   expect(pa.locator('.action-primary')).to_have_attribute('data-amount','100000')
   assert page.get_by_role('button',name='Open reload plan').count()==0
   for profile_card in (pa,pb,pc,pd):
    actions=profile_card.locator('.action-primary,.action-line')
    assert actions.count()<=5
    values=actions.evaluate_all("els=>els.map(e=>Number(e.dataset.at))")
    assert values==sorted(values),values
   assert pa.locator('.action-line').count()==4
   assert pa.locator('.action-line').first.get_attribute('data-kind')=='funded'
   assert page.locator('#overview .overnight-dates li[data-state=projected] progress,#overview .overnight-dates li[data-state=blocked] progress').count()==0
   assert page.locator('#overview .overnight-dates li').count()==20
   assert not page.locator('#overview .overnight-dates .funding-percent').evaluate_all("els=>els.some(x=>['0%','100%'].includes(x.textContent))")
   assert 'conditional, not scheduled' not in page.locator('#overview').inner_text()
   expected={k:profile(k).locator('.overnight-dates li').evaluate_all("els=>els.map(x=>x.dataset.at)") for k in ('DemoA','DemoB','DemoC','DemoD')}
   nav('Schedule')
   for k,dates in expected.items():
    rows=page.locator('#planner .suggested-event[data-disclosure^="event-'+k+'-projection-"]').evaluate_all("els=>els.map(x=>x.dataset.disclosure)")
    assert rows[:5]==['event-'+k+'-projection-'+t+'-100000' for t in dates],(k,rows,dates)
   nav('Activity');pending=page.locator('#pending-review');expect(pending.locator(':scope > summary')).to_contain_text('2 conditional')
   open_it(pending);open_it(details('notice-conditional'));expect(details('notice-conditional')).to_contain_text('possible payment; no confirmed match.')
   assert page.get_by_role('button',name='Not pending').count()==0
   assert store()==before
   nav('Bill Pay')
   ratios=page.evaluate("""()=>{const s=getComputedStyle(document.documentElement),l=h=>{const a=h.trim().slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return a[0]*.2126+a[1]*.7152+a[2]*.0722};const r=(a,b)=>{const x=l(s.getPropertyValue('--'+a)),y=l(s.getPropertyValue('--'+b));return(Math.max(x,y)+.05)/(Math.min(x,y)+.05)};return [21,r('loaded','track')]}""")
   assert ratios[0]>=4.5 and ratios[1]>=3,ratios
   for theme in ('light','dark'):
    page.emulate_media(color_scheme=theme)
    ratios=page.evaluate("""()=>{const s=getComputedStyle(document.documentElement),l=h=>{const a=h.trim().slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return a[0]*.2126+a[1]*.7152+a[2]*.0722};const r=(a,b)=>{const x=l(s.getPropertyValue('--'+a)),y=l(s.getPropertyValue('--'+b));return(Math.max(x,y)+.05)/(Math.min(x,y)+.05)};return [21,r('loaded','track')]}""")
    actual=page.locator('#overview .tile-progress').first.evaluate("""e=>{const s=getComputedStyle(e),l=h=>{const a=h.trim().slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return a[0]*.2126+a[1]*.7152+a[2]*.0722};const x=l(s.getPropertyValue('--loaded')),y=l(s.getPropertyValue('--funding-remainder'));return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}""")
    overlay=pa.locator('.funding-percent').first.evaluate("e=>{const s=getComputedStyle(e);return [s.color,s.webkitTextStrokeColor,s.webkitTextStrokeWidth,s.backgroundColor]}")
    assert actual>=3 and overlay==['rgb(255, 255, 255)','rgb(0, 0, 0)','2px','rgba(0, 0, 0, 0)'],(theme,actual,overlay)
    print('CONTRAST',theme,ratios,'funding fill/track',actual);assert ratios[0]>=4.5 and ratios[1]>=3,ratios
    for width in (320,390,768,1280):
     page.set_viewport_size({'width':width,'height':844})
     for dest in ('Bill Pay','Reload','Schedule','Activity'):
      nav(dest)
      assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(theme,width,dest)
      if dest=='Bill Pay':
       assert page.locator('#overview .date-tile time').evaluate_all('els=>els.every(e=>e.scrollWidth<=e.clientWidth+1)'),(theme,width)
       assert page.locator('#overview .tile-progress').evaluate_all('els=>els.every(e=>e.scrollWidth<=e.clientWidth)'),(theme,width)
      if width in (390,1280) and dest in ('Bill Pay','Reload'):page.screenshot(path=str(out/f'{width}-{theme}-{dest.replace(" ","-")}.png'),full_page=True,animations='disabled')
    page.set_viewport_size({'width':320,'height':844});page.evaluate("document.documentElement.style.fontSize='200%'")
    for dest in ('Bill Pay','Reload','Schedule','Activity'):
     nav(dest);assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(theme,dest,'200%')
    page.evaluate("document.documentElement.style.fontSize=''")
   page.set_viewport_size({'width':390,'height':844});nav('Activity');open_it(pending);open_it(details('notice-conditional'))
   corr=details('notice-conditional').locator('details[data-disclosure^="notice-correct-"]').first
   target=corr.locator(':scope > summary');target.focus();page.keyboard.press('Enter');assert corr.evaluate('(e)=>e.open');page.keyboard.press('Tab');assert corr.evaluate('(e)=>e.contains(document.activeElement)')
   corr.get_by_role('button',name='Not pending').click();expect(page.locator('#notice')).to_contain_text('Resolution saved.')
   reviewed=details('resolutions');open_it(reviewed);reviewed.get_by_role('button',name='Reopen notice').click();expect(page.locator('#notice')).to_contain_text('Notice reopened.')
   history=details('corrections');open_it(history);history.get_by_role('button',name='Reverse correction').first.click();expect(page.locator('#notice')).to_contain_text('Correction reversed.')
   open_it(reviewed);reviewed.get_by_role('button',name='Reopen notice').click();expect(page.locator('#notice')).to_contain_text('Notice reopened.')
   current=store();page.reload(wait_until='networkidle');assert store()==current
   assert not errors,errors;assert not external,external;assert len(dialogs)==4,dialogs
   print('PASS: conditional P1, primary plus four action lines, chronological action sequence, no empty funding bars, outlined percentages, forecast parity, 32 responsive checks, both themes contrast, 200% reflow, keyboard, correction and persistence.')
   browser.close()
 finally:server.terminate();server.wait(timeout=5)
