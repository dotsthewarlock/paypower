"""Hosted-only loopback lifecycle fixture; all records are invented.
No real Gmail, network provider, installation or production access."""
import datetime as dt, hashlib, http.server, json, os, pathlib, re, shutil, struct, subprocess, tempfile, threading, time, urllib.parse
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
BUILD=pathlib.Path(os.environ['PAYPOWER_RUNTIME'])
A=BUILD/'runtime'
MANIFEST=json.loads((BUILD/'manifest.json').read_text())
BASE='13f1d452b307a0179212feaabf20e476a854c7a6'
SOURCE='a7f4dd5067120a52670cfcb2508367ef7c69fe3c'
PREFIX='paypower:/paypower/:release:'
KEY='paypower.workspace.v2'
ORIGIN='http://127.0.0.1:8765'
URL=ORIGIN+'/paypower/'
NOW=dt.datetime(2026,12,9,15,0,tzinfo=dt.timezone.utc)
OUT=pathlib.Path(os.environ['PAYPOWER_VISUAL_OUT']);OUT.mkdir(parents=True,exist_ok=True)
def until(fn,label,seconds=12):
 end=time.monotonic()+seconds
 while time.monotonic()<end:
  if fn():return
  time.sleep(.1)
 raise AssertionError(label)
def check_build():
 expected=json.loads((ROOT/'tools/pwa-assets.json').read_text())
 assert set(expected)==set(MANIFEST['assets'])
 assert set(expected)=={str(x.relative_to(A)) for x in A.rglob('*') if x.is_file()}
 for path,info in MANIFEST['assets'].items():
  body=(A/path).read_bytes()
  assert hashlib.sha256(body).hexdigest()==info['sha256']
  assert hashlib.sha1(b'blob '+str(len(body)).encode()+bytes(1)+body).hexdigest()==info['gitSha']
 assert "connect-src 'none'" in (A/'index.html').read_text()
check_build()
with tempfile.TemporaryDirectory() as tmp:
 tmp=pathlib.Path(tmp)
 prev=tmp/'previous';prev.mkdir()
 subprocess.run(['tar','-xf','-','-C',str(prev)],input=subprocess.check_output(['git','archive',BASE],cwd=ROOT),check=True)
 subprocess.run(['node',str(ROOT/'tools/build-pwa.mjs'),'--source',str(prev),'--out',str(tmp/'rollback')],check=True)
 B=tmp/'rollback'/'runtime';BID=json.loads((tmp/'rollback'/'manifest.json').read_text())['release']
 assert BID=='ffd3f09ec1b9a0f82e64c1be41cbf6bfa2b812b161d0382bd1c5f44f0c25f86a'
 for path in MANIFEST['assets']:
  if path not in ('index.html','style.css','js/pwa.js','service-worker.js'):
   assert (A/path).read_bytes()==(B/path).read_bytes(),path
 print('G4_STATIC_PASS exact prior release and protected asset parity',flush=True)
 state={'root':A,'fault':None,'hits':[]}
 class Handler(http.server.BaseHTTPRequestHandler):
  def log_message(self,*args):pass
  def do_GET(self):
   path=urllib.parse.urlsplit(self.path).path
   state['hits'].append(path)
   if path=='/sibling/':
    data=b'<!doctype html><title>Sibling</title>';typ='text/html';code=200
   elif path.startswith('/paypower/'):
    rel=path[len('/paypower/'):] or 'index.html'
    if rel=='style.css' and state['fault']=='corrupt':data=b'/* corrupt release */';typ='text/css';code=200
    elif rel=='style.css' and state['fault']=='missing':data=b'not available';typ='text/plain';code=503
    elif rel in MANIFEST['assets'] or rel=='service-worker.js':
     file=state['root']/rel
     if file.is_file():
      data=file.read_bytes();code=200
      typ={'.js':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png'}.get(file.suffix,'application/octet-stream')
     else:data=b'not available';typ='text/plain';code=404
    else:data=b'unlisted';typ='text/plain';code=200
   else:data=b'not found';typ='text/plain';code=404
   self.send_response(code);self.send_header('Content-Type',typ);self.send_header('Content-Length',str(len(data)));self.send_header('Cache-Control','no-store');self.end_headers()
   try:self.wfile.write(data)
   except (BrokenPipeError,ConnectionResetError):pass
 server=http.server.ThreadingHTTPServer(('127.0.0.1',8765),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
 try:
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
   ctx=browser.new_context(viewport={'width':390,'height':844},accept_downloads=True,reduced_motion='reduce',service_workers='allow')
   errors=[];requests=[]
   ctx.on('request',lambda req:requests.append(req.url))
   def new_page(url=URL):
    page=ctx.new_page();page.clock.set_fixed_time(NOW);page.on('pageerror',lambda e:errors.append(str(e)));page.goto(url,wait_until='load');return page
   def diag(page):
    details=page.locator('#pwa-details')
    expect(details).to_be_visible()
    if details.get_attribute('open') is None:details.locator('summary').click()
    return details
   def read(page,id):return page.locator('#pwa-'+id)
   def ready(page):
    expect(read(page,'status')).to_contain_text('Offline ready',timeout=15000)
    assert page.evaluate('navigator.serviceWorker.controller !== null')
   def snap(page):return page.evaluate("()=>Object.fromEntries(Object.entries(localStorage))")
   page=new_page()
   expect(page.locator('.version')).to_have_text('0.8.3')
   expect(read(page,'status')).to_contain_text('Cache saved',timeout=15000)
   assert page.evaluate('navigator.serviceWorker.controller===null')
   page.wait_for_function("async()=> (await navigator.serviceWorker.getRegistration())?.active?.state==='activated'")
   diag(page)
   expect(read(page,'status')).to_contain_text('page not controlled')
   expect(read(page,'control')).to_have_text('Not controlled')
   expect(read(page,'cache')).to_have_text('Complete')
   expect(read(page,'active')).to_have_text('activated')
   expect(read(page,'release')).to_have_text(MANIFEST['release'])
   expect(read(page,'guidance')).to_contain_text('Avoid a forced reload')
   assert page.evaluate("async()=> (await navigator.serviceWorker.getRegistration()).scope")==URL
   page.screenshot(path=str(OUT/'083-uncontrolled-390.png'),animations='disabled')
   # Normal reload acquires control without forced activation.
   page.reload(wait_until='load');ready(page);diag(page)
   expect(read(page,'control')).to_have_text('Controlled · activated')
   expect(read(page,'reporter')).to_have_text('Document controller')
   # Import a trusted fixture once to ensure presentation and update are nonmutating.
   page.get_by_role('navigation',name='Workspace sections').get_by_role('button',name='Workspace',exact=True).click()
   page.locator('#file').set_input_files(ROOT/'docs/examples/synthetic-records.json')
   expect(page.locator('#import-result')).to_contain_text('Imported')
   expect(page.locator('#undo-import')).to_be_enabled()
   before=snap(page)
   # Chromium hard reload is a real browser bypass, not a production override.
   cdp=ctx.new_cdp_session(page)
   with page.expect_navigation(wait_until='load'):cdp.send('Page.reload',{'ignoreCache':True})
   cdp.detach()
   expect(read(page,'status')).to_contain_text('Cache saved',timeout=15000)
   assert page.evaluate('navigator.serviceWorker.controller===null')
   diag(page);expect(read(page,'control')).to_have_text('Not controlled')
   page.reload(wait_until='load');ready(page)
   assert snap(page)==before
   # Restored document / focus events coalesce and cause no update or navigation.
   diag(page)
   hits=len(state['hits']);url=page.url
   page.evaluate("()=>{for(let i=0;i<30;i++){window.dispatchEvent(new Event('focus'));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))}}")
   expect(read(page,'status')).to_have_text('Offline ready')
   assert page.url==url and snap(page)==before
   assert len(state['hits'])==hits
   print('G1_G2_PASS actual uncontrolled navigation, activated worker, normal reload, hard reload bypass, event refresh',flush=True)
   for theme in ('light','dark'):
    page.emulate_media(color_scheme=theme)
    for width in (320,390,1280):
     page.set_viewport_size({'width':width,'height':844})
     expect(read(page,'cache')).to_have_text('Complete')
     assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(theme,width)
     assert page.locator('#pwa-details').bounding_box()['width']>=min(width-48,608),(theme,width,'diagnostic width')
     page.screenshot(path=str(OUT/f'083-ready-{width}-{theme}.png'),animations='disabled')
     page.locator('#pwa-details > summary').click()
     page.screenshot(path=str(OUT/f'083-collapsed-{width}-{theme}.png'),animations='disabled')
     page.locator('#pwa-details > summary').click()
     page.evaluate("document.documentElement.style.fontSize='200%'")
     assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(theme,width,'200%')
     page.evaluate("document.documentElement.style.fontSize=''")
   summary=page.locator('#pwa-details > summary');summary.focus()
   page.keyboard.press('Enter');assert page.locator('#pwa-details').get_attribute('open') is None
   page.keyboard.press('Enter');assert page.locator('#pwa-details').get_attribute('open') is not None
   assert page.locator('#pwa-status').get_attribute('role')=='status'
   assert read(page,'release').inner_text()==MANIFEST['release']
   assert snap(page)==before
   print('G3_PASS responsive diagnostic disclosure, keyboard and both themes',flush=True)
   # Cold offline navigation is genuinely controlled.
   page.close();ctx.set_offline(True);page=new_page(URL+'?offline=1')
   expect(read(page,'status')).to_have_text('Offline · saved release ready',timeout=15000)
   assert page.evaluate('navigator.serviceWorker.controller!==null')
   assert snap(page)==before
   ctx.set_offline(False);ready(page)
   # Test update waiting while another controlled tab remains open, using exact baseline rollback.
   state.update(root=B)
   other=new_page(URL+'?other=1');ready(other)
   expect(read(page,'check')).to_be_enabled();read(page,'check').click()
   page.wait_for_function("async()=>Boolean((await navigator.serviceWorker.getRegistration()).waiting)",timeout=15000)
   expect(read(page,'status')).to_contain_text('Offline ready · Update waiting')
   expect(read(page,'guidance')).to_contain_text('close all PayPower windows')
   diag(page);expect(read(page,'waiting')).to_have_text('installed')
   expect(read(page,'release')).to_have_text(MANIFEST['release'])
   page.emulate_media(color_scheme='dark')
   page.set_viewport_size({'width':1280,'height':844})
   page.screenshot(path=str(OUT/'083-waiting-1280-dark.png'),animations='disabled')
   assert snap(page)==before and snap(other)==before
   sibling=new_page(ORIGIN+'/sibling/')
   page.close();assert other.locator('.version').inner_text()=='0.8.3';other.close()
   until(lambda:sibling.evaluate("async()=>{const r=await navigator.serviceWorker.getRegistration('/paypower/');return r?.active?.state==='activated'&&!r.waiting&&!r.installing}"),'rollback activation')
   page=new_page();expect(page.locator('.version')).to_have_text('0.8.2')
   expect(read(page,'status')).to_contain_text('Offline ready')
   assert snap(page)==before
   assert not errors,errors
   assert not [url for url in requests if not url.startswith(ORIGIN+'/') and not url.startswith('blob:')],requests
   print('G4_RUNTIME_PASS exact rollback, offline and storage preserved; natural waiting unchanged',flush=True)
   browser.close()
 finally:server.shutdown();server.server_close()
