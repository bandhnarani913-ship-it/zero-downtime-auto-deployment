// Sends requests continuously and counts failures. Proof of zero downtime.
// Usage: node scripts/probe.js [url] [parallel requests] [delay ms]
const url = process.argv[2] || 'http://localhost:8080/api/info';
const conc = +process.argv[3] || 1, delay = +process.argv[4] || 100;
let sent = 0, failed = 0; const ver = {}; const t0 = Date.now();
async function loop() {
  for (;;) {
    sent++;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (!r.ok) throw new Error(r.status);
      const d = await r.json(); ver[d.version] = (ver[d.version] || 0) + 1;
    } catch { failed++; }
    await new Promise(r => setTimeout(r, delay));
  }
}
for (let i = 0; i < conc; i++) loop();
setInterval(() => console.log(`${((Date.now() - t0) / 1000) | 0}s  sent=${sent}  failed=${failed}  byVersion=${JSON.stringify(ver)}`), 1000);
