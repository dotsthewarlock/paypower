"""Synthetic fixture only; no live Gmail, no private data."""
import os,pathlib,json,tempfile
from playwright.sync_api import sync_playwright,expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
BUNDLE=(ROOT/'extractor-discovery/paypower-discovery.user.js').read_text()
VIS=pathlib.Path(os.environ['PAYPOWER_VISUAL_OUT']);VIS.mkdir(parents=True,exist_ok=True)
def fixture(mode):
    return """<!doctype html><meta charset=utf-8><title>Discovery fixture</title><style>body{font:16px Arial;margin:24px}td{padding:12px}</style><button id=acct data-gaia-id="123456789012345678901" aria-label="Google Account: Synthetic (owner@example.test)">Account</button><input name=q><main role=main></main><script>const mode="""+json.dumps(mode)+""",main=document.querySelector('main'),sub='Cardholder Alert / Alerte pour le titulaire de la carte';
function n(t,a={},s=''){const e=document.createElement(t);for(const [k,v] of Object.entries(a))e.setAttribute(k,v);e.textContent=s;return e}
function render(){
 if(location.hash.startsWith('#search/')){main.replaceChildren();if(mode==='stall')return;const table=n('table'),row=n('tr',{class:'zA yO'}),cell=n('td',{},'Synthetic issuer thread');cell.append(n('span',{class:'bqe'},'(3)'));row.append(cell);table.append(row);row.onclick=()=>{location.hash='#thread/fixture'};main.append(n('div',{class:'Dj'},'1–1 of 1'),table);if(mode==='switch')document.querySelector('#acct').setAttribute('aria-label','Google Account: Foreign (foreign@example.test)');return}
 if(location.hash==='#thread/fixture'){main.replaceChildren(n('h2',{class:'hP'},sub));for(let i=1;i<=3;i++){const id=i.toString(16).padStart(16,'0'),p=n('article',{class:'adn','data-legacy-message-id':id,'data-message-id':id});
 p.append(n('span',{class:'gD',email:'no-reply@paypower.ca'},'Issuer'),n('time',{datetime:mode==='missing'?'Yesterday':'2026-12-10T12:00:00.000Z'},'Timestamp'),n('pre',{class:'a3s aiL'},i===3?'Your One Time Passcode: 123456':'Hello / Bonjour Synthetic\\nTransaction Amount / Montant de l’opération CAD 5.00\\nTransaction Description / Description de l’opération Retail Agent Load\\nTransaction Date and Time / Date et heure de l’opération 12-10-2026 12:00 PM (GMT)\\nCurrent Balance / Solde actuel CAD 5.00'));main.append(p)}return}
 main.replaceChildren(n('p',{},'Inbox'));
}
window.addEventListener('hashchange',render);render();</script>"""
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True)
    ctx=browser.new_context(viewport={'width':1280,'height':800},accept_downloads=True,service_workers='block')
    mode={'value':'normal'};errors=[];outbound=[]
    def route(r):
        if r.request.url=='https://mail.google.com/mail/u/0/':r.fulfill(status=200,content_type='text/html; charset=utf-8',headers={'Content-Security-Policy':"require-trusted-types-for 'script'; trusted-types 'none'"},body=fixture(mode['value']))
        else:outbound.append(r.request.url);r.abort()
    ctx.route('**/*',route);ctx.add_init_script("window.GM_registerMenuCommand=(name,fn)=>{window.ppMenu=fn}")
    page=ctx.new_page();page.on('pageerror',lambda e:(errors.append(str(e)),print('DISC_FIXTURE_PAGE_ERROR',str(e),flush=True)))
    loc=lambda id:page.locator('#pp-discovery #'+id)
    def setup(scenario):
        mode['value']=scenario;page.goto('https://mail.google.com/mail/u/0/');page.evaluate(BUNDLE);expect(page.locator('#pp-discovery')).to_be_hidden()
        page.locator('#pp-discovery-floating button').click();expect(loc('run')).to_be_enabled()
    def get(id):
        with page.expect_download() as d:loc(id).click()
        return json.loads(pathlib.Path(d.value.path()).read_text())
    setup('normal');page.screenshot(path=str(VIS/'ready.png'));loc('run').click();expect(loc('download')).to_be_enabled(timeout=45000);page.screenshot(path=str(VIS/'complete.png'))
    report=get('download');assert report['format']=='paypower.discovery.v1';assert report['summary']['messages']==6,report['summary'];assert report['summary']['searches']==2;assert report['summary']['queryAgreements']==3;assert report['replay']['tested']>100;assert report['replay']['qualified']>0
    raw=json.dumps(report);assert all(x not in raw for x in ('owner@example.test','123456789012345678901','0000000000000001','CAD 5.00','123456'))
    assert all(x['status'] for x in report['probes']);priv=get('private');assert priv['format']=='paypower.discovery.private.v1';assert '123456' not in json.dumps(priv).replace('123456789012345678901','');assert len(priv['candidates'][0]['rows'])==3
    assert page.evaluate('localStorage.length===0&&sessionStorage.length===0');expect(loc('run')).to_be_disabled()
    setup('missing');loc('run').click();expect(loc('download')).to_be_enabled(timeout=45000);assert get('download')['replay']['tested']==0;expect(loc('private')).to_be_disabled()
    setup('switch');loc('run').click();expect(loc('download')).to_be_enabled(timeout=30000);assert get('download')['terminal']=='account';expect(loc('private')).to_be_disabled()
    setup('stall');loc('run').click();expect(loc('stop')).to_be_enabled();loc('stop').click();expect(loc('download')).to_be_enabled(timeout=10000);assert get('download')['terminal']=='cancel'
    setup('normal');page.set_viewport_size({'width':390,'height':844});page.emulate_media(color_scheme='dark');page.screenshot(path=str(VIS/'mobile-dark.png'))
    page.set_viewport_size({'width':320,'height':600});assert page.locator('#pp-discovery').bounding_box()['width']<=320;page.screenshot(path=str(VIS/'mobile-320.png'))
    loc('close').focus();page.keyboard.press('Enter');expect(page.locator('#pp-discovery')).to_be_hidden();page.evaluate('window.ppMenu()');expect(loc('run')).to_be_focused()
    page.evaluate("window.dispatchEvent(new Event('pagehide'))");expect(page.locator('#pp-discovery')).to_have_count(0)
    assert not errors,errors;assert not outbound,outbound
    browser.close()
print('DISC_BROWSER_PASS synthetic navigation, repeat, privacy, cancellation, account fence, keyboard, cleanup')
