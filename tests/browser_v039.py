"""Affected Bill Pay presentation and integration gates; synthetic data only."""
import datetime as dt, json, os, pathlib, subprocess, tempfile, time
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
NOW=dt.datetime(2026,12,6,4,32,tzinfo=dt.timezone.utc)
V2='paypower.workspace.v2'
def card(id,suffix,account):return dict(card_id=id,card_last4=suffix,account_id=account,status='active',reloadable=True,status_effective_at=None,evidence_status='confirmed',replacement_card_id=None)
a=card('test-A','1234','DemoA');b=card('test-B','5678','DemoB')
def record(c,typ,amt,stamp,balance=None):
    return dict(card_id=c['card_id'],card_last4=c['card_last4'],type=typ,amount_cents=amt,reported_balance_cents=balance,occurred_at=stamp,timestamp_precision='second' if typ=='bill_created' else 'minute',posted=typ!='bill_created',evidence_status='confirmed')
def envelope(cards,records):return dict(schema_version='1.0.0',cards=cards,records=records,coverage=[],resolutions=[])
initial=envelope([a,b],[record(a,'reload',150000,'2026-12-06T04:00:00.000Z',150000),record(a,'bill_created',100000,'2026-12-06T04:30:00.000Z'),record(b,'reload',150000,'2026-12-01T20:00:00.000Z',150000),record(b,'bill_created',100000,'2026-12-02T20:00:00.000Z')])
delta=envelope([a],[record(a,'bill_payment',-100000,'2026-12-06T05:30:00.000Z',49805),record(a,'bill_fee',-195,'2026-12-06T05:30:00.000Z',49805)])
with tempfile.TemporaryDirectory() as tmp:
    tmp=pathlib.Path(tmp);visual=pathlib.Path(os.environ.get('PAYPOWER_VISUAL_OUT',str(tmp/'visual')));visual.mkdir(parents=True,exist_ok=True)
    source=tmp/'initial.json';source.write_text(json.dumps(initial));increment=tmp/'posted.json';increment.write_text(json.dumps(delta))
    policy=json.loads((ROOT/'docs/bill-pay-velocity-rules.json').read_text());policy['windows'][0]['principal_limit']=200000
    trial=tmp/'test-policy.json';trial.write_text(json.dumps(policy))
    server=subprocess.Popen(['python3','-m','http.server','8765','--bind','127.0.0.1'],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        time.sleep(.6)
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
            ctx=browser.new_context(viewport={'width':390,'height':844})
            page=ctx.new_page();page.clock.set_fixed_time(NOW);errors=[];external=[];dialogs=[]
            page.on('pageerror',lambda e:(errors.append(str(e)),print('PAGEERROR',str(e))))
            page.on('console',lambda m:print('CONSOLE',m.type,m.text) if m.type=='error' else None)
            page.on('request',lambda q:external.append(q.url) if not q.url.startswith(('http://127.0.0.1:8765/','blob:')) else None)
            page.on('dialog',lambda d:(dialogs.append(d.message),d.dismiss()))
            page.goto('http://127.0.0.1:8765/',wait_until='networkidle')
            expect(page.locator('.version')).to_have_text('0.4.2')
            expect(page.locator('#overview h2')).to_have_text('Bill Pay')
            expect(page.locator('#overview .overnight-dates')).to_have_count(0)
            def nav(name):page.get_by_role('navigation',name='Workspace sections').get_by_role('button',name=name,exact=True).click()
            def storage():return page.evaluate('()=>JSON.stringify(Object.entries(localStorage))')
            def upload(path,msg):
                nav('Workspace');expect(page.locator('#file')).to_be_enabled();page.locator('#file').set_input_files(path);expect(page.locator('#notice')).to_contain_text(msg);expect(page.locator('#file')).to_be_enabled()
            def profile(account):return page.locator('#overview .profile-card[data-profile="'+account+'"]')
            def dates(account):return profile(account).locator('.overnight-dates li').evaluate_all("(els)=>els.map(e=>e.dataset.at)")
            def assert_parity():
                nav('Bill Pay')
                actual={k:dates(k) for k in ('DemoA','DemoB')}
                assert all(len(v)==5 and v==sorted(set(v)) for v in actual.values()),actual
                expected=page.evaluate("""async()=>{const w=await import('/js/workspace.js'),e=await import('/js/engine.js'),p=await import('/js/policy.js');const view=await w.effective(JSON.parse(localStorage.getItem('paypower.workspace.v2')));return Object.fromEntries(view.profiles.filter(x=>x.selected).map(x=>[x.id,e.overnightSchedule(e.accountEvents(view.data,x.selected.account_id,Date.now()).events,Date.now(),p.DURABLE_POLICY.preferred_payment_principal).map(n=>new Date(n.at).toISOString())]))}""")
                assert all(actual[k]==expected[k][:5] and len(expected[k])==7 for k in actual),(actual,expected)
                nav('Schedule')
                for k in actual:
                    prefix='event-'+k+'-projection-'
                    got=page.locator('#planner .suggested-event[data-disclosure^="'+prefix+'"]').evaluate_all("(els)=>els.map(e=>e.dataset.disclosure)")
                    assert got==[prefix+t+'-100000' for t in expected[k]],(got,expected[k])
                nav('Bill Pay')
                return actual
            upload(source,'Imported 4 new records');assert not dialogs
            before=storage();initial_dates=assert_parity()
            pa,pb=profile('DemoA'),profile('DemoB')
            expect(pa.get_by_text('Pending · awaiting posting · $1,000.00',exact=True)).to_be_visible()
            expect(pa.get_by_text('$498.05',exact=True).first).to_be_visible()
            expect(pa.locator('.next-action')).to_have_attribute('data-action','reload')
            expect(pa.get_by_text('2 × $500 reloads for the next unscheduled payment',exact=True)).to_be_visible()
            expect(pa.locator('.pending-entry')).to_have_count(1)
            expect(pb.locator('.overnight-dates [data-state="blocked"]')).to_have_count(5)
            expect(pb.get_by_text('Reconcile recent uncertain payment notices before further funding',exact=True)).to_be_visible()
            expect(pb.locator('.primary-decision .funding-state')).to_have_count(0)
            expect(page.get_by_text('Next 3 manual opportunities',exact=True)).to_have_count(0)
            expect(page.get_by_text('Next modeled manual eligibility',exact=True)).to_have_count(2)
            assert storage()==before
            page.screenshot(path=str(visual/'390-pending-and-blocked.png'),full_page=True)
            nav('Reload');expect(page.locator('#reload').get_by_text('2 × $500 reloads for the next unscheduled payment',exact=True)).to_be_visible()
            expect(page.locator('#reload .overnight-dates')).to_have_count(0)
            expect(page.locator('#reload .reload-batch')).to_have_count(1)
            expect(page.locator('#reload .reload-batch')).to_have_attribute('data-amount','100000')
            expect(page.locator('#reload .reload-batch')).to_have_attribute('data-fee','1390')
            nav('Workspace')
            page.locator('details[data-disclosure="policy"] > summary').click()
            page.locator('#policy-file').set_input_files(trial)
            expect(page.locator('#policy-status')).to_contain_text('Temporary test rules active')
            assert assert_parity()==initial_dates
            assert storage()==before
            nav('Workspace')
            if not page.locator('details[data-disclosure="policy"]').evaluate('(e)=>e.open'):page.locator('details[data-disclosure="policy"] > summary').click()
            page.get_by_role('button',name='Reset',exact=True).click()
            expect(page.locator('#policy-status')).to_contain_text('Durable rules')
            page.clock.set_fixed_time(dt.datetime(2026,12,6,5,31,tzinfo=dt.timezone.utc))
            before_post_dates=assert_parity()
            upload(increment,'Imported 2 new records')
            current=storage();after_dates=assert_parity()
            expect(pa.locator('.pending-entry')).to_have_count(0)
            expect(pa.get_by_role('button',name='Review payment notices')).to_have_count(0)
            expect(pa.locator('.amount')).to_have_text('$498.05')
            assert before_post_dates['DemoA']!=after_dates['DemoA']
            assert before_post_dates['DemoB']==after_dates['DemoB']
            for width in (320,390,768,1280):
                page.set_viewport_size({'width':width,'height':844})
                for theme in ('light','dark'):
                    page.emulate_media(color_scheme=theme);nav('Bill Pay')
                    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),(width,theme)
                    assert page.locator('#overview .overnight-dates').evaluate_all("els=>els.every(e=>e.scrollWidth<=e.clientWidth)")
                    assert page.locator('#overview .overnight-dates li').count()==10
                    if width in (390,1280):page.screenshot(path=str(visual/f'{width}-{theme}-bill-pay.png'),full_page=True)
            page.set_viewport_size({'width':390,'height':844});page.evaluate("document.documentElement.style.fontSize='200%'");nav('Bill Pay')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            assert page.locator('#overview .overnight-dates').evaluate_all("els=>els.every(e=>e.scrollWidth<=e.clientWidth)")
            assert storage()==current
            assert not errors,errors;assert not external,external;assert not dialogs,dialogs
            print('PASS: two account five-of-seven exact date parity, pending reserve and funding, blocked overdue, manual eligibility, posting refresh, test policy isolation, unchanged storage and Reload, responsive light/dark and 200% text.')
            browser.close()
    finally:server.terminate();server.wait(timeout=5)
