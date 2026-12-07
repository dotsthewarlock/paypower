"""Matched visual and semantic acceptance; isolated synthetic workspaces."""
import datetime as dt,json,os,pathlib,subprocess,tempfile,time,zipfile,tarfile,io
from playwright.sync_api import sync_playwright,expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
BASE='de39a2bc52191e96241c4beac239e3b85be06903'
NAV=('Bill Pay','Reload','Schedule','Activity','Workspace')
IDS=('overview','reload','planner','records','workspace')
V2='paypower.workspace.v2'
NOW=dt.datetime(2026,12,6,4,32,tzinfo=dt.timezone.utc)
def card(id,suffix,account):return dict(card_id=id,card_last4=suffix,account_id=account,status='active',reloadable=True,status_effective_at=None,evidence_status='confirmed',replacement_card_id=None)
a=card('test-A','1234','DemoA');b=card('test-B','5678','DemoB')
def record(c,typ,amt,stamp,balance=None):
    return dict(card_id=c['card_id'],card_last4=c['card_last4'],type=typ,amount_cents=amt,reported_balance_cents=balance,occurred_at=stamp,timestamp_precision='second' if typ=='bill_created' else 'minute',posted=typ!='bill_created',evidence_status='confirmed')
def envelope(cards,records):return dict(schema_version='1.0.0',cards=cards,records=records,coverage=[],resolutions=[])
initial=envelope([a,b],[record(a,'reload',150000,'2026-12-06T04:00:00.000Z',150000),record(a,'bill_created',100000,'2026-12-06T04:30:00.000Z'),record(b,'reload',150000,'2026-12-01T20:00:00.000Z',150000),record(b,'bill_created',100000,'2026-12-02T20:00:00.000Z')])
delta=envelope([a],[record(a,'bill_payment',-100000,'2026-12-06T05:30:00.000Z',49805),record(a,'bill_fee',-195,'2026-12-06T05:30:00.000Z',49805)])

with tempfile.TemporaryDirectory() as tmp:
    tmp=pathlib.Path(tmp);out=pathlib.Path(os.environ['PAYPOWER_VISUAL_OUT']);out.mkdir(parents=True,exist_ok=True)
    prior=tmp/'baseline';prior.mkdir()
    with tarfile.open(fileobj=io.BytesIO(subprocess.check_output(['git','archive',BASE],cwd=ROOT))) as t:t.extractall(prior,filter='data')
    data=tmp/'fixture.json';data.write_text(json.dumps(initial))
    z=tmp/'fixture.zip'
    with zipfile.ZipFile(z,'w',zipfile.ZIP_DEFLATED) as f:f.writestr('fixture.json',data.read_bytes())
    servers=[subprocess.Popen(['python3','-m','http.server',str(port),'--bind','127.0.0.1'],cwd=root,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL) for port,root in [(8766,prior),(8767,ROOT)]]
    try:
        time.sleep(.6)
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
            pages=[];errors=[];external=[];report=[]
            def nav(page,name):page.get_by_role('navigation',name='Workspace sections').get_by_role('button',name=name,exact=True).click()
            for port in (8766,8767):
                ctx=browser.new_context(viewport={'width':390,'height':844},accept_downloads=True,reduced_motion='reduce')
                page=ctx.new_page();pages.append(page);page.clock.set_fixed_time(NOW)
                page.on('pageerror',lambda e:errors.append(str(e)))
                origin='http://127.0.0.1:'+str(port)+'/'
                def local_only(allowed):
                    def route(r):
                        if r.request.url.startswith(allowed):r.continue_()
                        else:external.append(r.request.url);r.abort()
                    return route
                ctx.route('**/*',local_only(origin))
                page.goto(origin,wait_until='networkidle');nav(page,'Workspace')
                expect(page.locator('#acq-pair')).to_be_disabled();expect(page.locator('#acq-refresh')).to_be_disabled();expect(page.locator('#acq-key')).to_be_disabled()
                expect(page.locator('#acq-status')).to_contain_text('unavailable')
                page.locator('#file').set_input_files(data);expect(page.locator('#notice')).to_contain_text('Imported 4 new records')
                expect(page.locator('#file')).to_be_enabled()
                committed=page.evaluate('(k)=>localStorage.getItem(k)',V2)
                page.get_by_role('button',name='Undo last import').click();expect(page.locator('#notice')).to_contain_text('Last import reversed.')
                page.locator('#file').set_input_files(z);expect(page.locator('#notice')).to_contain_text('Imported 4 new records')
                assert page.evaluate('(k)=>localStorage.getItem(k)',V2)==committed
                page.locator('details[data-disclosure="backup"] > summary').click()
                with page.expect_download() as dl:page.locator('#export').click()
                target=tmp/f'backup-{port}.json';dl.value.save_as(str(target));assert target.stat().st_size>0
                page.reload(wait_until='networkidle');assert page.evaluate('(k)=>localStorage.getItem(k)',V2)==committed
            old,new=pages
            assert old.evaluate('(k)=>localStorage.getItem(k)',V2)==new.evaluate('(k)=>localStorage.getItem(k)',V2)
            def semantic(page,id):
                return page.locator('#'+id).evaluate("""el=>Array.from(el.querySelectorAll('h2,h3,h4,p,strong,td,th,li,summary,svg[aria-label],button,label,option')).filter(n=>!n.children.length||n.matches('summary,svg[aria-label]')).map(n=>(n.getAttribute('aria-label')||n.textContent).trim()).filter(Boolean).sort()""")
            for name,id in zip(NAV,IDS):
                for page in pages:nav(page,name)
                if id not in ('overview','reload'):assert semantic(old,id)==semantic(new,id),(name,'unchanged destination parity')
            nav(new,'Bill Pay');expect(new.locator('#overview .next-action')).to_have_count(2)
            expect(new.locator('.overnight-dates li')).to_have_count(10)
            assert new.locator('.overnight-dates progress').evaluate_all('els=>els.every(e=>e.value>=0&&e.value<=e.max)')
            nav(new,'Reload');expect(new.locator('.reload-batch')).to_have_count(1)
            contrast="""()=>{const s=getComputedStyle(document.documentElement);function lum(h){const a=h.trim().replace('#','').match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return a[0]*.2126+a[1]*.7152+a[2]*.0722}const pairs=[['primary','on-primary'],['primary-container','on-primary-container'],['secondary','on-secondary'],['secondary-container','on-secondary-container'],['tertiary','on-tertiary'],['tertiary-container','on-tertiary-container'],['surface','ink'],['surface','muted'],['surface-low','muted'],['container','muted'],['surface-high','muted'],['bg','ink'],['bg','muted'],['warning-bg','warning-ink'],['error-bg','error-ink'],['success-bg','success-ink'],['inverse','on-inverse']];return pairs.map(([a,b])=>{const x=lum(s.getPropertyValue('--'+a)),y=lum(s.getPropertyValue('--'+b));return [a,b,(Math.max(x,y)+.05)/(Math.min(x,y)+.05)]})}"""
            for theme in ('light','dark'):
                for page in pages:page.emulate_media(color_scheme=theme)
                ratios=new.evaluate(contrast);assert all(x[2]>=4.5 for x in ratios),ratios
                report.append({'theme':theme,'contrast':ratios})
                for width in (320,390,768,1280):
                    for page in pages:page.set_viewport_size({'width':width,'height':844})
                    for name,id in zip(NAV,IDS):
                        for page in pages:nav(page,name)
                        assert new.evaluate('document.documentElement.scrollWidth<=innerWidth'),(width,theme,name)
                        assert new.locator('nav button').evaluate_all('els=>els.every(e=>e.getBoundingClientRect().height>=48)'),(width,theme,name)
                        assert new.locator('nav button[aria-current=page]').count()==1
                        if width in (390,1280):
                            for tag,page in [('before',old),('after',new)]:page.screenshot(path=str(out/f'{tag}-{width}-{theme}-{id}.png'),full_page=True,animations='disabled')
                        report.append({'width':width,'theme':theme,'destination':name,'reflow':True})
                new.set_viewport_size({'width':320,'height':844});new.evaluate("document.documentElement.style.fontSize='200%'")
                for name in NAV:
                    nav(new,name);assert new.evaluate('document.documentElement.scrollWidth<=innerWidth'),('200%',theme,name)
                new.evaluate("document.documentElement.style.fontSize=''")
            new.set_viewport_size({'width':390,'height':844});new.reload(wait_until='networkidle')
            new.keyboard.press('Tab');expect(new.get_by_role('link',name='Skip to content')).to_be_focused()
            new.keyboard.press('Enter');expect(new.locator('#main-content')).to_be_focused()
            nav(new,'Activity')
            # Real keyboard traversal, not programmatic focus after pointer input.
            target=new.locator('#pending-review > summary')
            for _ in range(20):
                new.keyboard.press('Tab')
                if target.evaluate('(e)=>e===document.activeElement'):break
            expect(target).to_be_focused()
            assert target.evaluate("(e)=>e.matches(':focus-visible') && getComputedStyle(e).outlineStyle!='none'"),'Keyboard focus indicator missing'
            new.keyboard.press('Enter');assert new.locator('#pending-review').evaluate('(e)=>e.open')
            nav(new,'Workspace');expect(new.locator('#acq-refresh')).to_be_disabled()
            assert not errors,errors;assert not external,external
            (out/'matched-report.json').write_text(json.dumps(report,indent=2))
            browser.close()
            print('PASS: unchanged destination semantic values, decision states, reload batches, JSON/ZIP parity, undo, backup, persistence, non-target lockout, 40 responsive checks, 200% reflow and keyboard, no external requests.')
    finally:
        for server in servers:server.terminate();server.wait(timeout=5)
