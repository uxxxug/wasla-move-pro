import json, os, re, sys, time, threading, psutil
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from playwright.sync_api import sync_playwright
FILE = sys.argv[1]; MIME = sys.argv[2]
DATA = open(FILE, 'rb').read()
PAGE = """<!doctype html><html><body><video id=v playsinline preload=metadata controls></video>
<script>
window.loadBlob = async () => {
  const t0 = performance.now();
  const r = await fetch('/media/tok', {headers: {Authorization: 'Bearer s3cr3t', Accept: '*/*'}});
  if (!r.ok) return {status: r.status};
  const b = await r.blob();
  const t1 = performance.now();
  window.u = URL.createObjectURL(b);
  const v = document.getElementById('v');
  v.src = window.u;
  await new Promise((ok, no) => { v.onloadedmetadata = ok; v.onerror = () => no(v.error && v.error.code); });
  return {status: r.status, bytes: b.size, downloadMs: t1 - t0, metadataMs: performance.now() - t0, paused: v.paused, duration: v.duration};
};
window.loadStream = async () => {
  const t0 = performance.now();
  const v = document.getElementById('v');
  v.src = '/stream';
  await new Promise((ok, no) => { v.onloadedmetadata = ok; v.onerror = () => no(v.error && v.error.code); });
  return {metadataMs: performance.now() - t0, paused: v.paused, duration: v.duration};
};
window.playSeek = async () => {
  const v = document.getElementById('v');
  await v.play(); await new Promise(r => setTimeout(r, 1500));
  const t = v.currentTime; v.currentTime = 25;
  await new Promise(r => { v.onseeked = r; });
  await new Promise(r => setTimeout(r, 800));
  return {playedTo: t, afterSeek: v.currentTime, paused: v.paused, error: v.error && v.error.code};
};
window.release = () => { const v = document.getElementById('v'); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(window.u); window.u = null; };
</script></body></html>"""
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path == '/':
            b = PAGE.encode(); self.send_response(200); self.send_header('Content-Type','text/html'); self.send_header('Content-Length',str(len(b))); self.end_headers(); self.wfile.write(b); return
        if self.path == '/media/tok':
            if self.headers.get('Authorization') != 'Bearer s3cr3t':
                b=b'{"ok":false,"error":"SESSION_REQUIRED"}'; self.send_response(401); self.send_header('Content-Type','application/json'); self.send_header('Content-Length',str(len(b))); self.end_headers(); self.wfile.write(b); return
            self.send_response(200); self.send_header('Content-Type', MIME); self.send_header('Cache-Control','no-store'); self.send_header('Content-Length', str(len(DATA))); self.end_headers(); self.wfile.write(DATA); return
        if self.path == '/stream':
            rng = self.headers.get('Range'); start, end = 0, len(DATA)-1
            m = re.match(r'bytes=(\d+)-(\d*)', rng or '')
            if m: start = int(m.group(1)); end = int(m.group(2)) if m.group(2) else end
            chunk = DATA[start:end+1]
            self.send_response(206 if m else 200); self.send_header('Content-Type', MIME); self.send_header('Accept-Ranges','bytes')
            if m: self.send_header('Content-Range', f'bytes {start}-{end}/{len(DATA)}')
            self.send_header('Content-Length', str(len(chunk))); self.end_headers()
            try: self.wfile.write(chunk)
            except Exception: pass
            return
        self.send_response(404); self.end_headers()
srv = ThreadingHTTPServer(('127.0.0.1', 0), H); port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
def rss(browser_pid):
    p = psutil.Process(browser_pid); procs = [p] + p.children(recursive=True)
    out = {}
    for q in procs:
        try:
            cmd = ' '.join(q.cmdline()); kind = re.search(r'--type=([a-z-]+)', cmd); kind = kind.group(1) if kind else 'browser'
            if 'utility' in kind:
                s = re.search(r'--utility-sub-type=([\w.]+)', cmd); kind = 'utility:' + (s.group(1).split('.')[-1] if s else '?')
            out[kind] = out.get(kind, 0) + q.memory_info().rss
        except psutil.NoSuchProcess: pass
    return {k: round(v/2**20,1) for k,v in out.items()} | {'TOTAL': round(sum(out.values())/2**20,1)}
mbps = float(sys.argv[3]) if len(sys.argv) > 3 else 0
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/home/user/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome', args=['--autoplay-policy=no-user-gesture-required'])
    ctx = b.new_context(**pw.devices['Pixel 7'])
    pg = ctx.new_page(); cdp = ctx.new_cdp_session(pg)
    cdp.send('Emulation.setCPUThrottlingRate', {'rate': 4})
    if mbps:
        cdp.send('Network.enable'); cdp.send('Network.emulateNetworkConditions', {'offline': False, 'latency': 60, 'downloadThroughput': mbps*1e6/8, 'uploadThroughput': 2e6/8})
    pg.goto(f'http://127.0.0.1:{port}/')
    bp = [p for p in psutil.Process(os.getpid()).children(recursive=True) if 'chrome' in p.name() and '--type=' not in ' '.join(p.cmdline())][0].pid
    time.sleep(1); res = {'file': os.path.basename(FILE), 'bytes': len(DATA), 'network_mbps': mbps or 'unthrottled', 'baseline': rss(bp)}
    res['noSessionStatus'] = pg.evaluate("fetch('/media/tok').then(r=>r.status)")
    res['blob'] = pg.evaluate('loadBlob()'); time.sleep(1); res['afterBlob'] = rss(bp)
    res['blobPlay'] = pg.evaluate('playSeek()'); res['afterBlobPlay'] = rss(bp)
    pg.evaluate('release()'); pg.evaluate('new Promise(r=>setTimeout(r,2000))'); cdp.send('HeapProfiler.collectGarbage'); time.sleep(2); res['afterRevoke'] = rss(bp)
    res['stream'] = pg.evaluate('loadStream()'); res['streamPlay'] = pg.evaluate('playSeek()'); res['afterStreamPlay'] = rss(bp)
    print(json.dumps(res, ensure_ascii=False, indent=1))
    b.close()
