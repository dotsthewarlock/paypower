"""Hosted affected Activity validation; trusted synthetic notices only."""
import datetime as dt,json,os,pathlib,subprocess,tempfile,time
from playwright.sync_api import sync_playwright,expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
NOW=dt.datetime(2026,12,26,4,32,tzinfo=dt.timezone.utc)
def card(id,suffix):return dict(card_id=id,card_last4=suffix,account_id=id,status='active',reloadable=True,status_effective_at=None,replacement_card_id=None,evidence_status='confirmed')
a,b,c,d,e=[card('Demo'+str(i),str(1111+i)) for i in range(5)]
def rec(c,t,amount,stamp,balance=None):
 return dict(card_id=c['card_id'],card_last4=c['card_last4'],type=t,amount_cents=amount,reported_balance_cents=balance,occurred_at=stamp,timestamp_precision='second' if t=='bill_created' else 'minute',posted=t!='bill_created',evidence_status='confirmed')
def r(c,t,amount,stamp,balance=None):return rec(c,t,amount,'2026-'+stamp+':00.000Z',balance)
records=[r(a,'reload',150000,'12-06T03:30',150000),r(a,'bill_created',100000,'12-06T04:30'),rec(a,'bill_created',100000,'2026-12-06T04:30:01.000Z'),r(a,'bill_payment',-100000,'12-06T05:35',49805),r(a,'bill_payment',-100000,'12-25T05:35',0),
 r(b,'reload',150000,'12-20T03:00',150000),r(b,'bill_created',100000,'12-20T04:30'),
 r(c,'reload',150000,'12-26T03:30',150000),r(c,'bill_created',100000,'12-26T04:30'),
 r(d,'reload',150000,'10-06T03:30',150000),r(d,'bill_created',100000,'10-06T04:30'),
 r(e,'reload',150000,'12-10T03:30',150000),r(e,'bill_created',100000,'12-10T04:30'),r(e,'bill_payment',-100000,'12-10T05:35',49805)]
# Separate explicit account histories, no real data. Group-only scenario establishes quiet default.
def envelope(cards,rows):return dict(schema_version='1.0.0',cards=cards,records=rows,coverage=[],resolutions=[])
with tempfile.TemporaryDirectory() as tmp:
 tmp=pathlib.Path(tmp);out=pathlib.Path(os.environ['PAYPOWER_VISUAL_OUT']);out.mkdir(parents=True,exist_ok=True)
 quiet=tmp/'quiet.json';quiet.write_text(json.dumps(envelope([a,e],[x for x in records if x['card_id'] in (a['card_id'],e['card_id'])])))
 more=tmp/'more.json';more.write_text(json.dumps(envelope([b,c,d],[x for x in records if x['card_id'] in (b['card_id'],c['card_id'],d['card_id'])])))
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
   page.goto('http://127.0.0.1:8765/',wait_until='networkidle');expect(page.locator('.version')).to_have_text('0.4.3')
   def nav(name):page.get_by_role('navigation',name='Workspace sections').get_by_role('button',name=name,exact=True).click()
   def upload(path,count):
    nav('Workspace');page.locator('#file').set_input_files(path);expect(page.locator('#notice')).to_contain_text('Imported '+str(count)+' new records');expect(page.locator('#file')).to_be_enabled()
   def store():return page.evaluate("()=>localStorage.getItem('paypower.workspace.v2')")
   def disclosure(key):return page.locator('details[data-disclosure="'+key+'"]')
   def opened(x):return x.evaluate('(e)=>e.open')
   def open_it(x):
    if not opened(x):x.locator(':scope > summary').click()
   upload(quiet,8);before=store();nav('Activity');pending=page.locator('#pending-review')
   expect(pending.locator(':scope > summary')).to_contain_text('3 reconciled');assert not opened(pending)
   assert page.get_by_role('button',name='Confirm match').count()==0
   open_it(pending);expect(pending.get_by_text('No actionable notice exceptions')).to_be_visible()
   history=disclosure('notice-history');assert not opened(history);open_it(history)
   group=history.locator('.notice-group');expect(group).to_have_count(1);expect(group).to_have_attribute('data-count','2');assert not opened(group)
   assert page.get_by_role('button',name='Confirm match').count()==0
   open_it(group);expect(group.get_by_text('2/2 notices correlate',exact=False)).to_be_visible()
   assert page.get_by_role('button',name='Confirm match').count()==0
   corr=group.locator('details[data-disclosure^="notice-correct-"]').first;open_it(corr)
   sel=corr.get_by_role('combobox');expect(sel).to_have_value('');confirm=corr.get_by_role('button',name='Confirm match');expect(confirm).to_be_disabled()
   sel.select_option(index=1);expect(confirm).to_be_enabled();assert store()==before
   # Explicit correction, reopen, then reversal; never silently write an inferred identity.
   confirm.click();expect(page.locator('#notice')).to_contain_text('Resolution saved.');assert store()!=before
   reviewed=disclosure('resolutions');open_it(reviewed);reviewed.get_by_role('button',name='Reopen notice').click();expect(page.locator('#notice')).to_contain_text('Notice reopened.')
   correction_history=disclosure('corrections');open_it(correction_history);correction_history.get_by_role('button',name='Reverse correction').first.click();expect(page.locator('#notice')).to_contain_text('Correction reversed.')
   open_it(reviewed);expect(reviewed.get_by_role('button',name='Reopen notice')).to_have_count(1)
   reviewed.get_by_role('button',name='Reopen notice').click();expect(page.locator('#notice')).to_contain_text('Notice reopened.')
   # Close all prior nested disclosures before capturing normal mixed states.
   nav('Workspace');upload(more,6);current=store();nav('Activity')
   pending=page.locator('#pending-review');assert opened(pending);expect(pending.locator('.notice-exception')).to_have_count(1)
   expect(pending.locator('.notice-exception')).to_contain_text('Overdue');expect(disclosure('notice-scheduled').locator(':scope > summary')).to_contain_text('Awaiting posting')
   expect(disclosure('notice-historical').locator(':scope > summary')).to_contain_text('Historical uncertainty')
   assert not opened(disclosure('notice-historical'));assert not opened(disclosure('notice-scheduled'))
   nav('Bill Pay');blocked=page.locator('.profile-card[data-profile="Demo1"]')
   expect(blocked.locator('.next-action')).to_have_attribute('data-action','blocked')
   blocked.get_by_role('button',name='Review payment notices').click();expect(pending.locator(':scope > summary')).to_be_focused();assert opened(pending)
   for theme in ('light','dark'):
    page.emulate_media(color_scheme=theme)
    for width in (320,390,768,1280):
     page.set_viewport_size({'width':width,'height':844})
     assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(theme,width)
     assert pending.locator('summary:visible').evaluate_all('els=>els.every(e=>e.getBoundingClientRect().height>=48)')
     if width in (390,1280):page.screenshot(path=str(out/f'{width}-{theme}-activity.png'),full_page=True,animations='disabled')
    page.set_viewport_size({'width':320,'height':844});page.evaluate("document.documentElement.style.fontSize='200%'")
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),theme
    page.evaluate("document.documentElement.style.fontSize=''")
   page.set_viewport_size({'width':390,'height':844});pending.locator(':scope > summary').focus();page.keyboard.press('Tab');assert pending.evaluate('(e)=>e.contains(document.activeElement)');page.keyboard.press('Shift+Tab');expect(pending.locator(':scope > summary')).to_be_focused();page.keyboard.press('Enter');assert not opened(pending);page.keyboard.press('Enter');assert opened(pending)
   page.reload(wait_until='networkidle');assert store()==current
   assert not errors,errors;assert not external,external;assert len(dialogs)==4,dialogs
   print('PASS: quiet full group and inferred history, explicit choice and correction/reopen/reversal, exception and pending/history classification, dashboard navigation, 8 responsive checks, 200% text, keyboard and storage unchanged by presentation.')
   browser.close()
 finally:server.terminate();server.wait(timeout=5)
