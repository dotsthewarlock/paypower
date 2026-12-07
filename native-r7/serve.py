"""Synthetic two-origin loopback server. Standard library only; no outbound requests."""
import argparse,datetime as dt,hashlib,http.server,json,pathlib,re,threading,urllib.parse,webbrowser
ROOT=pathlib.Path(__file__).resolve().parent
def stamp(t):return t.isoformat(timespec='milliseconds').replace('+00:00','Z')
def make_fixture():
    now=dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
    before=(now-dt.timedelta(hours=2)).replace(second=0)
    event=(now-dt.timedelta(minutes=20)).replace(second=0)
    notice=(now-dt.timedelta(minutes=10)).replace(second=29)
    card=dict(card_id='test-A',card_last4='0123',account_id='Demo',status='active',reloadable=True,status_effective_at=None,evidence_status='confirmed',replacement_card_id=None)
    def row(kind,amt,balance,t,precision='minute',posted=True):
        return dict(card_id='test-A',card_last4='0123',type=kind,amount_cents=amt,reported_balance_cents=balance,occurred_at=stamp(t),timestamp_precision=precision,posted=posted,evidence_status='confirmed')
    seed=dict(schema_version='1.0.0',cards=[card],records=[row('reload',150000,150000,before)],coverage=[{'from':stamp(now-dt.timedelta(days=5)),'through':stamp(before),'source':'email','complete':False}],resolutions=[])
    batch=[row('reload',50000,200000,event),row('bill_payment',-100000,99805,event),row('bill_fee',-195,99805,event),row('bill_created',100000,None,notice,'second',False)]
    def fp(r):return hashlib.sha256(json.dumps(['pp-fp-v1',r['card_last4'],r['type'],r['occurred_at'],r['timestamp_precision'],r['amount_cents'],r['reported_balance_cents'],None],separators=(',',':')).encode()).hexdigest()
    return dict(seed=seed,batch=batch,expected=sorted(map(fp,seed['records']+batch)))
DATA=None
MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8'}
def j(v):return json.dumps(v,ensure_ascii=True,separators=(',',':')).replace('<','\\u003c')
class Server(http.server.ThreadingHTTPServer):
    daemon_threads=True
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def send(self,data,ctype,status=200,csp=None):
        self.send_response(status);self.send_header('Content-Type',ctype);self.send_header('Content-Length',str(len(data)));self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff');self.send_header('Referrer-Policy','no-referrer')
        if csp:self.send_header('Content-Security-Policy',csp)
        self.end_headers();self.wfile.write(data)
    def no(self,status=404):self.send(b'Not available in synthetic harness','text/plain',status)
    def do_GET(self):
        port=self.server.server_port
        if self.headers.get('Host')!=f'127.0.0.1:{port}':return self.no(403)
        u=urllib.parse.urlsplit(self.path)
        if u.scheme or u.netloc:return self.no(403)
        if port==8766:
            if u.query:return self.no()
            if u.path=='/fixture-data.js':return self.send(('globalThis.R7_FIXTURE='+j({'seed':DATA['seed'],'expected':DATA['expected']})+';\n').encode(),MIME['.js'])
            if u.path=='/seed.json':return self.send(j(DATA['seed']).encode(),MIME['.json'])
            path='/index.html' if u.path=='/' else u.path
            allow={'/index.html','/style.css','/probe-panel.js','/r7-native.user.js'}|{'/'+str(p.relative_to(ROOT/'app')) for d in ['js','lib'] for p in (ROOT/'app'/d).glob('*.js')}
            if path not in allow:return self.no()
            p=ROOT/'app'/path[1:];return self.send(p.read_bytes(),MIME[p.suffix])
        if port!=8767 or u.path!='/worker':return self.no()
        q=urllib.parse.parse_qs(u.query)
        if set(q)!={'id','mode'} or any(len(v)!=1 for v in q.values()) or not re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',q['id'][0]) or q['mode'][0] not in ['normal','reject','stall']:return self.no()
        html='<!doctype html><html><title>R7 synthetic worker</title><p>Synthetic transport probe only.</p><script id="synthetic-fixture" type="application/json">'+j(DATA['batch'])+'</script></html>'
        self.send(html.encode(),MIME['.html'],csp="default-src 'none'; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
def main():
    global DATA
    p=argparse.ArgumentParser();p.add_argument('--no-open',action='store_true');a=p.parse_args()
    manifest=json.loads((ROOT/'MANIFEST.json').read_text())
    for name,want in manifest['package_sha256'].items():
        if hashlib.sha256((ROOT/name).read_bytes()).hexdigest()!=want:raise SystemExit('Package integrity mismatch: '+name)
    DATA=make_fixture();servers=[]
    try:
        for port in (8766,8767):servers.append(Server(('127.0.0.1',port),Handler))
    except OSError as e:
        for s in servers:s.server_close()
        raise SystemExit('Cannot bind both ports; close old harness. '+str(e))
    for s in servers:threading.Thread(target=s.serve_forever,daemon=True).start()
    url='http://127.0.0.1:8766/'
    print('SYNTHETIC ONLY — '+url,flush=True);print('Keep window open. Ctrl+C stops both servers.',flush=True)
    if not a.no_open:webbrowser.open(url)
    try:threading.Event().wait()
    except KeyboardInterrupt:pass
    finally:
        for s in servers:s.shutdown();s.server_close()
if __name__=='__main__':main()
