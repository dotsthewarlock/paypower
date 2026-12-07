"""R7 controlled synthetic browser integration, no live Gmail or real extension.
GM methods mocked with shared isolated test state; exact bundled userscript runs.
"""
import datetime as dt,json,os,pathlib,subprocess,tempfile,time
from playwright.sync_api import sync_playwright,expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
V2='paypower.workspace.v2'; REC='paypower.import-recovery.v1'
SUBJECT='Cardholder Alert / Alerte pour le titulaire de la carte'
CONFIG='pp-r7.config.v1';JOB='pp-r7.job.v1';RESULT='pp-r7.result.v1.';ACK='pp-r7.checkpoint.v1'
KEY='3'*64
NOW=dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
def stamp(t):return t.isoformat(timespec='milliseconds').replace('+00:00','Z')
before=NOW-dt.timedelta(hours=2)
event=(NOW-dt.timedelta(minutes=20)).replace(second=0)
notice=NOW-dt.timedelta(minutes=10)
card=dict(card_id='test-A',card_last4='0123',account_id='Demo',status='active',reloadable=True,status_effective_at=None,evidence_status='confirmed',replacement_card_id=None)
initial=dict(schema_version='1.0.0',cards=[card],records=[dict(card_id='test-A',card_last4='0123',type='reload',amount_cents=150000,reported_balance_cents=150000,occurred_at=stamp(before.replace(second=0)),timestamp_precision='minute',posted=True,evidence_status='confirmed')],coverage=[dict(from_=None)],resolutions=[])
initial['coverage']=[{'from':stamp(NOW-dt.timedelta(days=5)),'through':stamp(before),'source':'email','complete':False}]
def money(direction,amount,desc,balance):
    return dict(sender='issuer@example.test',body=f"The following {direction} transaction on your PayPower Prepaid Mastercard ® ending in *0123 is CAD {amount}.\nTransaction Amount / Montant de l’opération CAD {amount}\nTransaction Description / Description de l’opération {desc}\nTransaction Date and Time / Date et heure de l’opération {event.strftime('%m-%d-%Y %I:%M %p')} (GMT)\nCurrent Balance / Solde actuel CAD {balance}\nMerchant / Commerçant Synthetic private merchant")
messages=[money('credit','500.00','Retail Agent Load','2,000.00'),money('debit','-1,000.00','Bill Payment','998.05'),money('debit','-1.95','Bill Payment','998.05'),dict(sender='issuer@example.test',noticeStamp=stamp(notice),body='PayPower has successfully created the following bill on your card ending in *0123: $1,000.00.'),dict(sender='issuer@example.test',body='Your One Time Passcode: 987654. Test only.')]
mock=r"""
(()=>{let serial=0;const listeners=new Map();
window.GM_getValue=async(k,d)=>{const v=await window.__gmGet(k);return v===null?d:v};
window.GM_setValue=async(k,v)=>window.__gmSet(k,v);
window.GM_deleteValue=async(k)=>window.__gmDelete(k);
window.GM_addValueChangeListener=async(k,fn)=>{let last=JSON.stringify(await GM_getValue(k,null)),busy=false;const id=++serial;const timer=setInterval(async()=>{if(busy)return;busy=true;try{const v=await GM_getValue(k,null),next=JSON.stringify(v);if(next!==last){const old=JSON.parse(last);last=next;fn(k,old,v,true)}}finally{busy=false}},100);listeners.set(id,timer);return id};
window.GM_removeValueChangeListener=id=>{clearInterval(listeners.get(id));listeners.delete(id)};
window.GM_registerMenuCommand=(name,fn)=>{(window.__menus??={})[name]=fn;return ++serial};
window.GM_openInTab=(href,opts)=>{if(opts.active!==false||opts.setParent!==true)throw Error('Expected owned inactive tab');const w=window.open(href,'_blank');return {close:()=>w?.close()}};
})();
"""
with tempfile.TemporaryDirectory() as td:
    td=pathlib.Path(td);visual=pathlib.Path(os.environ.get('PAYPOWER_VISUAL_OUT',str(td/'visual')));visual.mkdir(parents=True,exist_ok=True)
    initial_file=td/'initial.json';initial_file.write_text(json.dumps(initial))
    server=subprocess.Popen(['python3','-m','http.server','8765','--bind','127.0.0.1'],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        time.sleep(.6)
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
            ctx=browser.new_context(viewport={'width':390,'height':844},accept_downloads=True)
            gm={CONFIG:dict(account='owner@example.test',sender='issuer@example.test',index='0',secret=KEY)}
            observed={'open':0,'mode':'normal','outbound':[],'writes':[]}
            def setval(_source,k,v):gm[k]=v;observed['writes'].append((k,v));return True
            def delete(_source,k):gm.pop(k,None);return True
            ctx.expose_binding('__gmGet',lambda _source,k:gm.get(k))
            ctx.expose_binding('__gmSet',setval);ctx.expose_binding('__gmDelete',delete)
            fixture=(ROOT/'tests/fixtures/gmail-r7.html').read_text()
            def route(req):
                url=req.request.url
                if url.startswith('http://127.0.0.1:8765/'):req.continue_();return
                if url.startswith('https://mail.google.com/mail/u/0/?pp_acq='):
                    observed['open']+=1
                    if observed['mode']=='stall':
                        req.fulfill(status=200,content_type='text/html',body='<html><body>Loading synthetic</body></html>');return
                    data={'account':'wrong@example.test' if observed['mode']=='wrong' else 'owner@example.test','subject':SUBJECT,'messages':json.loads(json.dumps(messages))}
                    if observed['mode']=='timestamp':data['messages'][3]['noticeStamp']='2026-12-06T00:30Z'
                    req.fulfill(status=200,content_type='text/html; charset=utf-8',body=fixture.replace('__PAYLOAD__',json.dumps(data,ensure_ascii=False).replace('</','<\\/')));return
                observed['outbound'].append(url);req.abort()
            ctx.route('**/*',route)
            ctx.add_init_script(script=mock+'\n'+(ROOT/'companion/paypower-r7.user.js').read_text())
            page=ctx.new_page();errors=[];dialogs=[]
            page.on('pageerror',lambda e:(errors.append(str(e)),print('PAGEERROR',e)))
            page.on('console',lambda m:print('CONSOLE',m.type,m.text) if m.type=='error' else None)
            page.on('dialog',lambda d:(dialogs.append(d.message),d.dismiss()))
            page.goto('http://127.0.0.1:8765/',wait_until='networkidle')
            expect(page.locator('#overview h2')).to_have_text('Bill Pay')
            expect(page.locator('.version')).to_have_text('0.4.0-rc.1')
            def nav(name):page.get_by_role('navigation',name='Workspace sections').get_by_role('button',name=name,exact=True).click()
            def snap():return page.evaluate('(k)=>localStorage.getItem(k)',V2)
            def ls():return page.evaluate('()=>JSON.stringify(Object.entries(localStorage))')
            def wait_idle():
                deadline=time.monotonic()+10
                while (JOB in gm or any(k.startswith(RESULT) for k in gm)) and time.monotonic()<deadline:page.wait_for_timeout(100)
                assert JOB not in gm,gm.keys()
                assert not any(k.startswith(RESULT) for k in gm),gm.keys()
            def upload(path,msg):
                nav('Workspace');expect(page.locator('#file')).to_be_enabled();page.locator('#file').set_input_files(path);expect(page.locator('#notice')).to_contain_text(msg);expect(page.locator('#file')).to_be_enabled()
            def pair():
                nav('Workspace');setup=page.locator('details').filter(has_text='Companion setup · on-demand only')
                if not setup.evaluate('(e)=>e.open'):setup.locator(':scope > summary').click()
                page.locator('#acq-key').fill(KEY);page.locator('#acq-pair').click()
                expect(page.locator('#acq-status')).to_contain_text('Session paired');expect(page.locator('#acq-key')).to_have_value('')
            def refresh():
                expect(page.locator('#acq-refresh')).to_be_enabled();page.locator('#acq-refresh').click()
            def stop_status(text):
                expect(page.locator('#acq-status')).to_contain_text(text,timeout=25000);wait_idle()
            upload(initial_file,'Imported 1 new records')
            initial_snap=snap();baseline_ls=ls()
            expect(page.locator('#acq-refresh')).to_be_disabled();assert observed['open']==0
            # Capture request/result packets for exact replay/forgery tests, synthetic only.
            page.evaluate("""()=>{window.__packets=[];window.addEventListener('message',e=>{if(e.data?.channel==='paypower.acquisition.v1')window.__packets.push(e.data.packet)})}""")
            # Unsolicited even valid signed response is ignored when no active request.
            page.evaluate("""async key=>{const m=await import('/js/acquisition-protocol.js');const p=await m.acqSign(key,'result',crypto.randomUUID(),Date.now()+60000,{status:'failed',code:'search'});window.postMessage({channel:m.ACQ_CHANNEL,packet:p},location.origin)}""",KEY)
            page.wait_for_timeout(200);assert ls()==baseline_ls
            pair();refresh();stop_status('Acquisition imported · 4 new')
            assert observed['open']==1,observed;assert ACK in gm
            committed=snap();state=json.loads(committed);assert len(state['source']['records'])==5
            assert state['source']['cards']==json.loads(initial_snap)['source']['cards'];assert state['changes']==[]
            assert state['source']['coverage'][-1]['complete'] is False
            assert state['source']['coverage'][-1]['through']==gm[ACK]['through']
            for private in ['987654','Synthetic private merchant','owner@example.test','issuer@example.test',KEY]:assert private not in committed and private not in ls()
            assert all('cipher' in v and 'body' not in v for k,v in observed['writes'] if (k==JOB or k.startswith(RESULT)))
            for k,v in observed['writes']:
                if k==JOB or k.startswith(RESULT):assert '987654' not in json.dumps(v) and 'test-A' not in json.dumps(v)
            # Optional sanitized export is portable through unchanged manual file import.
            with page.expect_download() as dl:page.evaluate("()=>window.__menus['Download last sanitized batch (ZIP)']()")
            backup=td/'batch.zip';dl.value.save_as(str(backup))
            expect(page.get_by_role('button',name='Undo last import')).to_be_enabled()
            # Capture current state before replay. Old signed request cannot reopen Gmail.
            saved_packets=page.evaluate("()=>window.__packets")
            req=next(x for x in saved_packets if x['kind']=='request');res=next(x for x in saved_packets if x['kind']=='result' and x['id']==req['id'])
            page.evaluate("""ps=>{for(const packet of ps)window.postMessage({channel:'paypower.acquisition.v1',packet},location.origin)}""",[req,res])
            page.wait_for_timeout(500);assert snap()==committed;assert observed['open']==1
            # Undo then manual ZIP parity (exact canonical state).
            page.get_by_role('button',name='Undo last import').click();expect(page.locator('#notice')).to_contain_text('Last import reversed.')
            assert snap()==initial_snap
            upload(backup,'Imported 4 new records');assert snap()==committed
            # Failure and cancellation leave prior checkpoint and workspace unchanged.
            checkpoint=gm[ACK].copy();saved=ls()
            observed['mode']='wrong';refresh();stop_status('Companion stopped (account)')
            assert ls()==saved and gm[ACK]==checkpoint
            observed['mode']='timestamp';refresh();stop_status('Companion stopped (timestamp)')
            assert ls()==saved and gm[ACK]==checkpoint
            observed['mode']='stall';refresh()
            deadline=time.monotonic()+5
            while JOB not in gm and time.monotonic()<deadline:page.wait_for_timeout(100)
            assert JOB in gm
            # Forged matching-ID result cannot cause state change.
            page.evaluate("""()=>{const p=window.__packets.filter(x=>x.kind==='request').at(-1);window.postMessage({channel:'paypower.acquisition.v1',packet:{...p,kind:'result',body:JSON.stringify({status:'failed',code:'search'}),mac:'0'.repeat(64)}},location.origin)}""")
            page.wait_for_timeout(200);expect(page.locator('#acq-status')).to_contain_text('Acquiring records');assert ls()==saved
            page.locator('#acq-cancel').click();stop_status('Acquisition cancelled')
            assert ls()==saved and gm[ACK]==checkpoint
            # Cancel while the companion's cross-tab claim is deliberately blocked.
            # No Gmail tab may be opened, and replay of that request stays rejected.
            observed['mode']='normal';opened=observed['open']
            page.evaluate("""()=>{navigator.locks.request('paypower.companion-claim.v1',()=>new Promise(resolve=>{window.__releaseClaim=resolve}))}""")
            page.wait_for_function("()=>typeof window.__releaseClaim==='function'")
            refresh();expect(page.locator('#acq-status')).to_contain_text('Acquiring records')
            page.wait_for_timeout(150);page.locator('#acq-cancel').click()
            expect(page.locator('#acq-status')).to_contain_text('Acquisition cancelled')
            page.wait_for_timeout(150);page.evaluate("()=>window.__releaseClaim()")
            page.wait_for_timeout(700);wait_idle()
            assert observed['open']==opened and ls()==saved and gm[ACK]==checkpoint
            cancelled_req=page.evaluate("()=>window.__packets.filter(x=>x.kind==='request').at(-1)")
            page.evaluate("p=>window.postMessage({channel:'paypower.acquisition.v1',packet:p},location.origin)",cancelled_req)
            page.wait_for_timeout(500);assert observed['open']==opened and ls()==saved
            # Fresh successful run deduplicates records and updates query coverage only.
            observed['mode']='normal';refresh();stop_status('Acquisition imported · 0 new · 4 duplicate')
            assert len(json.loads(snap())['source']['records'])==5
            for width in (320,390,768,1280):
                page.set_viewport_size({'width':width,'height':844})
                for theme in ('light','dark'):
                    page.emulate_media(color_scheme=theme);nav('Workspace')
                    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(width,theme)
                    if width in (390,1280):page.screenshot(path=str(visual/f'{width}-{theme}-workspace.png'),full_page=True)
            page.set_viewport_size({'width':390,'height':844});page.evaluate("document.documentElement.style.fontSize='200%'");nav('Workspace')
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            page.reload(wait_until='networkidle');nav('Workspace')
            expect(page.locator('#acq-refresh')).to_be_disabled()
            assert not errors,errors;assert not dialogs,dialogs;assert not observed['outbound'],observed['outbound']
            assert len(ctx.pages)==1,len(ctx.pages)
            print('PASS: exact standalone companion, controlled synthetic Gmail UI, signed pair/request/result/ack, canonical import and ZIP undo parity, replay/forgery rejection, account/timestamp failure, cancellation, duplicate refresh, session reset, zero external network, responsive light/dark and 200% text.')
            browser.close()
    finally:server.terminate();server.wait(timeout=5)
