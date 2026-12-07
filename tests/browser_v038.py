"""Reconciliation lifecycle, affected UI, import/recovery; synthetic data only."""
import datetime as dt, json, os, pathlib, subprocess, tempfile, time, zipfile
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
V2='paypower.workspace.v2';RECOVERY='paypower.import-recovery.v1'
now=dt.datetime(2026,12,6,4,32,tzinfo=dt.timezone.utc)
card={'card_id':'test-A','card_last4':'1234','account_id':'Demo','status':'active','reloadable':True,'status_effective_at':None,'evidence_status':'confirmed','replacement_card_id':None}
def record(typ,amt,stamp,balance=None,**kwargs):
    return dict(card_id='test-A',card_last4='1234',type=typ,amount_cents=amt,reported_balance_cents=balance,occurred_at=stamp,timestamp_precision='second' if typ in ('bill_created','bill_cancelled') else 'minute',posted=typ not in ('bill_created','bill_cancelled','payment_plan'),evidence_status='confirmed',**kwargs)
def envelope(records):return {'schema_version':'1.0.0','cards':[card],'records':records,'coverage':[],'resolutions':[]}
initial=envelope([record('reload',150000,'2026-12-06T04:00:00.000Z',150000),record('bill_created',100000,'2026-12-06T04:30:00.000Z')])
delta=envelope([record('bill_payment',-100000,'2026-12-06T05:35:00.000Z',49805),record('bill_fee',-195,'2026-12-06T05:35:00.000Z',49805)])
with tempfile.TemporaryDirectory() as tmp:
    tmp=pathlib.Path(tmp);visual=pathlib.Path(os.environ.get('PAYPOWER_VISUAL_OUT',str(tmp/'visual')));visual.mkdir(parents=True,exist_ok=True)
    source=tmp/'initial.json';source.write_text(json.dumps(initial));increment=tmp/'posted.zip'
    with zipfile.ZipFile(increment,'w',zipfile.ZIP_DEFLATED) as z:z.writestr('records.json',json.dumps(delta))
    server=subprocess.Popen(['python3','-m','http.server','8765','--bind','127.0.0.1'],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        time.sleep(.6)
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
            ctx=browser.new_context(viewport={'width':390,'height':844},accept_downloads=True)
            page=ctx.new_page();page.clock.set_fixed_time(now);errors=[];external=[];dialogs=[]
            page.on('pageerror',lambda e:(errors.append(str(e)),print('PAGEERROR',str(e))))
            page.on('console',lambda m:print('CONSOLE',m.type,m.text) if m.type=='error' else None)
            page.on('requestfailed',lambda q:print('REQUEST_FAILED',q.url,q.failure))
            page.on('request',lambda q:external.append(q.url) if not q.url.startswith(('http://127.0.0.1:8765/','blob:')) else None)
            page.on('dialog',lambda d:(dialogs.append(d.message),d.accept()))
            page.goto('http://127.0.0.1:8765/',wait_until='networkidle')
            expect(page.locator('#overview h2')).to_have_text('Bill Pay');assert not errors,errors
            def nav(name):page.get_by_role('navigation',name='Workspace sections').get_by_role('button',name=name,exact=True).click()
            def snap(key):return page.evaluate('(k)=>localStorage.getItem(k)',key)
            def notice(txt):expect(page.locator('#notice')).to_contain_text(txt)
            def upload(path,txt):
                nav('Workspace');expect(page.locator('#file')).to_be_enabled();page.locator('#file').set_input_files(path);notice(txt);expect(page.locator('#file')).to_be_enabled()
            def expand(key):
                d=page.locator('details[data-disclosure="'+key+'"]')
                if not d.evaluate('(e)=>e.open'):d.locator(':scope > summary').click()
            upload(source,'Imported 2 new records');assert not dialogs
            first=snap(V2);assert len(json.loads(first)['source']['records'])==2
            nav('Bill Pay');profile=page.locator('#overview .profile-card')
            expect(profile.get_by_text('Pending · awaiting posting · $1,000.00',exact=True)).to_be_visible()
            expect(profile.get_by_text('2026-12-06 · overnight ET (forecast)',exact=True)).to_be_visible()
            expect(profile.get_by_text('$248.05',exact=True)).to_have_count(0)
            expect(profile.get_by_text('$498.05',exact=True).first).to_be_visible()
            expect(profile.locator('.meter-reserved').first).to_be_visible()
            expect(profile.get_by_text('2 × $500 reloads for the next unscheduled payment',exact=True)).to_be_visible()
            expect(page.get_by_role('button',name='Schedule recommended payment')).to_have_count(0)
            page.screenshot(path=str(visual/'mobile-pending.png'),full_page=True)
            nav('Reload');expect(page.locator('#reload').get_by_text('Pending · awaiting posting · $1,000.00',exact=True)).to_be_visible()
            expect(page.locator('#reload').get_by_text('2 × $500 reloads for the next unscheduled payment',exact=True)).to_be_visible()
            nav('Schedule');expect(page.locator('#planner').get_by_text('Scheduled at issuer (pending) · $1,000.00',exact=True)).to_be_visible()
            expect(page.get_by_role('button',name='Save plan')).to_have_count(0)
            nav('Activity');expand('pending');expect(page.get_by_text('Scheduled at issuer · pending',exact=True)).to_be_visible()
            assert snap(V2)==first
            page.clock.set_fixed_time(dt.datetime(2026,12,6,5,36,tzinfo=dt.timezone.utc))
            upload(increment,'Imported 2 new records');assert not dialogs
            after=snap(V2);state=json.loads(after);assert len(state['source']['records'])==4 and not state['source']['resolutions'] and not state['changes']
            nav('Bill Pay');expect(profile.get_by_text('No detected future scheduled payment',exact=True)).to_be_visible();expect(profile.locator('.amount')).to_have_text('$498.05')
            expect(profile.locator('.meter-reserved')).to_have_count(0)
            nav('Activity');expand('pending');expect(page.get_by_text('Inferred match',exact=True)).to_be_visible()
            expect(page.get_by_text('Actual posting:',exact=False)).to_be_visible()
            page.screenshot(path=str(visual/'mobile-matched-activity.png'),full_page=True)
            nav('Workspace');expect(page.get_by_role('button',name='Undo last import')).to_be_enabled()
            page.get_by_role('button',name='Undo last import').click();notice('Last import reversed.')
            assert snap(V2)==first
            nav('Bill Pay');expect(profile.get_by_text('Pending · awaiting posting · $1,000.00',exact=True)).to_be_visible()
            upload(increment,'Imported 2 new records');nav('Activity');expand('pending')
            page.get_by_role('button',name='Confirm match',exact=True).click();notice('Resolution saved.')
            assert len(json.loads(snap(V2))['changes'])==1
            expand('resolutions');page.get_by_role('button',name='Reopen notice',exact=True).click();notice('Notice reopened.')
            expand('pending');expect(page.get_by_text('Inferred match',exact=True)).to_be_visible()
            cancelled=tmp/'cancelled.json';cancelled.write_text(json.dumps(envelope([record('bill_created',100000,'2026-12-06T05:35:30.000Z'),record('bill_cancelled',100000,'2026-12-06T05:35:50.000Z')])))
            page.clock.set_fixed_time(dt.datetime(2026,12,6,5,37,tzinfo=dt.timezone.utc))
            upload(cancelled,'Imported 2 new records');nav('Activity');expect(page.get_by_text('bill_cancelled',exact=True)).to_be_visible()
            nav('Bill Pay');expect(profile.get_by_text('No detected future scheduled payment',exact=True)).to_be_visible()
            nav('Workspace');page.get_by_role('button',name='Undo last import').click();notice('Last import reversed.')
            nav('Workspace');expand('planning');page.get_by_label('Cobalt eligible posted CAD',exact=True).fill('1000');page.get_by_label('Cobalt pending eligible CAD',exact=True).fill('500');page.get_by_role('button',name='Save planning settings',exact=True).click();notice('Planning settings saved')
            nav('Reload');expect(page.get_by_text('Remaining modeled 5×',exact=True)).to_be_visible()
            nav('Workspace');expand('policy')
            expect(page.get_by_text('Bill Pay Velocity Limits',exact=True)).to_be_visible()
            expect(page.get_by_role('button',name='Reset',exact=True)).to_be_disabled()
            storage_before=page.evaluate("()=>JSON.stringify(Object.entries(localStorage))")
            durable=ROOT/'docs/bill-pay-velocity-rules.json'
            with page.expect_download() as downloaded:page.get_by_role('button',name='Download',exact=True).click()
            assert pathlib.Path(downloaded.value.path()).read_bytes()==durable.read_bytes()
            changed=json.loads(durable.read_text());changed['windows'][0]['principal_limit']=200000
            trial=tmp/'policy.json';trial.write_text(json.dumps(changed))
            with page.expect_file_chooser() as chooser:page.get_by_role('button',name='Import testing',exact=True).click()
            chooser.value.set_files(trial);notice('Temporary test rules imported')
            expect(page.locator('#policy-status')).to_contain_text('Temporary test rules active')
            expect(page.locator('#policy-result')).to_contain_text('Durable next $1,000 dates')
            expect(page.locator('#policy-result')).to_contain_text('Test next $1,000 dates')
            assert page.evaluate("()=>JSON.stringify(Object.entries(localStorage))")==storage_before
            page.screenshot(path=str(visual/'mobile-policy-test.png'),full_page=True)
            bad=tmp/'bad-policy.json';bad.write_text('{"unexpected":true}')
            page.locator('#policy-file').set_input_files(bad);notice('Test policy rejected')
            expect(page.locator('#policy-status')).to_contain_text('Temporary test rules active')
            page.get_by_role('button',name='Reset',exact=True).click();notice('Temporary test rules cleared')
            expect(page.get_by_role('button',name='Reset',exact=True)).to_be_disabled()
            assert page.evaluate("()=>JSON.stringify(Object.entries(localStorage))")==storage_before
            page.locator('#policy-file').set_input_files(trial);notice('Temporary test rules imported')
            page.reload(wait_until='networkidle');nav('Workspace');expand('policy')
            expect(page.get_by_role('button',name='Reset',exact=True)).to_be_disabled()
            assert page.evaluate("()=>JSON.stringify(Object.entries(localStorage))")==storage_before
            for width in (320,390,768,1280):
                page.set_viewport_size({'width':width,'height':844})
                for theme in ('light','dark'):
                    page.emulate_media(color_scheme=theme)
                    for name,section in [('Bill Pay','overview'),('Reload','reload'),('Schedule','planner'),('Activity','records'),('Workspace','workspace')]:
                        nav(name);assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),(width,theme,name)
                        assert page.evaluate("()=>[...document.querySelectorAll('nav button')].every(b=>b.getBoundingClientRect().height>=48)")
                        if width in (390,1280) and name in ('Bill Pay','Reload','Schedule'):page.screenshot(path=str(visual/f'{width}-{theme}-{section}.png'),full_page=True)
            page.set_viewport_size({'width':390,'height':844});page.evaluate("document.documentElement.style.fontSize='200%'")
            for name in ('Bill Pay','Reload','Schedule','Activity','Workspace'):
                nav(name);assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),name
            assert not errors,errors;assert not external,external
            print('PASS: issuer creation → pending forecast → ZIP posting → inferred reconciliation → undo, manual resolution precedence, unchanged Cobalt and source, no local scheduling; responsive 320/390/768/1280 light/dark and 200% text, no external requests or page errors')
            browser.close()
    finally:server.terminate();server.wait(timeout=5)
