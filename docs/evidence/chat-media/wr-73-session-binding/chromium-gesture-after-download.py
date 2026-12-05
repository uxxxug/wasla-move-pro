import sys, threading, json
sys.argv = ['x', 'clip.webm', 'video/webm']
exec(open('run.py').read().split('mbps = float')[0])
PAGE2 = """<!doctype html><body><button id=b style="width:300px;height:100px">play</button><video id=v playsinline preload=metadata controls></video><script>
window.out = null;
document.getElementById('b').onclick = async () => {
  const t0 = performance.now();
  const r = await fetch('/media/tok', {headers: {Authorization: 'Bearer s3cr3t'}}); const blob = await r.blob();
  const v = document.getElementById('v'); v.src = URL.createObjectURL(blob);
  v.onloadeddata = () => v.play().then(() => window.out = {played: true, waitMs: performance.now()-t0, activeNow: navigator.userActivation.isActive}, e => window.out = {played: false, err: e.name, waitMs: performance.now()-t0, activeNow: navigator.userActivation.isActive});
};
</script>"""
H.PAGE2 = PAGE2
orig = H.do_GET
def do_GET(self):
    if self.path == '/g':
        b = PAGE2.encode(); self.send_response(200); self.send_header('Content-Type','text/html'); self.send_header('Content-Length',str(len(b))); self.end_headers(); self.wfile.write(b); return
    return orig(self)
H.do_GET = do_GET
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/home/user/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome')
    for mbps in [0, 10]:
        ctx = b.new_context(**pw.devices['Pixel 7']); pg = ctx.new_page(); cdp = ctx.new_cdp_session(pg)
        if mbps: cdp.send('Network.enable'); cdp.send('Network.emulateNetworkConditions', {'offline': False, 'latency': 60, 'downloadThroughput': mbps*1e6/8, 'uploadThroughput': 2e5})
        pg.goto(f'http://127.0.0.1:{port}/g'); pg.tap('#b')
        pg.wait_for_function('window.out !== null', timeout=120000)
        print(mbps or 'unthrottled', json.dumps(pg.evaluate('window.out')))
        ctx.close()
    b.close()
