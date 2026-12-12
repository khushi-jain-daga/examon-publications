"""EXAMON Publications local-only authenticated backend. Python 3.10+, no dependencies."""
import argparse, getpass, hashlib, hmac, json, mimetypes, os, re, secrets, sqlite3, threading, time, uuid
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs, unquote
from datetime import datetime, timezone
ROOT = Path(__file__).resolve().parent
STATE = Path.home() / '.examon-publications-local'
PREFIX = '/_local-api'
KEY = 'local-public-key'
SESSIONS = {}; REFRESH = {}; LOCK = threading.Lock(); ATTEMPTS = []
MAX = 30*1024*1024

def db():
    c = sqlite3.connect(STATE/'publication.sqlite3', timeout=15)
    c.row_factory = sqlite3.Row
    return c

def initialize():
    STATE.mkdir(parents=True, exist_ok=True); (STATE/'media').mkdir(exist_ok=True)
    with db() as c:
        c.executescript('''CREATE TABLE IF NOT EXISTS owner(email TEXT PRIMARY KEY, uid TEXT NOT NULL, salt TEXT NOT NULL, digest TEXT NOT NULL); CREATE TABLE IF NOT EXISTS snapshots(kind TEXT PRIMARY KEY,payload TEXT NOT NULL, revision INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS history(id TEXT PRIMARY KEY, action TEXT, created_at TEXT, payload TEXT); CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,note TEXT,created_at TEXT);''')

def digest(password,salt): return hashlib.scrypt(password.encode(),salt=bytes.fromhex(salt),n=2**14,r=8,p=1).hex()
def setup_owner():
    with db() as c:
        if c.execute('SELECT 1 FROM owner').fetchone(): return
        print('Create your real LOCAL admin account (not a cloud account).')
        email=input('Owner email: ').strip().lower()
        if not re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+',email): raise SystemExit('Invalid email. Restart to try again.')
        pw=getpass.getpass('Choose password (12+ characters): ')
        if len(pw)<12 or pw!=getpass.getpass('Confirm password: '): raise SystemExit('Password too short or confirmation mismatch.')
        salt=secrets.token_hex(16)
        c.execute('INSERT INTO owner VALUES (?,?,?,?)',(email,str(uuid.uuid4()),salt,digest(pw,salt)))
    print('Local owner created. Your password is not stored in plain text.')

def now(): return datetime.now(timezone.utc).isoformat()
def issue(uid):
    access,refresh=secrets.token_urlsafe(32),secrets.token_urlsafe(32)
    with LOCK:
        # Remove expired tokens and cap local memory use.
        for table in (SESSIONS,REFRESH):
            for k,v in list(table.items()):
                if v[1]<time.time(): table.pop(k,None)
        SESSIONS[access]=(uid,time.time()+3600,refresh);REFRESH[refresh]=(uid,time.time()+86400,access)
    return {'access_token':access,'refresh_token':refresh,'expires_in':3600,'user':{'id':uid}}

class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*a,**kw): super().__init__(*a,directory=str(ROOT),**kw)
    def log_message(self, fmt,*args):
        # Avoid logging tokens or payloads.
        print('%s %s'%(self.command,urlsplit(self.path).path))
    def allowed(self):
        host=self.headers.get('Host',''); port=self.server.server_port
        if host not in (f'localhost:{port}',f'127.0.0.1:{port}'): return False
        origin=self.headers.get('Origin')
        return not origin or origin in (f'http://localhost:{port}',f'http://127.0.0.1:{port}')
    def send_data(self,code,data=None,ctype='application/json'):
        b=(json.dumps(data,ensure_ascii=False).encode() if ctype=='application/json' else data) if data is not None else b''
        self.send_response(code);self.send_header('Content-Type',ctype);self.send_header('Content-Length',str(len(b)));self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff');self.end_headers()
        if self.command!='HEAD': self.wfile.write(b)
    def err(self,code,msg): self.send_data(code,{'message':msg})
    def user(self):
        t=self.headers.get('Authorization','').removeprefix('Bearer ')
        with LOCK:
            s=SESSIONS.get(t)
            return s[0] if s and s[1]>time.time() else None
    def body(self,limit=MAX,raw=False):
        n=int(self.headers.get('Content-Length','0'))
        if n<0 or n>limit: raise ValueError('Upload/body too large')
        b=self.rfile.read(n)
        return b if raw else json.loads(b or b'{}')
    def send_head(self):
        # Development files must not be cached across local patch updates.
        for name in ('If-Modified-Since', 'If-None-Match'):
            if name in self.headers: del self.headers[name]
        return super().send_head()
    def end_headers(self):
        if not urlsplit(self.path).path.startswith(PREFIX+'/') and urlsplit(self.path).path != '/config.js':
            self.send_header('Cache-Control','no-store, max-age=0')
        super().end_headers()
    def do_GET(self): self.dispatch()
    def do_HEAD(self): self.dispatch()
    def do_POST(self): self.dispatch()
    def do_PATCH(self): self.dispatch()
    def dispatch(self):
        if not self.allowed(): return self.err(403,'Local access only')
        u=urlsplit(self.path); path=unquote(u.path); q=parse_qs(u.query)
        if path in ('/config.js','/api/public-config') and self.command in ('GET','HEAD'):
            return self.send_data(200,b"window.EXAMON_CONFIG={url:'/_local-api',publishableKey:'local-public-key',localBackend:true};",'application/javascript')
        if path.startswith(PREFIX+'/'):
            try: return self.api(path[len(PREFIX):],q)
            except (ValueError,KeyError,TypeError,json.JSONDecodeError): return self.err(400,'Invalid request')
            except (sqlite3.Error,OSError): return self.err(500,'Local database or storage error')
        if self.command not in ('GET','HEAD'): return self.err(405,'Method not allowed')
        # Public HTML templates are stored together with the server renderer.
        candidate=path.lstrip('/')
        if not candidate: candidate='index.html'
        elif candidate.endswith('/'): candidate+='index.html'
        elif not Path(candidate).suffix: candidate+='/index.html'
        raw=(ROOT/'lib'/'storefront-templates.cjs').read_text(encoding='utf-8')
        templates=json.loads(raw.split('module.exports=',1)[1].strip().removesuffix(';'))
        if candidate in templates: return self.send_data(200,templates[candidate].encode('utf-8'),'text/html; charset=utf-8')
        # Serve only storefront assets and public pages, not source/setup/private files.
        if path not in ('/','/index.html','/book.html','/info.html','/robots.txt','/sitemap.xml') and not path.startswith(('/assets/','/books/','/admin/','/our-story/')): return self.err(404,'Not found')
        target=Path(self.translate_path(path)).resolve()
        if not target.is_relative_to(ROOT) or any(p.startswith('.') for p in target.relative_to(ROOT).parts):return self.err(403,'Not allowed')
        if target.is_dir() and not (target/'index.html').is_file():return self.err(404,'Not found')
        return super().do_HEAD() if self.command=='HEAD' else super().do_GET()
    def api(self,path,q):
        method=self.command; uid=self.user(); media='/storage/v1/object/'
        if path.startswith(media+'public/ep-publication-media/') and method in ('GET','HEAD'):
            name=path.rsplit('/',1)[-1]
            if not re.fullmatch(r'[a-zA-Z0-9-]+\.(?:png|jpg|webp|mp4|webm)',name):return self.err(404,'Not found')
            f=STATE/'media'/name
            if not f.is_file():return self.err(404,'Not found')
            return self.send_data(200,f.read_bytes(),mimetypes.guess_type(f.name)[0] or 'application/octet-stream')
        if self.headers.get('apikey')!=KEY:return self.err(401,'Missing local API key')
        if path=='/auth/v1/token' and method=='POST':
            v=self.body(8192)
            if q.get('grant_type')==['refresh_token']:
                with LOCK:
                    r=REFRESH.pop(v.get('refresh_token',''),None)
                    if r:SESSIONS.pop(r[2],None)
                return self.send_data(200,issue(r[0])) if r and r[1]>time.time() else self.err(401,'Session expired')
            if q.get('grant_type')!=['password']:return self.err(400,'Unsupported grant')
            with LOCK:
                ATTEMPTS[:]=[x for x in ATTEMPTS if x>time.time()-60]
                if len(ATTEMPTS)>=8:return self.err(429,'Too many login attempts. Try again in one minute.')
                ATTEMPTS.append(time.time())
            with db() as c: a=c.execute('SELECT * FROM owner').fetchone()
            if not a or str(v.get('email','')).lower()!=a['email'] or not hmac.compare_digest(digest(str(v.get('password','')),a['salt']),a['digest']):return self.err(401,'Incorrect email or password')
            with LOCK: ATTEMPTS.clear()
            return self.send_data(200,issue(a['uid']))
        if path=='/auth/v1/logout' and method=='POST':
            with LOCK:
                r=SESSIONS.pop(self.headers.get('Authorization','').removeprefix('Bearer '),None)
                if r:REFRESH.pop(r[2],None)
            return self.send_data(204)
        if path=='/rest/v1/ep_publication_live' and method=='GET':
            with db() as c: r=c.execute("SELECT payload FROM snapshots WHERE kind='live'").fetchone()
            return self.send_data(200,[{'payload':json.loads(r['payload'])}] if r else [])
        if not uid:return self.err(401,'Sign in as the local owner')
        if path=='/rest/v1/ep_publication_members' and method=='GET':return self.send_data(200,[{'role':'owner','user_id':uid}])
        if path.startswith(media+'ep-publication-media/') and method=='POST':
            name=path.rsplit('/',1)[-1];typ=self.headers.get('Content-Type','');ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','video/mp4':'mp4','video/webm':'webm'}.get(typ)
            if not ext or not re.fullmatch(r'[a-zA-Z0-9-]+\.'+ext,name):return self.err(400,'Invalid media')
            b=self.body(10*1024*1024,raw=True)
            valid={'png':b.startswith(b'\x89PNG\r\n\x1a\n'),'jpg':b.startswith(b'\xff\xd8\xff'),'webp':b[:4]==b'RIFF' and b[8:12]==b'WEBP','mp4':b[4:8]==b'ftyp','webm':b[:4]==b'\x1a\x45\xdf\xa3'}[ext]
            if not valid:return self.err(400,'Media signature does not match its format')
            with (STATE/'media'/name).open('xb') as f:f.write(b)
            return self.send_data(200,{'Key':'ep-publication-media/'+name})
        if path in ('/rest/v1/ep_publication_draft','/rest/v1/ep_publication_live'):
            kind='draft' if path.endswith('draft') else 'live'
            with db() as c:
                if method=='GET':
                    r=c.execute('SELECT payload,revision FROM snapshots WHERE kind=?',(kind,)).fetchone();return self.send_data(200,[{'payload':json.loads(r['payload']),'revision':r['revision']}] if r else [])
                if method not in ('POST','PATCH'):return self.err(405,'Method not allowed')
                v=self.body();p=v.get('payload');
                if not isinstance(p,dict) or not all(k in p for k in ('books','sections','settings','categories','policies','footer')) or v.get('updated_by')!=uid:return self.err(400,'Invalid snapshot')
                if kind=='live' and any(b.get('status')!='published' for b in p['books']):return self.err(400,'Draft books cannot be published')
                payload=json.dumps(p,ensure_ascii=False);c.execute('BEGIN IMMEDIATE');r=c.execute('SELECT revision FROM snapshots WHERE kind=?',(kind,)).fetchone();rev=r['revision'] if r else 0
                if kind=='draft' and method=='PATCH' and q.get('revision')!=['eq.'+str(rev)]:return self.send_data(200,[])
                if kind=='draft' and method=='POST' and r:return self.err(409,'Draft already exists; reload')
                c.execute('INSERT INTO snapshots VALUES (?,?,?) ON CONFLICT(kind) DO UPDATE SET payload=excluded.payload,revision=excluded.revision',(kind,payload,rev+1));c.execute('INSERT INTO history VALUES (?,?,?,?)',(str(uuid.uuid4()),'publish' if kind=='live' else 'draft',now(),payload));c.commit()
                return self.send_data(204) if kind=='live' else self.send_data(200,[{'revision':rev+1}])
        if path=='/rest/v1/ep_publication_history' and method=='GET':
            with db() as c:
                if 'id' in q: r=c.execute('SELECT payload FROM history WHERE id=?',(q['id'][0].removeprefix('eq.'),)).fetchone();return self.send_data(200,[{'payload':json.loads(r['payload'])}] if r else [])
                return self.send_data(200,[dict(r) for r in c.execute('SELECT id,action,created_at FROM history ORDER BY created_at DESC LIMIT 30')])
        if path=='/rest/v1/ep_publication_notes':
            with db() as c:
                if method=='GET':return self.send_data(200,[dict(r) for r in c.execute('SELECT note,created_at FROM notes ORDER BY created_at DESC LIMIT 30')])
                if method=='POST':
                    n=str(self.body(16384).get('note','')).strip();c.execute('INSERT INTO notes VALUES (?,?,?)',(str(uuid.uuid4()),n[:5000],now()));return self.send_data(204)
        if path=='/rest/v1/rpc/ep_engagement_summary' and method=='POST':return self.send_data(200,[])
        return self.err(404,'Local API endpoint not implemented')

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--port',type=int,default=3001);args=parser.parse_args();initialize();setup_owner()
    print(f'Local website: http://localhost:{args.port}/\nLocal admin: http://localhost:{args.port}/admin/\nPersistent data: {STATE}\nThis server is loopback-only. It does not publish to Vercel or Supabase.')
    ThreadingHTTPServer(('127.0.0.1',args.port),Handler).serve_forever()
if __name__=='__main__':main()
